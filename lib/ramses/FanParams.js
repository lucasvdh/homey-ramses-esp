import { ValidationError } from '../errors.js';

/**
 * @typedef {object} ParamDefinition
 * A setting inside a heat recovery unit (code `2411`), after ramses_rf.
 * @property {string} id two hex digits
 * @property {{ en: string, nl: string }} name
 * @property {string} type data type byte: 0F percent, 92 °C, 91 tenths of °C, 00 minutes (Vasco: percent),
 *   10 count/days, 01 tenths of a percent
 * @property {number} min in user units
 * @property {number} max in user units
 * @property {number} step in user units
 * @property {string} units
 * @property {boolean} bare whether a write leaves the range and trailer empty, as Vasco does
 * @property {string | null} highest the parameter this one may not exceed
 * @property {string | null} lowest the parameter this one may not go below
 */

/**
 * @typedef {object} ParamValue
 * A parameter as a unit reports it, in user units (percent, °C, minutes).
 * @property {string} id
 * @property {string} type
 * @property {number} value
 * @property {number} min
 * @property {number} max
 * @property {number} step
 * @property {string} trailer the two closing bytes; a write echoes the second
 */

/**
 * @param {Array<Array<string | number>>} rows id, en, nl, type, min, max, step, units
 * @param {{ bare?: boolean, pairs?: readonly (readonly [string, string])[] }} [options] pairs: lowest and highest
 * @returns {readonly ParamDefinition[]}
 */
function table(rows, { bare = false, pairs = [] } = {}) {
  return Object.freeze(rows.map(([id, en, nl, type, min, max, step, units]) => Object.freeze({
    id: String(id),
    name: Object.freeze({ en: String(en), nl: String(nl) }),
    type: String(type),
    min: Number(min),
    max: Number(max),
    step: Number(step),
    units: String(units),
    bare,
    highest: pairs.find(([lowest]) => lowest === id)?.[1] ?? null,
    lowest: pairs.find(([, highest]) => highest === id)?.[0] ?? null,
  })));
}

/**
 * The parameters this app knows, with the ranges ramses_rf documents. Units
 * report their own range with every value, which takes precedence.
 * @type {readonly ParamDefinition[]}
 */
export const FAN_PARAMS = table([
  ['31', 'Time to change filter', 'Filter vervangen na', '10', 0, 1800, 30, 'days'],
  ['3D', 'Away: supply fan', 'Afwezig: toevoer', '0F', 0, 40, 0.5, '%'],
  ['3E', 'Away: exhaust fan', 'Afwezig: afvoer', '0F', 0, 40, 0.5, '%'],
  ['3F', 'Low: supply fan', 'Laag: toevoer', '0F', 0, 75, 0.5, '%'],
  ['40', 'Low: exhaust fan', 'Laag: afvoer', '0F', 0, 75, 0.5, '%'],
  ['41', 'Medium: supply fan', 'Midden: toevoer', '0F', 0, 75, 0.5, '%'],
  ['42', 'Medium: exhaust fan', 'Midden: afvoer', '0F', 0, 75, 0.5, '%'],
  ['43', 'High: supply fan', 'Hoog: toevoer', '0F', 0, 100, 0.5, '%'],
  ['44', 'High: exhaust fan', 'Hoog: afvoer', '0F', 0, 100, 0.5, '%'],
  ['95', 'Boost: supply and exhaust', 'Boost: toevoer en afvoer', '0F', 0, 100, 0.5, '%'],
  ['4B', 'Bypass test (0 auto, 1 open, 2 closed)', 'Bypasstest (0 auto, 1 open, 2 dicht)', '00', 0, 2, 1, ''],
  ['4C', 'Away mode timer', 'Timer afwezig', '00', 0, 180, 10, 'min'],
  ['4E', 'Humidity scenario (0 medium, 1 high)', 'Vochtscenario (0 midden, 1 hoog)', '00', 0, 1, 1, ''],
  ['50', 'Low mode timer', 'Timer laag', '00', 0, 180, 10, 'min'],
  ['52', 'Humidity sensor sensitivity', 'Gevoeligheid vochtsensor', '01', 0, 25, 0.1, '%'],
  ['54', 'Humidity sensor overrun', 'Nalooptijd vochtsensor', '00', 15, 60, 1, 'min'],
  ['64', 'Exhaust temperature limit', 'Temperatuurgrens afvoer', '92', 5, 25, 1, '°C'],
  ['65', 'Supply temperature limit', 'Temperatuurgrens toevoer', '92', 5, 25, 1, '°C'],
  ['75', 'Comfort temperature', 'Comforttemperatuur', '92', 0, 30, 0.5, '°C'],
  ['CA', 'Bypass override timer', 'Timer bypass handmatig', '00', 0, 180, 10, 'min'],
  ['CB', 'Summer mode limit', 'Grens zomerstand', '92', 15, 25, 1, '°C'],
  ['CE', 'Winter mode limit', 'Grens winterstand', '92', 5, 15, 1, '°C'],
  ['CF', 'Bypass hysteresis', 'Hysterese bypass', '92', 0.5, 5, 0.5, '°C'],
  ['F5', 'Pre-heater limit', 'Grens voorverwarmer', '92', -15, -5, 1, '°C'],
  ['F6', 'Pre-heater hysteresis', 'Hysterese voorverwarmer', '92', 0.5, 5, 0.5, '°C'],
]);

