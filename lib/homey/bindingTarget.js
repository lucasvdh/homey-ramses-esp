import { RamsesError } from '../errors.js';
import { DEFAULT_SCHEME, schemeById } from '../ramses/FanScheme.js';

/** @typedef {import('../ramses/FanScheme.js').FanScheme} FanScheme */

/**
 * @typedef {object} KnownUnit
 * A ventilation unit in Homey.
 * @property {string} address
 * @property {FanScheme} scheme
 * @property {boolean} [branded] whether its driver is that of its brand
 */

/** Setting value that takes the brand from the unit in Homey. */
export const AUTO_BRAND = 'auto';

/**
 * The same unit may be in Homey twice, as a general unit and as one of its
 * brand. The one of its brand counts, else the one that knows its brand.
 * @template {KnownUnit} T
 * @param {T[]} units
 * @returns {T[]} each address once
 */
export function distinctUnits(units) {
  /** @type {Map<string, T>} */
  const byAddress = new Map();

  for (const unit of units) {
    const known = byAddress.get(unit.address);

    if (!known || (!known.branded && (unit.branded || known.scheme === DEFAULT_SCHEME))) {
      byAddress.set(unit.address, unit);
    }
  }

  return [...byAddress.values()];
}

/**
 * Decides which brand the sensor Homey plays binds to, and which unit.
 * @param {object} options
 * @param {unknown} options.brand `auto` or the id of a scheme
 * @param {unknown} options.address the unit the user filled in, if any
 * @param {KnownUnit[]} options.units the units in Homey
 * @returns {{ scheme: FanScheme, unit: string | null } | null} `unit` is the only one that may accept, or null
 *   when any may; null when the user has to tell which unit it is
 */
export function bindingTarget({ brand, address, units }) {
  const auto = !brand || brand === AUTO_BRAND;
  const chosen = String(address ?? '').trim();
  const known = distinctUnits(units);

  if (chosen !== '') {
    const scheme = auto ? known.find((unit) => unit.address === chosen)?.scheme : schemeById(String(brand));

    return { scheme: scheme ?? DEFAULT_SCHEME, unit: chosen };
  }

  const candidates = auto ? known : known.filter(({ scheme }) => scheme === schemeById(String(brand)));
  const scheme = auto
    ? (candidates.find((unit) => unit.scheme.binding.needsUnit) ?? candidates[0])?.scheme ?? DEFAULT_SCHEME
    : schemeById(String(brand));

  if (!scheme.binding.needsUnit) {
    return { scheme, unit: null };
  }

  return candidates.length === 1 ? { scheme, unit: candidates[0].address } : null;
}

/**
 * @param {'binding_started' | 'binding_timeout'} text
 * @param {import('../ramses/binding.js').BindingProfile} profile
 * @returns {string} the key of the text that explains the binding for this brand
 */
export function bindingText(text, { guide }) {
  return guide ? `device.${text}_${guide}` : `device.${text}`;
}

/**
 * @param {unknown} error why a binding failed
 * @param {import('../ramses/binding.js').BindingProfile} profile
 * @returns {string | null} the key of the text to show; null when the error speaks for itself
 */
export function bindingFailure(error, profile) {
  const timedOut = error instanceof RamsesError && error.code === 'BINDING_TIMEOUT';

  return timedOut ? bindingText('binding_timeout', profile) : null;
}
