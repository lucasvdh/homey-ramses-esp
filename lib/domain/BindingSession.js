import { RamsesError } from '../errors.js';
import {
  Addressing, confirmPacket, offerPacket, parseBinding, Phase,
} from '../ramses/binding.js';

/** @typedef {import('../ramses/Packet.js').Packet} Packet */
/** @typedef {import('../timers.js').Timers} Timers */

/** No unit accepted the offer in time; the unit was not in binding mode. */
export class BindingTimeoutError extends RamsesError {
  constructor() {
    super('No unit accepted the binding; put the unit in binding mode first', { code: 'BINDING_TIMEOUT' });
  }
}

/**
 * Binds a device Homey plays (a remote, a CO₂ sensor) to a unit in binding
 * mode: repeats the offers in turn until a unit accepts, then confirms. Only the
 * expected unit counts when one is given, so a neighbour's unit that happens
 * to be in binding mode is not bound by accident.
 */
export class BindingSession {
  /** Time between two offers. */
  static OFFER_INTERVAL_MS = 5000;

  /** How long to keep offering. */
  static TIMEOUT_MS = 90000;

  /** @type {string} */
  #supplicant;

  /** @type {ReadonlyArray<ReadonlyArray<readonly [string, string]>>} */
  #offers;

  /** @type {readonly string[]} */
  #addressing;

  /** @type {number} */
  #timeout;

  /** How many offers were sent, to pick the next one. */
  #turn = 0;

  /** @type {string | null} */
  #expected;

  /** @type {(packet: Packet) => Promise<void>} */
  #send;

  /** @type {Timers} */
  #timers;

  /** @type {Array<unknown>} */
  #handles = [];

  /** @type {((unit: string) => void) | null} */
  #resolve = null;

  /** @type {((error: unknown) => void) | null} */
  #reject = null;

  /**
   * @param {object} options
   * @param {string} options.supplicant the address Homey binds as
   * @param {ReadonlyArray<ReadonlyArray<readonly [string, string]>>} options.offers
   *   one or more offers of index and code pairs, sent in turn
   * @param {string | null} [options.unit] the only unit that may accept
   * @param {readonly string[]} [options.addressing] see `Addressing`, in turn as well
   * @param {number} [options.timeoutMs] how long to keep offering
   * @param {(packet: Packet) => Promise<void>} options.send
   * @param {Timers} options.timers
   */
  constructor({
    supplicant, offers, unit = null, addressing = [Addressing.SELF], timeoutMs = BindingSession.TIMEOUT_MS,
    send, timers,
  }) {
    this.#supplicant = supplicant;
    this.#offers = offers;
    this.#expected = unit;
    this.#addressing = addressing;
    this.#timeout = timeoutMs;
    this.#send = send;
    this.#timers = timers;
  }

  /** @returns {string} */
  get supplicant() {
    return this.#supplicant;
  }

  /**
   * Starts offering.
   * @returns {Promise<string>} the address of the unit that accepted
   */
  start() {
    return new Promise((resolve, reject) => {
      this.#resolve = resolve;
      this.#reject = reject;

      const deadline = this.#timers.setTimeout(() => {
        this.#finish();
        reject(new BindingTimeoutError());
      }, this.#timeout);

      this.#handles.push(deadline);
      this.#sendOffer(reject);
    });
  }

  /**
   * Offers a packet heard on the bus to the session.
   * @param {Packet} packet
   * @returns {boolean} whether it completed the binding
   */
  handle(packet) {
    const message = parseBinding(packet);

    if (!this.#resolve || message?.phase !== Phase.ACCEPT || message.to !== this.#supplicant) {
      return false;
    }

    // An accept lists what the unit sends; anything else is a mangled frame.
    if (message.bindings.length === 0 || packet.payload.length % 12 !== 0) {
      return false;
    }

    if (this.#expected && message.from !== this.#expected) {
      return false;
    }

    const resolve = this.#resolve;
    const reject = this.#reject;

    this.#finish();
    // Without the confirmation the unit does not keep the binding.
    this.#send(confirmPacket(this.#supplicant, message.from)).then(() => resolve(message.from), reject);

    return true;
  }

  /** Stops offering without a result. */
  cancel() {
    this.#finish();
  }

  /** @param {(error: unknown) => void} reject */
  #sendOffer(reject) {
    if (!this.#resolve) {
      return;
    }

    const offer = this.#offers[this.#turn % this.#offers.length];
    const addressing = this.#addressing[this.#turn % this.#addressing.length];

    this.#turn += 1;
    this.#send(offerPacket(this.#supplicant, offer, addressing)).catch((error) => {
      this.#finish();
      reject(error);
    });

    this.#handles.push(this.#timers.setTimeout(() => {
      this.#sendOffer(reject);
    }, BindingSession.OFFER_INTERVAL_MS));
  }

  #finish() {
    this.#resolve = null;
    this.#reject = null;

    for (const handle of this.#handles) {
      this.#timers.clearTimeout(handle);
    }

    this.#handles = [];
  }
}