/**
 * The parameters of a Vasco heat recovery unit, which numbers them its own
 * way: 54 is the party mode here, not the overrun of a humidity sensor. Taken
 * from a T500 answering the Vasco gateway, which asks for them in the order
 * of the settings in the Vasco app. 21 to 23 are not in that app, but in the
 * service tool of Vasco. The unit sets no maximum for 23, so its range is ours.
 * The fan speeds at the end are the "Flow Limits" of that tool.
 * @type {readonly ParamDefinition[]}
 */
export const VASCO_PARAMS = table([
  ['0B', 'High: supply', 'Hoogstand: toevoer', '10', 0, 1000, 1, 'm³/h'],
  ['0C', 'High: exhaust', 'Hoogstand: afvoer', '10', 0, 1000, 1, 'm³/h'],
  ['53', 'Party: supply', 'Partystand: toevoer', '00', 0, 100, 1, '%'],
  ['54', 'Party: exhaust', 'Partystand: afvoer', '00', 0, 100, 1, '%'],
  ['09', 'Medium: supply', 'Middenstand: toevoer', '00', 0, 100, 1, '%'],
  ['0A', 'Medium: exhaust', 'Middenstand: afvoer', '00', 0, 100, 1, '%'],
  ['07', 'Low: supply', 'Laagstand: toevoer', '00', 0, 100, 1, '%'],
  ['08', 'Low: exhaust', 'Laagstand: afvoer', '00', 0, 100, 1, '%'],
  ['51', 'Holiday: supply', 'Vakantiestand: toevoer', '00', 0, 100, 1, '%'],
  ['52', 'Holiday: exhaust', 'Vakantiestand: afvoer', '00', 0, 100, 1, '%'],
  ['20', 'Bypass: indoor temperature', 'Bypass: binnentemperatuur', '91', -20, 50, 0.1, '°C'],
  ['21', 'Bypass: closes below outdoor temperature', 'Bypass: dicht onder buitentemperatuur', '91', -20, 50, 0.1, '°C'],
  ['22', 'Bypass: temperature offset', 'Bypass: temperatuurverschil', '91', -20, 50, 0.1, '°C'],
  ['23', 'Bypass: cycle time', 'Bypass: cyclustijd', '10', 600, 7200, 1, 's'],
  ['24', 'Pre-heater: outdoor temperature', 'Voorverwarming: buitentemperatuur', '91', -20, 50, 0.1, '°C'],
  ['25', 'Minimum supply temperature', 'Minimale toevoertemperatuur', '91', -20, 50, 0.1, '°C'],
  ['2B', 'Time to change filter', 'Filter vervangen na', '10', 0, 1800, 30, 'days'],
  ['0E', 'Low: lowest fan speed', 'Laagstand: laagste ventilatorsnelheid', '00', 0, 100, 1, '%'],
  ['0F', 'Low: highest fan speed', 'Laagstand: hoogste ventilatorsnelheid', '00', 0, 100, 1, '%'],
  ['10', 'Medium: lowest fan speed', 'Middenstand: laagste ventilatorsnelheid', '00', 0, 100, 1, '%'],
  ['11', 'Medium: highest fan speed', 'Middenstand: hoogste ventilatorsnelheid', '00', 0, 100, 1, '%'],
  ['12', 'High: lowest fan speed', 'Hoogstand: laagste ventilatorsnelheid', '00', 0, 100, 1, '%'],
  ['13', 'High: highest fan speed', 'Hoogstand: hoogste ventilatorsnelheid', '00', 0, 100, 1, '%'],
  ['58', 'Holiday: lowest fan speed', 'Vakantiestand: laagste ventilatorsnelheid', '00', 0, 100, 1, '%'],
  ['59', 'Holiday: highest fan speed', 'Vakantiestand: hoogste ventilatorsnelheid', '00', 0, 100, 1, '%'],
  ['5A', 'Party: lowest fan speed', 'Partystand: laagste ventilatorsnelheid', '00', 0, 100, 1, '%'],
  ['5B', 'Party: highest fan speed', 'Partystand: hoogste ventilatorsnelheid', '00', 0, 100, 1, '%'],
], {
  bare: true,
  pairs: [['0E', '0F'], ['10', '11'], ['12', '13'], ['58', '59'], ['5A', '5B']],
});

