import { ValidationError } from '../errors.js';
import { NO_ADDRESS, Packet } from '../ramses/Packet.js';

/** @typedef {(packet: Packet) => Promise<void>} Sender */

/**
 * @typedef {object} DemandCurve
 * Where a reading starts to ask for ventilation (0 %) and where it asks for all (100 %).
 * @property {number} co2Low ppm
 * @property {number} co2High ppm
 * @property {number} humidityLow percent
 * @property {number} humidityHigh percent
 */

/**
 * The default curve, after an Orcon CO2 15RF (about 450 ppm asks 10 %, 700
 * ppm 50 %) and the humidity at which bathrooms need extracting.
 * @type {Readonly<DemandCurve>}
 */
export const DEFAULT_CURVE = Object.freeze({
  co2Low: 400,
  co2High: 1000,
  humidityLow: 60,
  humidityHigh: 80,
});

/**
 * @param {number} value
 * @param {number} low
 * @param {number} high
 * @returns {number} 0..100
 */
function ramp(value, low, high) {
  if (high <= low) {
    return value >= high ? 100 : 0;
  }

  return Math.round(Math.min(100, Math.max(0, ((value - low) / (high - low)) * 100)));
}

/**
 * How much ventilation a room asks for: the highest of what its CO₂ and its
 * humidity ask, each rising linearly between the low and high point.
 * @param {{ co2?: number | null, humidity?: number | null }} readings
 * @param {DemandCurve} [curve]
 * @returns {number | null} percent, or null without readings
 */
export function ventilationDemand({ co2 = null, humidity = null }, curve = DEFAULT_CURVE) {
  const asks = [];

  if (co2 !== null) {
    asks.push(ramp(co2, curve.co2Low, curve.co2High));
  }

  if (humidity !== null) {
    asks.push(ramp(humidity, curve.humidityLow, curve.humidityHigh));
  }

  return asks.length > 0 ? Math.max(...asks) : null;
}

/**
 * @param {number} value
 * @param {number} bytes
 * @returns {string}
 */
function hex(value, bytes) {
  return Math.round(value).toString(16).toUpperCase().padStart(bytes * 2, '0');
}

/**
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {string} what
 * @returns {number}
 */
function within(value, min, max, what) {
  const number = Number(value);

  if (!Number.isFinite(number) || number < min || number > max) {
    throw new ValidationError(`${what} must be between ${min} and ${max}`);
  }

  return number;
}

/**
 * A CO₂ and humidity sensor that Homey plays on the bus, bound to a unit:
 * whatever Homey reports (from any sensor it knows) drives the unit's auto
 * mode as a real sensor would. Frames follow an Orcon CO2 sensor.
 *
 * What was not reported again for an hour no longer counts: a sensor that
 * dropped out at 100 % must not keep the unit on high.
 */
export class VirtualSensor {
  /** How long a reading or a demand counts. */
  static STALE_MS = 60 * 60 * 1000;

  /** @type {string} */
  #address;

  /** @type {Sender} */
  #send;

  /** @type {string | null} */
  #unit;

  /** @type {Map<string, Packet>} the last report per code, for repeating */
  #last = new Map();

  /** @type {DemandCurve | null} null when flows set the demand themselves */
  #curve;

  /** Whether the unit takes the demand in one group of four bytes. */
  #shortDemand;

  /** @type {Map<'co2' | 'humidity', { value: number, at: number, code: string }>} */
  #readings = new Map();

  /** @type {{ value: number, at: number, derived: boolean } | null} what the unit was asked last */
  #demand = null;

  /** @type {() => number} */
  #clock;

  /**
   * @param {object} options
   * @param {string} options.address the address Homey plays, e.g. `37:123456`
   * @param {Sender} options.send
   * @param {string | null} [options.unit] the unit it is bound to
   * @param {boolean} [options.shortDemand] whether the unit takes the demand in one group of four bytes
   * @param {DemandCurve | null} [options.curve] derives the demand from CO₂ and humidity; null leaves it to flows
   * @param {number | null} [options.demand] what the unit was asked before a restart
   * @param {() => number} [options.clock]
   */
  constructor({
    address, send, unit = null, shortDemand = false, curve = DEFAULT_CURVE, demand = null, clock = Date.now,
  }) {
    this.#address = address;
    this.#send = send;
    this.#unit = unit;
    this.#shortDemand = shortDemand;
    this.#curve = curve;
    this.#clock = clock;
    this.#demand = demand === null ? null : { value: demand, at: clock(), derived: false };
  }

