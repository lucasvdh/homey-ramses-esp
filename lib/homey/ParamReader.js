/** @typedef {import('../domain/FanUnit.js').FanUnit} FanUnit */
/** @typedef {import('../timers.js').Timers} Timers */

/**
 * Reads the parameters of a unit one at a time, so the bus is not flooded.
 * Asks for the first until the unit answers or is taken not to have any. A
 * reply can get lost; what a unit must have reported before it can be
 * written is then asked once more.
 */
export class ParamReader {
  /** Time between two requests. */
  static SPACING_MS = 1500;

  /** How long to wait for the first answer. */
  static PROBE_MS = 10000;

  /** @type {FanUnit} */
  #unit;

  /** @type {Timers} */
  #timers;

  /** @type {(task: () => Promise<unknown>) => void} */
  #run;

  /** @type {() => void} */
  #onUnsupported;

  /** Counts the rounds of reading, so a new one ends the last. */
  #round = 0;

  /**
   * @param {object} options
   * @param {FanUnit} options.unit
   * @param {Timers} options.timers
   * @param {(task: () => Promise<unknown>) => void} options.run runs a task and logs its failure
   * @param {() => void} options.onUnsupported the unit does not answer parameter requests
   */
  constructor({
    unit, timers, run, onUnsupported,
  }) {
    this.#unit = unit;
    this.#timers = timers;
    this.#run = run;
    this.#onUnsupported = onUnsupported;
  }

  /** Reads them all, from the start. */
  start() {
    this.#round += 1;
    this.#probe(this.#round);
  }

  stop() {
    this.#round += 1;
  }

  /**
   * Asks for parameters that were just written, to show what the unit made of them.
   * @param {string[]} ids
   */
  confirm(ids) {
    ids.forEach((id, index) => {
      this.#after((index + 1) * ParamReader.SPACING_MS, this.#round, () => this.#ask(id));
    });
  }

  /** @param {string} id */
  #ask(id) {
    this.#run(() => this.#unit.readParam(id));
  }

  /** @param {number} round */
  #probe(round) {
    const ids = this.#unit.scheme.params.map((param) => param.id);

    this.#run(async () => {
      if (!(await this.#unit.readParam(ids[0]))) {
        this.#onUnsupported();

        return;
      }

      this.#after(ParamReader.PROBE_MS, round, () => {
        if (this.#unit.paramsSupported) {
          this.#read(ids.slice(1), round);
        } else {
          this.#probe(round);
        }
      });
    });
  }

  /**
   * @param {string[]} ids
   * @param {number} round
   * @param {boolean} [again] whether these were asked before
   */
  #read([id, ...rest], round, again = false) {
    if (id !== undefined) {
      this.#ask(id);
      this.#after(ParamReader.SPACING_MS, round, () => this.#read(rest, round, again));

      return;
    }

    const missing = this.#unit.scheme.params.filter((param) => param.bare && !this.#unit.param(param.id));

    if (!again && missing.length > 0) {
      this.#read(missing.map((param) => param.id), round, true);
    }
  }

  /**
   * @param {number} ms
   * @param {number} round
   * @param {() => void} task
   */
  #after(ms, round, task) {
    this.#timers.setTimeout(() => {
      if (round === this.#round) {
        task();
      }
    }, ms);
  }
}
