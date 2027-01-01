import { decodeParam, isParamType, paramById } from '../ramses/FanParams.js';

/** @typedef {import('../ramses/FanScheme.js').FanScheme} FanScheme */
/** @typedef {import('../ramses/Packet.js').Packet} Packet */

/**
 * @typedef {object} ParamView
 * A parameter a unit reported, as it was heard.
 * @property {string} unit address of the unit
 * @property {string | null} brand id of the scheme that names it; null when the unit is not in Homey
 * @property {string} id two hex digits
 * @property {{ en: string, nl: string } | null} name null when this app does not know it
 * @property {'known' | 'unknown' | 'other_type' | 'unreadable'} status `unknown`: no name for this number;
 *   `other_type`: another data type than the named parameter has; `unreadable`: marked unavailable, or of a data
 *   type this app cannot read
 * @property {string} type data type byte
 * @property {number | null} value
 * @property {number | null} min
 * @property {number | null} max
 * @property {number | null} step
 * @property {string | null} units null when not known
 * @property {string} payload as received
 * @property {string} askedBy address the unit replied to
 * @property {number} time epoch ms
 */

/** Hex digits up to and including the step; shorter payloads are requests, or broken. */
const MIN_LENGTH = 42;

/**
 * Every parameter (`2411`) any unit reported since the app started, also those
 * without a name and those another controller asked for. Only listens.
 */
export class ParamInventory {
  /** @type {Map<string, { packet: Packet, time: number }>} the last report, by unit and parameter */
  #reports = new Map();

  /**
   * @param {Packet} packet
   * @param {{ echo?: boolean, time: number }} context
   * @returns {boolean} whether it reported a parameter
   */
  accept(packet, { echo = false, time }) {
    const reports = packet.code === '2411' && (packet.verb === 'RP' || packet.verb === 'I');

    if (echo || !reports || packet.payload.length < MIN_LENGTH) {
      return false;
    }

    this.#reports.set(`${packet.src} ${packet.payload.slice(4, 6)}`, { packet, time });

    return true;
  }

  /**
   * @param {(unit: string) => FanScheme | null} schemeOf the brand of a unit, null when not known
   * @returns {ParamView[]} by unit and parameter
   */
  list(schemeOf) {
    return [...this.#reports.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, { packet, time }]) => ParamInventory.#view(packet, time, schemeOf(packet.src)));
  }

  /**
   * @param {Packet} packet
   * @param {number} time
   * @param {FanScheme | null} scheme
   * @returns {ParamView}
   */
  static #view({ src, dst, payload }, time, scheme) {
    const id = payload.slice(4, 6);
    const type = payload.slice(8, 10);
    const params = scheme?.params ?? [];
    const definition = paramById(id, params);
    const param = isParamType(type) ? decodeParam(payload, params) : null;
    /** @type {ParamView['status']} */
    let status = definition ? 'known' : 'unknown';

    if (!param) {
      status = definition && isParamType(type) && definition.type !== type ? 'other_type' : 'unreadable';
    }

    const named = status === 'known' ? definition : null;

    return {
      unit: src,
      brand: scheme?.id ?? null,
      id,
      name: named?.name ?? null,
      status,
      type,
      value: param?.value ?? null,
      min: param?.min ?? null,
      max: param?.max ?? null,
      step: param?.step ?? null,
      units: named?.units ?? null,
      payload,
      askedBy: dst ?? src,
      time,
    };
  }
}
