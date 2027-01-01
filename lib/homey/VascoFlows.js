import { Reading } from '../ramses/decoders.js';
import { READING_BINDINGS } from './ReadingCapabilities.js';

/** One litre per second in cubic metres per hour. */
const M3H_PER_LS = 3.6;

/** The air flows of a Vasco, in the order the device shows them. */
export const VascoFlow = Object.freeze({
  /** Worked out from the fan speeds, as the Vasco app does. */
  CALCULATED: 'measure_ramses_vasco_flow',
  SUPPLY: 'measure_ramses_vasco_supply_flow',
  EXHAUST: 'measure_ramses_vasco_exhaust_flow',
});

/** Parameters with the flow at full speed, in m³/h. */
export const FULL_SPEED_PARAMS = Object.freeze({ supply: '0B', exhaust: '0C' });

/**
 * A Vasco keeps its flows in whole m³/h and sends them in l/s, rounded down.
 * @param {number} litres l/s
 * @returns {number} m³/h
 */
export function toCubicMetres(litres) {
  return Math.round(litres * M3H_PER_LS);
}

const GROUP = Object.freeze(Object.values(VascoFlow));

/** What shows the readings of a Vasco: flows in m³/h and side by side, its fireplace mode, the rest as on any unit. */
export const VASCO_BINDINGS = Object.freeze({
  ...READING_BINDINGS,
  [Reading.SUPPLY_FLOW]: { capability: VascoFlow.SUPPLY, group: GROUP, convert: toCubicMetres },
  [Reading.EXHAUST_FLOW]: { capability: VascoFlow.EXHAUST, group: GROUP, convert: toCubicMetres },
  [Reading.FIREPLACE]: { capability: 'ramses_fireplace' },
});

/**
 * The air flow as the Vasco app shows it: not measured, but the fan speed
 * times the flow set for full speed, averaged over both fans and cut off at
 * one decimal. It follows a change of mode at once, where the measured flows
 * take some ten minutes, but it does not notice a clogged filter.
 * @param {object} values
 * @param {unknown} values.supplySpeed percent
 * @param {unknown} values.exhaustSpeed percent
 * @param {unknown} values.supplyMax m³/h at full speed
 * @param {unknown} values.exhaustMax m³/h at full speed
 * @returns {number | null} m³/h, or null as long as a value is missing
 */
export function calculatedFlow({
  supplySpeed, exhaustSpeed, supplyMax, exhaustMax,
}) {
  if (typeof supplySpeed !== 'number' || typeof exhaustSpeed !== 'number'
    || typeof supplyMax !== 'number' || typeof exhaustMax !== 'number'
    || supplyMax <= 0 || exhaustMax <= 0) {
    return null;
  }

  const flow = (supplySpeed * supplyMax + exhaustSpeed * exhaustMax) / 200;

  // The margin keeps a binary fraction such as 84.69999 from losing a tenth.
  return Math.floor(flow * 10 + 1e-6) / 10;
}
