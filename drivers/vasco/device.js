import {
  BoostStarted, FanModeChanged, ParamChanged, ReadingChanged,
} from '../../lib/domain/events.js';
import {
  calculatedFlow, FULL_SPEED_PARAMS, VASCO_BINDINGS, VascoFlow,
} from '../../lib/homey/VascoFlows.js';
import { VascoFlowCards } from '../../lib/homey/flows/VascoFlowCards.js';
import { Reading } from '../../lib/ramses/decoders.js';
import { SCHEMES } from '../../lib/ramses/FanScheme.js';
import { Debouncer } from '../../lib/timers.js';
import FanDevice from '../fan/device.js';

/** @typedef {import('../../lib/domain/events.js').DeviceEvent} DeviceEvent */

/**
 * A heat recovery unit of Vasco: a ventilation unit of which the brand is
 * known, and with parameters of its own. What only a Vasco does belongs here.
 */
export default class VascoDevice extends FanDevice {
  /** Time the unit gets to set its fans after a change of mode, before it is asked for their speed. */
  static SPEED_DELAY_MS = 5000;

  /** @type {Debouncer | null} asks for the fan speeds after a change of mode */
  #speedRequest = null;

  async onInit() {
    this.#speedRequest = new Debouncer(this.homey, VascoDevice.SPEED_DELAY_MS, () => {
      this.runSafely(() => this.unit.requestStatus());
    });
    await this.#replaceModes().catch(this.error);
    await super.onInit();
  }

  /**
   * Gives a unit added before this driver had a list of modes of its own that
   * list, and takes away the choice for the bypass it used to get. Runs before
   * the unit is listened to, so no report gets lost.
   */
  async #replaceModes() {
    if (!this.hasCapability(this.modeCapability)) {
      await this.addCapability(this.modeCapability);
    }

    for (const id of ['ramses_fan_mode', 'ramses_bypass_mode']) {
      if (this.hasCapability(id)) {
        await this.removeCapability(id);
      }
    }
  }

  async onUninit() {
    this.#speedRequest?.cancel();
    await super.onUninit();
  }

  async onDeleted() {
    this.#speedRequest?.cancel();
    await super.onDeleted();
  }

  get brand() {
    return SCHEMES.vasco;
  }

  get modeCapability() {
    return 'ramses_vasco_fan_mode';
  }

  /** Nothing shows that a Vasco obeys the command for it. */
  get offersBypass() {
    return false;
  }

  get readingBindings() {
    return VASCO_BINDINGS;
  }

  /** @param {DeviceEvent} event */
  triggersFor(event) {
    return VascoFlowCards.translate(event, this.homey.i18n.getLanguage());
  }

  /** @param {DeviceEvent} event */
  async onModelEvent(event) {
    await super.onModelEvent(event);

    if (event instanceof BoostStarted || (event instanceof FanModeChanged && event.previous !== null)) {
      this.#speedRequest?.schedule();
    }

    if (event instanceof ReadingChanged && event.key === Reading.FIREPLACE && event.previous !== undefined) {
      this.#speedRequest?.schedule();
    }

    const newSpeed = event instanceof ReadingChanged
      && (event.key === Reading.FAN_SPEED || event.key === Reading.SUPPLY_FAN_SPEED);

    if (newSpeed || event instanceof ParamChanged) {
      await this.#showCalculatedFlow();
    }
  }

  async #showCalculatedFlow() {
    const flow = calculatedFlow({
      supplySpeed: this.unit.reading(Reading.SUPPLY_FAN_SPEED),
      exhaustSpeed: this.unit.reading(Reading.FAN_SPEED),
      supplyMax: this.#fullSpeedFlow(FULL_SPEED_PARAMS.supply),
      exhaustMax: this.#fullSpeedFlow(FULL_SPEED_PARAMS.exhaust),
    });

    if (flow !== null) {
      await this.capabilities.add(VascoFlow.CALCULATED);
      await this.capabilities.set(VascoFlow.CALCULATED, flow);
    }
  }

  /**
   * @param {string} id
   * @returns {unknown} what the unit reported, or after a restart what it reported before
   */
  #fullSpeedFlow(id) {
    return this.unit.param(id)?.value ?? this.getSetting(`param_${id}`);
  }
}