/**
 * @param {string} id
 * @param {readonly ParamDefinition[]} [params] the table of the brand
 * @returns {ParamDefinition | null}
 */
export function paramById(id, params = FAN_PARAMS) {
  return params.find((param) => param.id === String(id).toUpperCase()) ?? null;
}

/** Data type of which the value is only 16 bits wide, though its range has 32. */
const SHORT_TYPE = '91';

/** Raw units per user unit, by data type. */
const SCALE = Object.freeze({
  '0F': 2, '92': 100, '91': 10, '01': 10,
});

/** Data types of which the value can be read. */
const PARAM_TYPES = Object.freeze(['00', '01', '0F', '10', '91', '92']);

/**
 * @param {string} type data type byte
 * @returns {boolean} whether values of this type can be read
 */
export function isParamType(type) {
  return PARAM_TYPES.includes(type);
}

/**
 * @param {string} type
 * @returns {number} raw counts per user unit
 */
function scaleOf(type) {
  return SCALE[/** @type {keyof typeof SCALE} */ (type)] ?? 1;
}

/**
 * @param {string} hex eight hex digits
 * @returns {number} signed 32-bit integer
 */
function int32(hex) {
  const value = parseInt(hex, 16);

  return value > 0x7fffffff ? value - 0x100000000 : value;
}

/**
 * @param {string} hex eight hex digits, of which a Vasco uses the last four for a temperature (0000FFE2 = -3.0 °C)
 * @returns {number} signed 16-bit integer
 */
function int16(hex) {
  const value = parseInt(hex.slice(4), 16);

  return value > 0x7fff ? value - 0x10000 : value;
}

/**
 * @param {number} value
 * @returns {string} signed 32-bit integer as eight hex digits
 */
