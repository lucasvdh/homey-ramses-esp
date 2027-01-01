import { FlowsImbalanced } from '../../domain/events.js';
import { toCubicMetres } from '../VascoFlows.js';
import { FanCards, FanFlowCards } from './FanFlowCards.js';

/** @typedef {import('../../domain/events.js').DeviceEvent} DeviceEvent */
/** @typedef {import('./FanFlowCards.js').FanDevice} FanDevice */
/** @typedef {import('./FlowCardSet.js').TriggerInvocation} TriggerInvocation */

/** Flow card ids that only the driver `vasco` has. */
export const VascoCards = Object.freeze({
  FLOWS_IMBALANCED: 'vasco_flows_imbalanced',
  MODE_CHANGED_TO: 'vasco_fan_mode_changed_to',
  MODE_IS: 'vasco_fan_mode_is',
  SET_MODE: 'set_vasco_fan_mode',
  START_FIREPLACE: 'start_fireplace',
  STOP_FIREPLACE: 'stop_fireplace',
});

/**
 * Flow cards of a Vasco: those with a mode, as it has modes no other brand
 * has, the one with air flows, as it shows them in m³/h, and its fireplace
 * mode. It shares the other cards with the ventilation unit, whose driver
 * registers what they do.
 */
export class VascoFlowCards extends FanFlowCards {
  /** @returns {this} */
  register() {
    this.filterTrigger(VascoCards.MODE_CHANGED_TO, (args, state) => {
      return args.mode === state.mode;
    });

    this.filterTrigger(VascoCards.FLOWS_IMBALANCED, (args, state) => {
      return state.percent >= args.percent;
    });

    this.onCondition(VascoCards.MODE_IS, ({ device, mode }) => {
      return /** @type {FanDevice} */ (device).unit.mode === mode;
    });

    this.onAction(VascoCards.SET_MODE, ({ device, mode }) => {
      return /** @type {FanDevice} */ (device).unit.setMode(mode);
    });
    this.onAction(VascoCards.START_FIREPLACE, ({ device, minutes }) => {
      return /** @type {FanDevice} */ (device).unit.fireplace(minutes);
    });
    this.onAction(VascoCards.STOP_FIREPLACE, ({ device }) => {
      return /** @type {FanDevice} */ (device).unit.fireplace(0);
    });

    return this;
  }

  /**
   * @param {DeviceEvent} event
   * @param {string} [language] for the words in tokens
   * @returns {TriggerInvocation[]}
   */
  static translate(event, language = 'en') {
    return super.translate(event, language).map((invocation) => {
      if (invocation.card === FanCards.MODE_CHANGED_TO) {
        return { ...invocation, card: VascoCards.MODE_CHANGED_TO };
      }

      if (event instanceof FlowsImbalanced) {
        return {
          ...invocation,
          card: VascoCards.FLOWS_IMBALANCED,
          tokens: {
            ...invocation.tokens,
            supply: toCubicMetres(event.supply),
            exhaust: toCubicMetres(event.exhaust),
          },
        };
      }

      return invocation;
    });
  }
}
