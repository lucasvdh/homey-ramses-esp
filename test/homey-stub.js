/** Stands in for the `homey` module, which only exists on a Homey. */

import { FakeCapabilityHost, FakeTimers } from './fakes.js';

/** The part of `Homey.Device` the drivers use. */
class Device extends FakeCapabilityHost {
  /** @type {Map<string, (value: any) => Promise<void>>} */
  listeners = new Map();

  /** @type {string | null} */
  warning = null;

  /** @type {unknown[]} */
  errors = [];

  /**
   * @param {object} options
   * @param {string} options.id
   * @param {string[]} [options.capabilities]
   * @param {Record<string, any>} [options.settings]
   * @param {Record<string, any>} [options.store]
   * @param {any} options.app
   */
  constructor({
    id, capabilities = [], settings = {}, store = {}, app,
  }) {
    super(capabilities);
    this.id = id;
    this.settings = { ...settings };
    this.store = { ...store };
    this.timers = new FakeTimers();
    this.homey = {
      app,
      setTimeout: this.timers.setTimeout.bind(this.timers),
      clearTimeout: this.timers.clearTimeout.bind(this.timers),
      setInterval: () => 0,
      clearInterval: () => {},
      __: (/** @type {string} */ key) => key,
      i18n: { getLanguage: () => 'en' },
    };
  }

  log = () => {};

  error = (/** @type {unknown[]} */ ...args) => {
    this.errors.push(...args);
  };

  getData() {
    return { id: this.id };
  }

  getName() {
    return this.id;
  }

  getAvailable() {
    return true;
  }

  getSettings() {
    return this.settings;
  }

  /** @param {string} key */
  getSetting(key) {
    return this.settings[key] ?? null;
  }

  /** @param {Record<string, any>} values */
  async setSettings(values) {
    Object.assign(this.settings, values);
  }

  /** @param {string} key */
  getStoreValue(key) {
    return this.store[key] ?? null;
  }

  /**
   * @param {string} key
   * @param {unknown} value
   */
  async setStoreValue(key, value) {
    this.store[key] = value;
  }

  /** @param {string} text */
  async setWarning(text) {
    this.warning = text;
  }

  async unsetWarning() {
    this.warning = null;
  }

  /**
   * @param {string} id
   * @param {(value: any) => Promise<void>} listener
   */
  registerCapabilityListener(id, listener) {
    if (!this.hasCapability(id)) {
      throw new Error(`Invalid Capability: ${id}`);
    }

    this.listeners.set(id, listener);
  }

  /**
   * @param {string} id
   * @param {unknown} value
   */
  async triggerCapabilityListener(id, value) {
    await this.listeners.get(id)?.(value);
  }
}

class App {
  log = () => {};

  error = () => {};
}

export default { App, Device, Driver: class {} };