function hex32(value) {
  return ((value < 0 ? value + 0x100000000 : value) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/**
 * A raw maximum this high is no range: some units (Orcon HRC400) report
 * 0..FFFE for parameters they set no limits on.
 */
const OPEN_MAX = 0xfffe;

/**
 * Reads a parameter from a `2411` reply:
 * `00 PPPP 00 TT VVVVVVVV MMMMMMMM XXXXXXXX SSSSSSSS ZZZZ`.
 * When the unit reports an open range, the range of the table applies.
 * A Vasco closes with a trailer of one byte.
 *
 * Brands reuse the numbers for other things, so a reply whose data type is
 * not that of the table is another parameter, and is ignored: better no value
 * than one under the wrong name.
 * @param {string} payload
 * @param {readonly ParamDefinition[]} [params] the table of the brand
 * @returns {ParamValue | null} null for requests and parameters a unit marks unavailable
 */
export function decodeParam(payload, params = FAN_PARAMS) {
  if (payload.length < 42) {
    return null;
  }

  const id = payload.slice(4, 6);
  const type = payload.slice(8, 10);
  const scale = scaleOf(type);
  const digits = payload.slice(10, 18);
  const raw = type === SHORT_TYPE ? int16(digits) : int32(digits);

  const rawMax = int32(payload.slice(26, 34));
  const definition = paramById(id, params);
  const bare = params.some((param) => param.bare);

  // Markers for "unavailable"; on a Vasco these are normal values (255 m³/h, -0.1 °C).
  if (!bare && (raw === -1 || raw === 0xff)) {
    return null;
  }

  const open = rawMax >= OPEN_MAX && definition !== null;

  if (definition && !open && definition.type !== type) {
    return null;
  }

  const rawMin = int32(payload.slice(18, 26));
  // A Vasco reports 0..FFFFFFFF when it sets no maximum.
  const limitless = rawMax === -1 && rawMin > rawMax && definition !== null;
  const ours = open || limitless;

  return {
    id,
    type,
    value: raw / scale,
    min: ours ? definition.min : rawMin / scale,
    max: ours ? definition.max : rawMax / scale,
    step: ours ? definition.step : int32(payload.slice(34, 42)) / scale,
    trailer: payload.slice(42, 46).padEnd(4, '0'),
  };
}

/**
 * Refuses a lowest value above its highest, and the other way around.
 * @param {string} id
 * @param {number} value in user units
 * @param {(id: string) => number | undefined} valueOf what the other parameter is, or is about to be
 * @param {readonly ParamDefinition[]} [params] the table of the brand
 */
export function checkPair(id, value, valueOf, params = FAN_PARAMS) {
  const definition = paramById(id, params);
  const other = paramById(definition?.highest ?? definition?.lowest ?? '', params);

  if (!definition || !other) {
    return;
  }

  const limit = valueOf(other.id);

  if (limit === undefined) {
    throw new ValidationError(`The unit has not reported "${other.name.en}" yet`);
  }

  if (definition.highest ? value > limit : value < limit) {
    const bound = definition.highest ? 'above' : 'below';

    throw new ValidationError(`${definition.name.en} cannot be ${bound} ${other.name.en} (${limit})`);
  }
}

/**
 * The order to write parameters in. Of a lowest and a highest value the one
 * that widens the range goes first, so they never cross in the unit.
 * @param {Readonly<Record<string, number>>} values in user units, by id
 * @param {(id: string) => number | undefined} valueOf what the unit reported last
 * @param {readonly ParamDefinition[]} [params] the table of the brand
 * @returns {string[]} ids
 */
export function writeOrder(values, valueOf, params = FAN_PARAMS) {
  const widens = (/** @type {string} */ id) => {
    const definition = paramById(id, params);
    const change = values[id] - (valueOf(id) ?? values[id]);

    return (Boolean(definition?.highest) && change < 0) || (Boolean(definition?.lowest) && change > 0);
  };

  const ids = Object.keys(values);

  return [...ids.filter(widens), ...ids.filter((id) => !widens(id))];
}

/**
 * Builds the payload that writes a parameter. The range and trailer come
 * from what the unit reported, or from the table when it has not yet.
 * @param {string} id
 * @param {number} value in user units
 * @param {ParamValue | null} [known] the last value the unit reported
 * @param {readonly ParamDefinition[]} [params] the table of the brand
 * @returns {string} payload of a `W 2411`
 */
export function encodeParam(id, value, known = null, params = FAN_PARAMS) {
  const definition = paramById(id, params);

  if (definition?.bare && !known) {
    throw new ValidationError(`The unit has not reported "${definition.name.en}" yet`);
  }

  const base = known ?? (definition && {
    id: definition.id,
    type: definition.type,
    min: definition.min,
    max: definition.max,
    step: definition.step,
    trailer: definition.type === '92' || definition.type === '00' || definition.type === '10' ? '0001' : '0032',
  });

  if (!base) {
    throw new ValidationError(`Unknown fan parameter "${id}"`);
  }

  const number = Number(value);

  if (!Number.isFinite(number) || number < base.min || number > base.max) {
    throw new ValidationError(`${definition?.name.en ?? id} must be between ${base.min} and ${base.max}`);
  }

  const scale = scaleOf(base.type);
  const raw = (/** @type {number} */ amount) => hex32(Math.round(amount * scale));

  if (definition?.bare) {
    const digits = base.type === SHORT_TYPE ? `0000${raw(number).slice(4)}` : raw(number);

    return `0000${base.id.toUpperCase()}00${base.type}${digits}${'0'.repeat(26)}`;
  }

  // A unit replies with a status byte in front of the trailer (A6 2C); a write carries 00 there.
  const trailer = `00${base.trailer.slice(2, 4)}`;

  return `0000${base.id.toUpperCase()}00${base.type}${raw(number)}${raw(base.min)}${raw(base.max)}${raw(base.step)}${trailer}`;
}
