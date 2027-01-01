/** The devices themselves, on a stand-in for Homey. */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { describe, it } from 'node:test';
import { setImmediate as settled } from 'node:timers/promises';
import { FanMode, fanModes } from '../lib/ramses/FanMode.js';
import { FAN_PARAMS, VASCO_PARAMS } from '../lib/ramses/FanParams.js';
import { SCHEMES, VASCO_OR_CLIMARAD } from '../lib/ramses/FanScheme.js';
import { Packet } from '../lib/ramses/Packet.js';
import { distinctUnits } from '../lib/homey/bindingTarget.js';

registerHooks({
  resolve: (specifier, context, next) => (specifier === 'homey'
    ? { url: new URL('./homey-stub.js', import.meta.url).href, shortCircuit: true }
    : next(specifier, context)),
});

const { default: FanDevice } = await import('../drivers/fan/device.js');
const { default: VascoDevice } = await import('../drivers/vasco/device.js');

const UNIT = '32:155617';
const REMOTE = '37:171871';
const GATEWAY = '18:203612';
const MODES = { fan: 'ramses_fan_mode', vasco: 'ramses_vasco_fan_mode' };

/**
 * @param {any} Device
 * @param {{ capabilities?: string[], settings?: object, store?: object }} [options]
 */
async function start(Device, { capabilities, settings, store } = {}) {
  /** @type {Packet[]} */
  const sent = [];
  /** @type {unknown[]} */
  const published = [];
  /** @type {Array<(packet: Packet) => void>} */
  const listeners = [];
  const app = {
    gateways: {
      on: (/** @type {string} */ name, /** @type {(packet: Packet) => void} */ listener) => {
        if (name === 'packet') {
          listeners.push(listener);
        }
      },
      off: () => {},
      send: async (/** @type {Packet} */ packet) => {
        if (app.offline) {
          throw new Error('offline');
        }

        sent.push(packet);
      },
    },
    offline: false,
    publishFan: (/** @type {unknown} */ device) => published.push(device),
    deviceName: () => null,
  };
  const device = new Device({
    id: UNIT,
    app,
    capabilities: capabilities ?? [Device === VascoDevice ? MODES.vasco : MODES.fan, 'button.bind_remote'],
    settings: { remote_id: REMOTE, model: 'VMD', ...settings },
    store: { schema: 5, gateway: GATEWAY, ...store },
  });

  device.driver = { flowCards: { fire: async () => {} } };
  await device.onInit();

  return {
    device,
    sent,
    published,
    app,
    /** @param {string} line */
    hear: async (line) => {
      const packet = Packet.parse(line);

      assert.ok(packet);
      device.unit.accept(packet);
      await settled();
    },
  };
}

const report = (/** @type {string} */ payload) => `RP --- ${UNIT} ${GATEWAY} --:------ 2411 022 ${payload}`;
const LOWEST = report('00001013000000001900000000000000640000000164');
const HIGHEST = report('00001114000000003C00000000000000640000000164');
const writes = (/** @type {Packet[]} */ sent) => sent.filter(({ verb, code }) => verb === 'W' && code === '2411');

describe('Vasco device', () => {
  it('replaces the list of modes and the bypass of an earlier version', async () => {
    const { device } = await start(VascoDevice, {
      capabilities: [MODES.fan, 'ramses_bypass_mode', 'button.bind_remote'],
    });

    assert.equal(device.hasCapability(MODES.fan), false);
    assert.equal(device.hasCapability('ramses_bypass_mode'), false);
    assert.ok(device.listeners.has(MODES.vasco));
    assert.equal(device.unit.scheme, SCHEMES.vasco);
    assert.deepEqual(device.errors, []);
  });

  it('shows holiday, and offers no choice for the bypass', async () => {
    const { device, hear } = await start(VascoDevice);

    await hear(` I --- ${REMOTE} ${UNIT} --:------ 22F1 003 000608`);
    await hear(` I --- ${UNIT} --:------ ${UNIT} 22F7 003 00C8C8`);
    assert.equal(device.values.get(MODES.vasco), 'holiday');
    assert.equal(device.hasCapability('ramses_bypass_mode'), false);
  });

  it('writes none of the settings when one is refused, and keeps the old remote', async () => {
    const { device, sent, hear } = await start(VascoDevice);

    await hear(LOWEST);
    await hear(HIGHEST);
    await assert.rejects(device.onSettings({
      newSettings: { remote_id: '37:000001', param_10: 70, param_11: 65 },
      changedKeys: ['remote_id', 'param_10', 'param_11'],
    }));
    assert.deepEqual(writes(sent), []);
    assert.equal(device.unit.remote, REMOTE);
  });

  it('writes in the name of a remote filled in along with them, and asks for them again', async () => {
    const { device, sent, hear } = await start(VascoDevice);

    await hear(LOWEST);
    await hear(HIGHEST);
    await device.onSettings({
      newSettings: { remote_id: '37:000001', param_10: 70, param_11: 80 },
      changedKeys: ['remote_id', 'param_10', 'param_11'],
    });
    assert.deepEqual(writes(sent).map(({ src, payload }) => [src, payload.slice(4, 6)]), [
      ['37:000001', '11'], ['37:000001', '10'],
    ]);

    const before = sent.length;

    await device.timers.advance(3000);
    assert.deepEqual(sent.slice(before).map(({ verb, payload }) => [verb, payload.slice(4, 6)]), [
      ['RQ', '10'], ['RQ', '11'],
    ]);
  });

  it('asks for the settings again when sending them failed', async () => {
    const { device, sent, app, hear } = await start(VascoDevice);

    await hear(LOWEST);
    await hear(HIGHEST);
    app.offline = true;
    await assert.rejects(device.writeParams({ 10: 30 }));
    app.offline = false;
    await device.timers.advance(1500);
    assert.deepEqual(sent.map(({ verb, payload }) => [verb, payload.slice(4, 6)]), [['RQ', '10']]);
  });
});

