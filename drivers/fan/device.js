import { ValidationError } from '../../lib/errors.js';
import {
  BypassModeChanged, DemandChanged, FanModeChanged, FlowsImbalanced, ParamChanged, ReadingChanged, SchemeDetected,
} from '../../lib/domain/events.js';
import { FanUnit } from '../../lib/domain/FanUnit.js';
import { BindingJob } from '../../lib/homey/BindingJob.js';
import { bindingFailure, bindingText } from '../../lib/homey/bindingTarget.js';
import { FanStatus } from '../../lib/homey/FanStatus.js';
import { ParamReader } from '../../lib/homey/ParamReader.js';
import { RamsesDevice } from '../../lib/homey/RamsesDevice.js';
import { FanFlowCards } from '../../lib/homey/flows/FanFlowCards.js';
import { fanModes } from '../../lib/ramses/FanMode.js';
import { FAN_PARAMS } from '../../lib/ramses/FanParams.js';
import { DEFAULT_SCHEME, learntScheme, schemeById } from '../../lib/ramses/FanScheme.js';
import { isAddress } from '../../lib/ramses/Packet.js';

/** Setting value that lets the unit learn its brand from the bus. */
const AUTO_SCHEME = 'auto';

/** @typedef {import('../../lib/domain/events.js').DeviceEvent} DeviceEvent */
/** @typedef {import('../../lib/homey/FanPresenter.js').FanSource} FanSource */

/**
 * A ventilation unit. The mode can be set from Homey; status, sensors and
 * filter appear as the unit reports them. Homey commands the unit in the name
 * of a remote it is bound to (setting `remote_id`).
 * @augments {RamsesDevice<FanUnit>}
 */
export default class FanDevice extends RamsesDevice {
  /** Delay before the first status request, so the gateway can connect. */
  static FIRST_STATUS_MS = 15000;

  /**
   * Version of the capability layout. 2: readings lent by a linked CO₂ sensor
   * are gone (the sensor is its own device). 3: the mode as a word for the
   * tile. 4: the numeric status indicator is gone again. 5: binding Homey as
   * a remote, as a maintenance action.
   */
  static SCHEMA = 5;

  /** Maintenance action that binds Homey to the unit as a remote. */
  static BIND_ACTION = 'button.bind_remote';

  /** @type {unknown} */
  #poller = null;

  /** @type {ParamReader} */
  #params;

  /** @type {BindingJob} binds Homey as a remote, in the background */
  #binding;

  /** How the binding under way goes; the unit may reveal its brand meanwhile. */
  #profile = DEFAULT_SCHEME.binding;