  /** @param {DemandCurve | null} curve */
  useCurve(curve) {
    this.#curve = curve;
  }

  /** @returns {string} */
  get address() {
    return this.#address;
  }

  /** @returns {string | null} */
  get unit() {
    return this.#unit;
  }

  /**
   * @param {string | null} unit
   * @param {{ shortDemand?: boolean }} [options]
   */
  bindTo(unit, { shortDemand = false } = {}) {
    this.#unit = unit;
    this.#shortDemand = shortDemand;
    // A demand for the unit before this one is not to be repeated.
    this.#last.delete('31E0');
    this.#demand = null;
  }

  /**
   * @param {number} ppm
   * @returns {Promise<number | null>} the demand sent with it, if derived
   */
  async reportCo2(ppm) {
    const value = within(ppm, 0, 0x7ffe, 'CO₂');

    this.#readings.set('co2', { value, at: this.#clock(), code: '1298' });
    await this.#report(this.#announcement('1298', `00${hex(value, 2)}`));

    return this.#deriveDemand();
  }

  /**
   * @param {number} percent relative humidity
   * @returns {Promise<number | null>} the demand sent with it, if derived
   */
  async reportHumidity(percent) {
    const value = within(percent, 0, 100, 'Humidity');

    this.#readings.set('humidity', { value, at: this.#clock(), code: '12A0' });
    await this.#report(this.#announcement('12A0', `00${hex(value, 1)}`));

    return this.#deriveDemand();
  }

  /** @returns {Promise<number | null>} */
  async #deriveDemand() {
    if (!this.#curve || !this.#unit) {
      return null;
    }

    const demand = this.#wanted();

    if (demand !== null) {
      await this.#ask(demand, { derived: true });
    }

    return demand;
  }

  /** @returns {number | null} what the readings that still count ask for, or null without any */
  #wanted() {
    for (const [name, { at, code }] of this.#readings) {
      if (this.#isStale(at)) {
        this.#readings.delete(name);
        this.#last.delete(code);
      }
    }

    return this.#curve && ventilationDemand({
      co2: this.#readings.get('co2')?.value,
      humidity: this.#readings.get('humidity')?.value,
    }, this.#curve);
  }

  /**
   * @param {number} at
   * @returns {boolean}
   */
  #isStale(at) {
    return this.#clock() - at >= VirtualSensor.STALE_MS;
  }

  /** @param {number} percent how much ventilation the sensor asks for */
  async reportDemand(percent) {
    await this.#ask(percent, { derived: false });
  }

  /**
   * @param {number} percent
   * @param {{ derived: boolean }} options whether it follows from the readings
   */
  async #ask(percent, { derived }) {
    const at = this.#clock();
    const value = within(percent, 0, 100, 'Demand');

    if (!this.#unit) {
      throw new ValidationError('Bind the sensor to a unit first');
    }

    const group = `00${hex(value * 2, 1)}00`;

    await this.#report(Packet.create({
      verb: 'I',
      src: this.#address,
      dst: this.#unit,
      code: '31E0',
      payload: this.#shortDemand ? `00${group}` : `00${group}01${group}`,
    }));
    this.#demand = { value, at, derived };
  }

  /**
   * Sends the last reports again, as real sensors do every few minutes, and
   * lowers the demand once what it was based on no longer counts.
   * @returns {Promise<number | null>} the new demand, or null when it stays as it was
   */
  async repeat() {
    const wanted = this.#wanted() ?? 0;
    const demand = this.#demand;
    const follows = demand !== null && ((demand.derived && this.#curve !== null) || this.#isStale(demand.at));
    const changes = this.#unit !== null && follows && demand.value !== wanted;

    if (changes) {
      await this.#ask(wanted, { derived: true });
    }

    for (const packet of this.#last.values()) {
      if (!changes || packet.code !== '31E0') {
        await this.#send(packet);
      }
    }

    return changes ? wanted : null;
  }

  /**
   * @param {string} code
   * @param {string} payload
   * @returns {Packet}
   */
  #announcement(code, payload) {
    return new Packet({
      verb: 'I',
      addresses: [this.#address, NO_ADDRESS, this.#address],
      code,
      payload,
    });
  }

  /** @param {Packet} packet */
  async #report(packet) {
    this.#last.set(packet.code, packet);
    await this.#send(packet);
  }
}