describe('Ventilation unit device', () => {
  it('leaves the list empty on a mode only a Vasco has, and still names it', async () => {
    const { device, hear } = await start(FanDevice, { settings: { scheme: 'vasco' } });

    await hear(` I --- ${REMOTE} ${UNIT} --:------ 22F1 003 000306`);
    assert.equal(device.values.get(MODES.fan), 'medium');

    await hear(` I --- ${REMOTE} ${UNIT} --:------ 22F1 003 000708`);
    assert.equal(device.values.get(MODES.fan), null);
    assert.equal(device.values.get('measure_ramses_fan_mode_label'), 'Party');
    assert.equal(device.source.mode, 'party');
  });

  it('starts as Vasco or ClimaRad when a remote revealed it, and as Vasco when the unit did', async () => {
    assert.equal((await start(FanDevice, { store: { scheme: 'vasco' } })).device.unit.scheme, VASCO_OR_CLIMARAD);
    assert.equal(
      (await start(FanDevice, { store: { scheme: 'vasco', brand: 'vasco' } })).device.unit.scheme,
      SCHEMES.vasco,
    );
  });

  it('refuses parameters that come along with another brand, and keeps the brand', async () => {
    const { device, sent } = await start(FanDevice);

    await assert.rejects(device.onSettings({
      newSettings: { scheme: 'vasco', param_31: 60 }, changedKeys: ['scheme', 'param_31'],
    }), /param_other_brand/);
    assert.equal(device.unit.scheme, SCHEMES.orcon);
    assert.deepEqual(writes(sent), []);

    await device.onSettings({ newSettings: { scheme: 'vasco' }, changedKeys: ['scheme'] });
    assert.equal(device.unit.scheme, SCHEMES.vasco);
  });

  it('refuses a remote that is no address', async () => {
    const { device } = await start(FanDevice);

    await assert.rejects(
      device.onSettings({ newSettings: { remote_id: 'nope' }, changedKeys: ['remote_id'] }),
      /invalid_remote/,
    );
    assert.equal(device.unit.remote, REMOTE);
  });
});

describe('A unit in Homey twice', () => {
  const general = { address: UNIT, scheme: SCHEMES.vasco, branded: false };
  const own = { address: UNIT, scheme: SCHEMES.vasco, branded: true };

  it('counts once, as the device of its brand', () => {
    assert.deepEqual(distinctUnits([general, own]), [own]);
    assert.deepEqual(distinctUnits([own, general]), [own]);
  });
});

/** @param {string} path */
const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

describe('What Homey shows', () => {
  const ids = (/** @type {Array<{ id: string }>} */ values) => values.map(({ id }) => id).sort();

  it('offers on each driver the modes the code knows', () => {
    const vasco = SCHEMES.vasco.modes().sort();

    assert.deepEqual(ids(json('.homeycompose/capabilities/ramses_fan_mode.json').values), fanModes().sort());
    assert.deepEqual(ids(json('.homeycompose/capabilities/ramses_vasco_fan_mode.json').values), vasco);
    assert.deepEqual([...new Set([...fanModes(), ...vasco])].sort(), Object.values(FanMode).sort());

    for (const [driver, modes] of /** @type {const} */ ([['fan', fanModes().sort()], ['vasco', vasco]])) {
      const cards = Object.values(json(`drivers/${driver}/driver.flow.compose.json`)).flat();
      const choices = cards
        .filter((/** @type {any} */ card) => card.id.includes('fan_mode'))
        .map((/** @type {any} */ card) => card.args.find((/** @type {any} */ arg) => arg.name === 'mode'));

      assert.equal(choices.length, 3);

      for (const { values } of choices) {
        assert.deepEqual(ids(values), modes);
      }
    }
  });

  it('has a setting for every parameter, and no other', () => {
    for (const [driver, params] of /** @type {const} */ ([['fan', FAN_PARAMS], ['vasco', VASCO_PARAMS]])) {
      const settings = json(`drivers/${driver}/driver.settings.compose.json`)
        .flatMap((/** @type {any} */ entry) => entry.children ?? [entry])
        .filter((/** @type {any} */ { id }) => /^param_[0-9A-F]{2}$/.test(id));

      assert.deepEqual(ids(settings), params.map(({ id }) => `param_${id}`).sort());

      for (const setting of settings) {
        const param = params.find(({ id }) => `param_${id}` === setting.id);

        assert.deepEqual(setting.label, param?.name, setting.id);
      }
    }
  });
});
