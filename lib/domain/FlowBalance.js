/**
 * @typedef {object} Imbalance
 * @property {number} percent how far the weaker flow lags behind the stronger one
 * @property {'supply' | 'exhaust'} lagging the weaker side
 * @property {number} supply l/s
 * @property {number} exhaust l/s
 */

const MINUTE = 60 * 1000;

/**
 * Watches whether a heat recovery unit moves as much air out as in. One side
 * that keeps lagging points at a clogged filter, or a blocked valve or duct.
 *
 * A unit takes a good while to settle after a change of mode (a Vasco T500
 * some twenty minutes), so a difference counts only once it has lasted; and it
 * is told at most once a day.
 */
export class FlowBalance {
  /** Smallest difference worth telling, in percent; flows choose their own above it. */
  static MIN_PERCENT = 10;

  /** How long the same side must lag. */
  static SETTLE_MS = 30 * MINUTE;

  /** Silence after which an earlier difference no longer counts. */
  static MAX_GAP_MS = 60 * MINUTE;

  /** Time between two reports. */
  static REPEAT_MS = 24 * 60 * MINUTE;

  /** @type {() => number} */
  #clock;

  /** @type {number | null} when it was last told */
  #toldAt;

  /** @type {{ lagging: string, since: number, last: number } | null} */
  #running = null;

  /**
   * @param {object} [options]
   * @param {() => number} [options.clock]
   * @param {number | null} [options.toldAt] epoch ms, from before a restart
   */
  constructor({ clock = Date.now, toldAt = null } = {}) {
    this.#clock = clock;
    this.#toldAt = toldAt;
  }

  /** Starts over, because the unit was given another mode or is defrosting. */
  reset() {
    this.#running = null;
  }

  /**
   * Takes the flows of one status report.
   * @param {unknown} supply l/s
   * @param {unknown} exhaust l/s
   * @returns {Imbalance | null} the difference, when it is time to tell it
   */
  record(supply, exhaust) {
    if (typeof supply !== 'number' || typeof exhaust !== 'number' || supply <= 0 || exhaust <= 0) {
      this.reset();

      return null;
    }

    const now = this.#clock();
    const percent = Math.round((Math.abs(supply - exhaust) / Math.max(supply, exhaust)) * 100);
    const lagging = supply < exhaust ? 'supply' : 'exhaust';

    if (percent < FlowBalance.MIN_PERCENT) {
      this.reset();

      return null;
    }

    const running = this.#running;
    const continues = running?.lagging === lagging && now - running.last <= FlowBalance.MAX_GAP_MS;
    const since = continues ? running.since : now;

    this.#running = { lagging, since, last: now };

    if (now - since < FlowBalance.SETTLE_MS) {
      return null;
    }

    if (this.#toldAt !== null && now - this.#toldAt < FlowBalance.REPEAT_MS) {
      return null;
    }

    this.#toldAt = now;

    return {
      percent, lagging, supply, exhaust,
    };
  }
}
