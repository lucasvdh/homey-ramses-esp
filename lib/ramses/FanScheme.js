import { ValidationError } from '../errors.js';
import { DEFAULT_BINDING, VASCO_BINDING } from './binding.js';
import { FanMode } from './FanMode.js';
import { FAN_PARAMS, paramById, VASCO_PARAMS } from './FanParams.js';

/**
 * @typedef {object} SchemeDefinition
 * @property {string} id
 * @property {string} name the brand, for humans
 * @property {Record<string, string>} modes rate byte → mode, for decoding
 * @property {Record<string, string>} rates mode → rate byte, for commands
 * @property {string} suffix last byte of a `22F1` command
 * @property {Record<string, string>} [suffixes] mode → last byte, for modes that need another one
 * @property {boolean} stateIsMode whether `31D9` reports the mode (else a speed)
 * @property {string} [oem] the maker as `10E0` tells it
 * @property {readonly [string, string]} [boost] what a `22F3` puts around the minutes, for high during the boost
 * @property {readonly [string, string]} [fireplace] the same for its fireplace mode, when it has one
 * @property {readonly import('./FanParams.js').ParamDefinition[]} [params]
 *   its parameters (`2411`), when it numbers them its own way
 * @property {number} [maxFlow] l/s above which an air flow it reports cannot be right
 * @property {import('./binding.js').BindingProfile} [binding] how Homey binds to it, when not as to an Orcon
 */

const {
  OFF, AWAY, LOW, MEDIUM, HIGH, AUTO, HOLIDAY, PARTY,
} = FanMode;

/**
 * How one brand numbers its fan modes. Brands share the RAMSES II codes but
 * not the numbers: `22F1 00 04 ..` is Auto on an Orcon and High on an Itho.
 * The tables follow ramses_rf; the Orcon one is confirmed on a live unit.
 */
export class FanScheme {
  /** @param {SchemeDefinition} definition */
  constructor({
    id, name, modes, rates, suffix, suffixes = {}, stateIsMode, oem, boost = ['0000', ''], fireplace,
    params = FAN_PARAMS, maxFlow, binding = DEFAULT_BINDING,
  }) {
    this.id = id;
    this.name = name;
    this.params = params;
    this.suffix = suffix;
    this.stateIsMode = stateIsMode;
    this.oem = oem ?? null;
    this.boost = boost;
    this.fireplace = fireplace ?? null;
    this.maxFlow = maxFlow ?? null;
    this.binding = binding;
    this.#modes = Object.freeze({ ...modes });
    this.#rates = Object.freeze({ ...rates });
    this.#suffixes = Object.freeze({ ...suffixes });
    Object.freeze(this);
  }

  /** @type {Readonly<Record<string, string>>} */
  #modes;

  /** @type {Readonly<Record<string, string>>} */
  #rates;

  /** @type {Readonly<Record<string, string>>} */
  #suffixes;

  /**
   * @param {string} rate two hex digits
   * @returns {string | null} the mode, or null for numbers this brand does not use
   */
  modeOf(rate) {
    return this.#modes[String(rate).toUpperCase()] ?? null;
  }

  /**
   * @param {string} mode
   * @returns {string} the rate byte that selects the mode
   */
  rateOf(mode) {
    const rate = this.#rates[mode];

    if (!rate) {
      throw new ValidationError(`A ${this.id} unit has no "${mode}" mode; use ${this.modes().join(', ')}`);
    }

    return rate;
  }

  /**
   * @param {string} mode
   * @returns {string} the last byte of the command that selects the mode
   */
  suffixOf(mode) {
    return this.#suffixes[mode] ?? this.suffix;
  }

  /**
   * @param {string} id two hex digits
   * @returns {import('./FanParams.js').ParamDefinition | null} the parameter with this id on this brand
   */
  param(id) {
    return paramById(id, this.params);
  }