  async onInit() {
    await super.onInit();
    await this.#migrate().catch(this.error);
    await this.#showStatus(this.capabilities.get(this.modeCapability)).catch(this.error);

    this.#params = new ParamReader({
      unit: this.unit,
      timers: this.homey,
      run: (task) => this.runSafely(task),
      onUnsupported: () => {
        this.setSettings({ params_status: this.homey.__('device.params_unsupported') }).catch(this.error);
      },
    });

    this.registerCapabilityListener(this.modeCapability, async (mode) => {
      try {
        await this.unit.setMode(mode);
      } catch (error) {
        throw this.toUserError(error);
      }
    });

    if (this.hasCapability('ramses_bypass_mode')) {
      this.#listenToBypass();
    }

    if (this.hasCapability(FanDevice.BIND_ACTION)) {
      this.registerCapabilityListener(FanDevice.BIND_ACTION, async () => {
        await this.#bindAsRemote();
      });
    }

    this.#binding = new BindingJob({
      bind: () => this.#bindRemote(),
      onBound: (remote) => this.#onRemoteBound(remote),
      onFailed: async (error) => {
        this.log('Binding as remote failed:', /** @type {Error} */ (error).message);
        const key = bindingFailure(error, this.#profile);

        await this.setWarning(key ? this.homey.__(key) : this.toUserError(error).message).catch(this.error);
      },
    });

    await this.#showBrand();
    await this.#showRemoteWarning(this.getSetting('remote_id'));
    this.#startPolling(this.getSetting('poll_interval'));
    this.homey.setTimeout(() => {
      this.#requestStatus();
      this.#params.start();
    }, FanDevice.FIRST_STATUS_MS);
  }

  async onUninit() {
    this.#stopPolling();
    this.#params?.stop();
    await super.onUninit();
  }

  async onDeleted() {
    this.#stopPolling();
    this.#params?.stop();
    await super.onDeleted();
  }

  /** @param {string} address */
  createModel(address) {
    return new FanUnit({
      address,
      send: (packet) => this.send(packet),
      remote: this.getSetting('remote_id') || null,
      gateway: this.gatewayId,
      imbalanceToldAt: this.getStoreValue('imbalance_told_at') ?? null,
      ...this.#schemeOptions(this.getSetting('scheme')),
    });
  }

  /**
   * The brand, on drivers for one brand; null when the user chooses it, or
   * the unit has to reveal it.
   * @returns {import('../../lib/ramses/FanScheme.js').FanScheme | null}
   */
  get brand() {
    return null;
  }

  /** @returns {string} the capability to choose the mode with */
  get modeCapability() {
    return 'ramses_fan_mode';
  }

  /** @returns {typeof FAN_PARAMS} the parameters the settings of this driver offer */
  get params() {
    return this.brand?.params ?? FAN_PARAMS;
  }

  /** @returns {boolean} whether to offer a choice for the bypass once the unit reports it */
  get offersBypass() {
    return true;
  }

  /** @returns {boolean} also while the unit has not named its maker, which tells how it numbers things */
  get wantsInfo() {
    const auto = !this.brand && (this.getSetting('scheme') || AUTO_SCHEME) === AUTO_SCHEME;

    return super.wantsInfo || (auto && !this.getStoreValue('brand'));
  }

  /** @returns {FanUnit} used by the flow cards */
  get unit() {
    return this.model;
  }

  /** @returns {FanSource} read model for the dashboard widget */
  get source() {
    return {
      id: this.getData().id,
      name: this.getName(),
      available: this.getAvailable(),
      mode: this.unit.mode ?? /** @type {string | null} */ (this.capabilities.get(this.modeCapability)),
      capabilityValue: (capability) => this.capabilities.get(capability),
      setMode: async (mode) => {
        await this.triggerCapabilityListener(this.modeCapability, mode);
      },
    };
  }

  /** @param {DeviceEvent} event */
  triggersFor(event) {
    return FanFlowCards.translate(event, this.homey.i18n.getLanguage());
  }

  /** @param {DeviceEvent} event */
  async onModelEvent(event) {
    if (event instanceof FanModeChanged) {
      // A unit of one brand may be on the driver for all, which lacks the modes only that brand has.
      const offered = (this.brand?.modes() ?? fanModes()).includes(event.mode);

      await this.capabilities.set(this.modeCapability, offered ? event.mode : null);
      await this.#showStatus(event.mode);
    }

    if (event instanceof BypassModeChanged && this.offersBypass) {
      await this.#showBypass(event.mode);
    }

    if (event instanceof ParamChanged) {
      const { scheme } = this.unit;
      const hasSettings = scheme.params === this.params;

      await this.setSettings({
        ...(hasSettings && scheme.param(event.param.id) ? { [`param_${event.param.id}`]: event.param.value } : {}),
        params_status: this.homey.__(hasSettings ? 'device.params_supported' : 'device.param_other_brand'),
      }).catch(this.error);
    }

    if (event instanceof FlowsImbalanced) {
      await this.setStoreValue('imbalance_told_at', Date.now());
    }

    if (event instanceof DemandChanged) {
      await this.#showDemand(event);
    }

    if (event instanceof SchemeDetected) {
      this.log(`The unit numbers its modes as ${event.scheme} does`);
      await this.setStoreValue('scheme', event.scheme);

      if (event.certain) {
        await this.setStoreValue('brand', event.scheme);
      }

      await this.#showBrand();

      this.#params?.start();
    }

    if (event instanceof FanModeChanged || event instanceof ReadingChanged) {
      this.app.publishFan(this);
    }
  }

  /**
   * Everything that can be refused comes first: Homey drops all changes of a
   * save that fails, so the unit may not have taken over any of them.
   * @param {{ newSettings: Record<string, any>, changedKeys: string[] }} event
   */
  async onSettings({ newSettings, changedKeys }) {
    const remote = String(newSettings.remote_id ?? '').trim();
    const brand = changedKeys.includes('scheme') ? this.#schemeOptions(newSettings.scheme) : null;
    const params = Object.fromEntries(changedKeys
      .filter((key) => /^param_[0-9A-F]{2}$/.test(key))
      .map((key) => [key.slice('param_'.length), newSettings[key]]));

    if (changedKeys.includes('remote_id') && remote !== '' && !isAddress(remote)) {
      throw new Error(this.homey.__('device.invalid_remote'));
    }

    if (Object.keys(params).length > 0) {
      if ([this.unit.scheme, brand?.scheme ?? this.unit.scheme].some((scheme) => scheme.params !== this.params)) {
        throw new Error(this.homey.__('device.param_other_brand'));
      }

      await this.#writeAs(changedKeys.includes('remote_id') ? remote : this.unit.remote, params);
    }

    if (changedKeys.includes('remote_id')) {
      this.unit.configure({ remote });
      await this.#showRemoteWarning(remote);
    }

    if (brand) {
      this.unit.configure(brand);
      this.#params.start();

      if (this.wantsInfo) {
        this.runSafely(() => this.requestInfo());
      }
    }

    if (changedKeys.includes('poll_interval')) {
      this.#startPolling(newSettings.poll_interval);
    }
  }

  /**
   * Writes parameters in the name of a remote that is only kept when that succeeds.
   * @param {string | null} remote
   * @param {Record<string, number>} values by id
   */
  async #writeAs(remote, values) {
    const before = this.unit.remote;

    this.unit.configure({ remote });

    try {
      await this.writeParams(values);
    } catch (error) {
      this.unit.configure({ remote: before });

      throw error;
    }
  }

  /**
   * Writes parameters and asks for them again, to show what the unit made of them.
   * @param {Record<string, number>} values by id
   */
  async writeParams(values) {
    try {
      await this.unit.setParams(values);
    } catch (error) {
      if (!(error instanceof ValidationError)) {
        // Sending failed halfway; some may have arrived.
        this.#params.confirm(Object.keys(values));
      }

      throw this.toUserError(error);
    }

    this.#params.confirm(Object.keys(values));
  }

  /**
   * Binds Homey to the unit as a remote of its own, so it no longer needs to
   * speak in the name of a physical remote. The unit must be in binding mode.
   * The binding runs in the background; a warning tells how it goes.
   */
  async #bindAsRemote() {
    if (this.#binding.running) {
      return;
    }

    this.#profile = this.unit.scheme.binding;
    this.#binding.start();
    await this.setWarning(this.homey.__(bindingText('binding_started', this.#profile))).catch(this.error);
  }

  /** @returns {Promise<string>} the address Homey bound as */
  async #bindRemote() {
    const binder = this.app.binder;
    const { remoteOffers, addressing, timeoutMs } = this.#profile;
    const remote = this.getStoreValue('own_remote') ?? binder.freeAddress('29');

    await this.setStoreValue('own_remote', remote);
    await binder.bind({
      supplicant: remote,
      offers: remoteOffers,
      unit: this.getData().id,
      gateway: this.gatewayId,
      addressing,
      timeoutMs,
    });

    return remote;
  }

  /** @param {string} remote */
  async #onRemoteBound(remote) {
    this.log(`Bound as remote ${remote}`);
    this.unit.configure({ remote });
    await this.setSettings({ remote_id: remote });
    await this.#showRemoteWarning(remote);
  }

  /**
   * Shows the mode as a word, for the indicator on the device tile, and as a
   * number, for a graph in Insights.
   * @param {unknown} mode
   */
  async #showStatus(mode) {
    if (typeof mode !== 'string') {
      return;
    }

    await this.capabilities.add(FanStatus.LABEL_CAPABILITY);
    await this.capabilities.set(FanStatus.LABEL_CAPABILITY, FanStatus.label(mode, this.homey.i18n.getLanguage()));
    await this.capabilities.add(FanStatus.LEVEL_CAPABILITY);
    await this.capabilities.set(FanStatus.LEVEL_CAPABILITY, FanStatus.level(mode));
  }

  /**
   * Shows the highest demand the sensors put to the unit, and which sensor
   * asks it. Units no sensor ever asked anything never show them.
   * @param {DemandChanged} demand
   */
  async #showDemand({ percent, by }) {
    if (percent === null && !this.hasCapability('measure_ramses_demand')) {
      return;
    }

    await this.capabilities.add('measure_ramses_demand');
    await this.capabilities.add('measure_ramses_demand_source');
    await this.capabilities.set('measure_ramses_demand', percent);
    await this.capabilities.set(
      'measure_ramses_demand_source',
      by === null ? this.homey.__('device.no_demand') : this.app.deviceName(by) ?? by,
    );
  }

  /**
   * @param {unknown} setting `auto` or the id of a scheme
   * @returns {{ scheme: import('../../lib/ramses/FanScheme.js').FanScheme, learnScheme: boolean }}
   */
  #schemeOptions(setting) {
    if (this.brand) {
      return { scheme: this.brand, learnScheme: false };
    }

    const learn = !setting || setting === AUTO_SCHEME;

    return {
      scheme: learn ? this.#learnt : schemeById(String(setting)),
      learnScheme: learn && !this.getStoreValue('brand'),
    };
  }

  /** @returns {import('../../lib/ramses/FanScheme.js').FanScheme} what Automatic arrived at before */
  get #learnt() {
    return learntScheme({ brand: this.getStoreValue('brand'), scheme: this.getStoreValue('scheme') });
  }

  /** Shows which brand Automatic arrived at, and how. */
  async #showBrand() {
    if (this.brand) {
      return;
    }

    const brand = this.getStoreValue('brand');

    if (brand || this.getStoreValue('scheme')) {
      await this.setSettings({
        scheme_detected: this.homey.__(brand ? 'device.brand_by_unit' : 'device.brand_by_remote', {
          brand: this.#learnt.name,
        }),
      }).catch(this.error);
    }
  }

  /**
   * Shows the bypass of a heat recovery unit; units without one never report it.
   * @param {string} mode
   */
  async #showBypass(mode) {
    if (!this.hasCapability('ramses_bypass_mode')) {
      await this.capabilities.add('ramses_bypass_mode');
      this.#listenToBypass();
    }

    await this.capabilities.set('ramses_bypass_mode', mode);
  }

  #listenToBypass() {
    this.registerCapabilityListener('ramses_bypass_mode', async (mode) => {
      try {
        await this.unit.setBypass(mode);
      } catch (error) {
        throw this.toUserError(error);
      }
    });
  }

  /** Brings a unit added by an earlier version up to the current layout. */
  async #migrate() {
    if ((this.getStoreValue('schema') ?? 1) >= FanDevice.SCHEMA) {
      return;
    }

    const schema = this.getStoreValue('schema') ?? 1;

    if (schema < 2) {
      for (const id of ['measure_co2', 'measure_humidity', 'measure_temperature']) {
        await this.capabilities.remove(id);
      }
    }

    await this.capabilities.remove('measure_ramses_fan_status');
    await this.capabilities.add(FanStatus.LABEL_CAPABILITY);
    await this.capabilities.add(FanDevice.BIND_ACTION, {
      maintenanceAction: true,
      title: { en: 'Bind Homey as a remote', nl: 'Koppel Homey als afstandsbediening' },
    });
    await this.setStoreValue('schema', FanDevice.SCHEMA);
  }

  /** @param {unknown} remote */
  async #showRemoteWarning(remote) {
    if (remote) {
      await this.unsetWarning().catch(this.error);
    } else {
      await this.setWarning(this.homey.__('device.no_remote')).catch(this.error);
    }
  }

  /** @param {unknown} minutes 0 turns polling off */
  #startPolling(minutes) {
    this.#stopPolling();

    const interval = Number(minutes);

    if (!Number.isFinite(interval) || interval <= 0) {
      return;
    }

    this.#poller = this.homey.setInterval(() => {
      this.#requestStatus();
    }, interval * 60 * 1000);
  }

  /** Asks the unit for its status; failures only matter in the log. */
  #requestStatus() {
    this.unit.requestStatus().catch((error) => {
      if (!(error instanceof ValidationError)) {
        this.log('Status request failed:', error.message);
      }
    });
  }

  #stopPolling() {
    if (this.#poller !== null) {
      this.homey.clearInterval(/** @type {any} */ (this.#poller));
      this.#poller = null;
    }
  }
}
