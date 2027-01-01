import Homey from 'homey';
import { loggerFrom } from '../../lib/utils.js';
import { VirtualSensor } from '../../lib/domain/VirtualSensor.js';

import { BindingJob } from '../../lib/homey/BindingJob.js';
import { CapabilityStore } from '../../lib/homey/CapabilityStore.js';
import { bindingFailure, bindingTarget, bindingText } from '../../lib/homey/bindingTarget.js';
import { DEFAULT_SCHEME, schemeById } from '../../lib/ramses/FanScheme.js';
import { isAddress } from '../../lib/ramses/Packet.js';

/** @typedef {import('../../app.js').default} RamsesApp */
/** @typedef {import('../../lib/domain/VirtualSensor.js').DemandCurve} DemandCurve */

/** Settings that shape the demand curve. */
const CURVE_SETTINGS = Object.freeze(['auto_demand', 'co2_low', 'co2_high', 'humidity_low', 'humidity_high']);

/** Maintenance action that binds the sensor to a unit. */
const BIND_ACTION = 'button.bind_sensor';

/**
 * The CO₂ sensor Homey plays. Flows report values; the sensor sends them to
 * the unit it is bound to and repeats them, as a real sensor does.
 */
export default class VirtualSensorDevice extends Homey.Device {
  /** Time between two repeats of the last reports. */
  static REPEAT_MS = 5 * 60 * 1000;

  /** @type {VirtualSensor} */
  #sensor;

  /** @type {CapabilityStore} */
  #capabilities;

  /** @type {unknown} */
  #repeater = null;

  /** @type {BindingJob} */
  #binding;

  /** The brand the binding under way is for. */
  #scheme = DEFAULT_SCHEME;

  /** @type {string | null} the only unit that may accept the binding under way */
  #target = null;

  async onInit() {
    this.#capabilities = new CapabilityStore(this, loggerFrom(this));
    this.#sensor = new VirtualSensor({
      address: this.getData().id,
      unit: this.getStoreValue('unit') ?? null,
      shortDemand: schemeById(this.getStoreValue('profile')).binding.shortDemand,
      curve: VirtualSensorDevice.curveOf(this.getSettings()),
      demand: this.getCapabilityValue('measure_ramses_demand') ?? null,
      send: (packet) => this.#app.gateways.send(packet),
    });

    this.#binding = new BindingJob({
      bind: () => this.#bindToUnit(),
      onBound: (unit) => this.#onBound(unit),
      onFailed: (error) => this.#onBindFailed(error),
    });

    this.registerCapabilityListener(BIND_ACTION, async () => {
      await this.#bind();
    });

    this.#repeater = this.homey.setInterval(() => {
      this.#repeat().catch((error) => this.log('Repeat failed:', error.message));
    }, VirtualSensorDevice.REPEAT_MS);
  }

  async #repeat() {
    const demand = await this.#sensor.repeat();

    if (demand !== null) {
      this.log(`The demand is now ${demand} %`);
      await this.show('measure_ramses_demand', demand);
    }
  }

  async onUninit() {
    this.#stop();
  }

  async onDeleted() {
    this.#stop();
  }

  /**
   * @param {{ newSettings: Record<string, any>, changedKeys: string[] }} event
   */
  async onSettings({ newSettings, changedKeys }) {
    const unit = String(newSettings.bind_unit ?? '').trim();

    if (changedKeys.includes('bind_unit') && unit !== '' && !isAddress(unit)) {
      throw new Error(this.homey.__('device.invalid_address'));
    }

    if (changedKeys.some((key) => CURVE_SETTINGS.includes(key))) {
      this.#sensor.useCurve(VirtualSensorDevice.curveOf(newSettings));
    }
  }

  /**
   * @param {Record<string, any>} settings
   * @returns {DemandCurve | null} null when flows set the demand themselves
   */
  static curveOf(settings) {
    if (settings.auto_demand === false) {
      return null;
    }

    return {
      co2Low: Number(settings.co2_low ?? 400),
      co2High: Number(settings.co2_high ?? 1000),
      humidityLow: Number(settings.humidity_low ?? 60),
      humidityHigh: Number(settings.humidity_high ?? 80),
    };
  }

  /** @returns {VirtualSensor} used by the flow cards */
  get sensor() {
    return this.#sensor;
  }

  /**
   * Shows a reported value on the device.
   * @param {string} capability
   * @param {number} value
   */
  async show(capability, value) {
    await this.#capabilities.set(capability, value);
  }

  /** Binds the sensor in the background; a warning tells how it goes. */
  async #bind() {
    if (this.#binding.running) {
      return;
    }

    const target = bindingTarget({
      brand: this.getSetting('bind_brand'),
      address: this.getSetting('bind_unit'),
      units: this.#app.units,
    });

    if (!target) {
      throw new Error(this.homey.__('device.choose_unit'));
    }

    this.#scheme = target.scheme;
    this.#target = target.unit;
    this.#binding.start();
    await this.setWarning(this.homey.__(bindingText('binding_started', this.#scheme.binding))).catch(this.error);
  }

  /** @returns {Promise<string>} the unit that accepted */
  #bindToUnit() {
    const { sensorOffers, addressing, timeoutMs } = this.#scheme.binding;

    return this.#app.binder.bind({
      supplicant: this.#sensor.address, unit: this.#target, offers: sensorOffers, addressing, timeoutMs,
    });
  }

  /** @param {string} unit */
  async #onBound(unit) {
    this.#sensor.bindTo(unit, this.#scheme.binding);
    await this.setStoreValue('profile', this.#scheme.id);
    await this.setStoreValue('unit', unit);
    await this.setSettings({ bound_unit: unit });
    await this.unsetWarning();
    this.log(`Bound to unit ${unit} as ${this.#scheme.id}`);
  }

  /** @param {unknown} error */
  async #onBindFailed(error) {
    const key = bindingFailure(error, this.#scheme.binding);

    this.log('Binding failed:', /** @type {Error} */ (error).message);
    await this.setWarning(key ? this.homey.__(key) : /** @type {Error} */ (error).message)
      .catch(this.error);
  }

  #stop() {
    if (this.#repeater !== null) {
      this.homey.clearInterval(/** @type {any} */ (this.#repeater));
      this.#repeater = null;
    }
  }

  /** @returns {RamsesApp} */
  get #app() {
    return /** @type {RamsesApp} */ (this.homey.app);
  }
}