  /** @returns {string[]} the modes a user can choose on this brand */
  modes() {
    return Object.keys(this.#rates);
  }

  /**
   * @param {string} mode
   * @returns {boolean} whether a user can choose the mode on this brand
   */
  supports(mode) {
    return mode in this.#rates;
  }
}

/** The brands, by id. */
export const SCHEMES = Object.freeze({
  orcon: new FanScheme({
    id: 'orcon',
    name: 'Orcon',
    oem: '67',
    modes: {
      '00': AWAY, '01': LOW, '02': MEDIUM, '03': HIGH, '04': AUTO, '05': AUTO, '06': HIGH, '07': OFF,
    },
    rates: {
      [LOW]: '01', [MEDIUM]: '02', [HIGH]: '03', [AUTO]: '04', [AWAY]: '00', [OFF]: '07',
    },
    suffix: '04',
    stateIsMode: true,
    boost: ['0012', '03040404'],
  }),
  itho: new FanScheme({
    id: 'itho',
    name: 'Itho',
    oem: '01',
    modes: {
      '00': OFF, '01': AWAY, '02': LOW, '03': MEDIUM, '04': HIGH,
    },
    rates: {
      [LOW]: '02', [MEDIUM]: '03', [HIGH]: '04', [AWAY]: '01', [OFF]: '00',
    },
    suffix: '04',
    stateIsMode: false,
  }),
  vasco: new FanScheme({
    id: 'vasco',
    name: 'Vasco',
    oem: '66',
    modes: {
      '00': OFF, '01': AWAY, '02': LOW, '03': MEDIUM, '04': HIGH, '05': AUTO, '06': HOLIDAY, '07': PARTY,
    },
    rates: {
      [LOW]: '02', [MEDIUM]: '03', [HIGH]: '04', [AUTO]: '05', [AWAY]: '01', [OFF]: '00', [HOLIDAY]: '06', [PARTY]: '07',
    },
    suffix: '06',
    // As the Vasco gateway sends them to a T500.
    suffixes: { [HOLIDAY]: '08', [PARTY]: '08' },
    stateIsMode: true,
    boost: ['0002', '04060000'],
    fireplace: ['0002', '08080000'],
    params: VASCO_PARAMS,
    // The largest units move 500 m³/h. A T500 reports up to 750 for a while after a change of mode.
    maxFlow: 500 / 3.6,
    binding: VASCO_BINDING,
  }),
  climarad: new FanScheme({
    id: 'climarad',
    name: 'ClimaRad',
    oem: '65',
    modes: {
      '00': OFF, '01': AWAY, '02': LOW, '03': MEDIUM, '04': HIGH, '05': AUTO,
    },
    rates: {
      [LOW]: '02', [MEDIUM]: '03', [HIGH]: '04', [AUTO]: '05', [AWAY]: '01', [OFF]: '00',
    },
    suffix: '06',
    stateIsMode: false,
    boost: ['0002', '04060000'],
  }),
  nuaire: new FanScheme({
    id: 'nuaire',
    name: 'Nuaire',
    oem: '6C',
    modes: { '02': MEDIUM, '03': HIGH },
    rates: { [MEDIUM]: '02', [HIGH]: '03' },
    suffix: '0A',
    stateIsMode: false,
  }),
});

/**
 * What Vasco and ClimaRad have in common. Their remotes end a command on the
 * same byte, so until the unit names its maker only this much is certain:
 * nothing here may be of one of the two alone.
 */
export const VASCO_OR_CLIMARAD = new FanScheme({
  id: 'vasco_or_climarad',
  name: 'Vasco / ClimaRad',
  modes: {
    '00': OFF, '01': AWAY, '02': LOW, '03': MEDIUM, '04': HIGH, '05': AUTO,
  },
  rates: {
    [LOW]: '02', [MEDIUM]: '03', [HIGH]: '04', [AUTO]: '05', [AWAY]: '01', [OFF]: '00',
  },
  suffix: '06',
  stateIsMode: true,
  boost: ['0002', '04060000'],
});

/** The scheme used until a unit tells otherwise. */
export const DEFAULT_SCHEME = SCHEMES.orcon;

/**
 * @param {string | null | undefined} id
 * @returns {FanScheme} the scheme with this id, or the default
 */
export function schemeById(id) {
  if (id === VASCO_OR_CLIMARAD.id) {
    return VASCO_OR_CLIMARAD;
  }

  return SCHEMES[/** @type {keyof typeof SCHEMES} */ (String(id ?? ''))] ?? DEFAULT_SCHEME;
}

/**
 * The scheme learnt earlier. Before `VASCO_OR_CLIMARAD` existed, a remote of
 * either was stored as Vasco.
 * @param {object} learnt
 * @param {string | null} [learnt.brand] the scheme by the maker the unit named
 * @param {string | null} [learnt.scheme] the scheme as its remotes revealed it
 * @returns {FanScheme}
 */
export function learntScheme({ brand, scheme }) {
  return schemeById(brand ?? (scheme === SCHEMES.vasco.id ? VASCO_OR_CLIMARAD.id : scheme));
}

/**
 * The scheme a `22F1` command reveals by its last byte, where that byte is
 * unique to one brand family (Vasco and ClimaRad: 06, Nuaire: 0A). Orcon and
 * Itho both end on 04, so 04 reveals nothing.
 * @param {string} suffix
 * @returns {FanScheme | null}
 */
export function schemeBySuffix(suffix) {
  const found = { '06': VASCO_OR_CLIMARAD, '0A': SCHEMES.nuaire }[String(suffix).toUpperCase()];

  return found ?? null;
}

/**
 * The scheme of the maker a unit names in its device info (`10E0`). Unlike
 * the last byte of a command, this also tells Itho from Orcon and ClimaRad
 * from Vasco.
 * @param {string} oem two hex digits
 * @returns {FanScheme | null} null for makers without a scheme
 */
export function schemeByOem(oem) {
  return Object.values(SCHEMES).find((scheme) => scheme.oem === String(oem).toUpperCase()) ?? null;
}
