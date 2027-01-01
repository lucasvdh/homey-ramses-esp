import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ValidationError } from '../lib/errors.js';
import { BindingSession, BindingTimeoutError } from '../lib/domain/BindingSession.js';
import { DEFAULT_CURVE, ventilationDemand, VirtualSensor } from '../lib/domain/VirtualSensor.js';
import {
  Addressing,
  confirmPacket,
  decodeAddress,
  DEFAULT_BINDING,
  encodeAddress,
  freeAddress,
  offerPacket,
  parseBinding,
  Phase,
  PLAIN_SENSOR_OFFER,
  REMOTE_OFFER,
  SENSOR_OFFER,
  SENSOR_OFFERS,
  VASCO_BINDING,
  VASCO_OFFER,
} from '../lib/ramses/binding.js';
import { bindingTarget, bindingText } from '../lib/homey/bindingTarget.js';
import { decode } from '../lib/ramses/decoders.js';
import { DEFAULT_SCHEME, SCHEMES } from '../lib/ramses/FanScheme.js';
import { Packet } from '../lib/ramses/Packet.js';
import { FakeTimers, flush } from './fakes.js';

/**
 * @param {string} frame
 * @returns {Packet}
 */
function packet(frame) {
  const parsed = Packet.parse(frame);

  assert.ok(parsed, frame);

  return parsed;
}

/** Binding packets of HVAC devices, from the packet logs of ramses_rf. */
const LOGGED = readFileSync(new URL('./fixtures/ramses_rf/code_1fc9.log', import.meta.url), 'utf8')
  .split(/\r?\n/)
  .filter((row) => !row.startsWith('#') && / (29|32|37):\d{6} /.test(row) && row.includes('1FC9'))
  .map((row) => row.slice(0, row.includes('#') ? row.indexOf('#') : undefined).trim().split(/\s+/).slice(2).join(' '));

describe('binding packets', () => {
  it('encodes addresses as three bytes', () => {
    assert.equal(encodeAddress('29:091138'), '756402');
    assert.equal(encodeAddress('32:022222'), '8056CE');
    assert.equal(decodeAddress('756402'), '29:091138');
    assert.equal(decodeAddress('96568A'), '37:153226');
    assert.throws(() => encodeAddress('remote'), ValidationError);
  });

  it('reads the three phases of a real binding', () => {
    const offer = parseBinding(packet(' I --- 29:091138 --:------ 29:091138 1FC9 024 0022F17564020022F37564026610E0756402001FC9756402'));
    const accept = parseBinding(packet(' W --- 32:022222 29:091138 --:------ 1FC9 012 0031D98056CE0031DA8056CE'));
    const confirm = parseBinding(packet(' I --- 29:091138 32:022222 --:------ 1FC9 001 00'));

    assert.equal(offer?.phase, Phase.OFFER);
    assert.deepEqual(offer?.bindings.map((binding) => binding.code), ['22F1', '22F3', '10E0', '1FC9']);
    assert.equal(offer?.bindings[0].address, '29:091138');
    assert.equal(accept?.phase, Phase.ACCEPT);
    assert.equal(accept?.from, '32:022222');
    assert.equal(accept?.to, '29:091138');
    assert.equal(confirm?.phase, Phase.CONFIRM);
    assert.equal(parseBinding(packet(' I --- 29:091138 32:022222 --:------ 22F1 003 000304')), null);
  });

  it('reads every logged HVAC binding packet', () => {
    assert.ok(LOGGED.length > 10);

    for (const frame of LOGGED) {
      const message = parseBinding(packet(frame));

      assert.ok(message, frame);
      assert.ok(message.bindings.every((binding) => /^\d{2}:\d{6}$/.test(binding.address)), frame);
    }
  });

  it('builds offers as Orcon remotes and CO₂ sensors send them', () => {
    const remote = offerPacket('37:155617', [['00', '22F1'], ['00', '22F3'], ['67', '10E0'], ['00', '1FC9']]);

    assert.equal(
      remote.toFrame(),
      ' I --- 37:155617 --:------ 37:155617 1FC9 024 0022F1965FE10022F3965FE16710E0965FE1001FC9965FE1',
    );
    assert.equal(offerPacket('29:091138', REMOTE_OFFER).payload.length, 48);
    assert.equal(offerPacket('37:154011', PLAIN_SENSOR_OFFER).payload, '0031E096599B00129896599B002E1096599B0110E096599B001FC996599B');
    assert.equal(
      offerPacket('37:155617', SENSOR_OFFER).payload,
      '0022F1965FE10022F3965FE16710E0965FE1001FC9965FE1',
    );
    assert.equal(confirmPacket('29:091138', '32:022222').toFrame(), ' I --- 29:091138 32:022222 --:------ 1FC9 001 00');
  });

  it('builds the offers of real Vasco remotes, in both ways of addressing', () => {
    assert.equal(
      offerPacket('29:091138', VASCO_OFFER).toFrame(),
      ' I --- 29:091138 --:------ 29:091138 1FC9 024 0022F17564020022F37564026610E0756402001FC9756402',
    );
    assert.equal(
      offerPacket('29:083043', VASCO_OFFER, Addressing.BROADCAST).toFrame(),
      ' I --- 29:083043 63:262142 --:------ 1FC9 024 0022F17544630022F37544636610E0754463001FC9754463',
    );
  });

  it('leaves the offers to an Orcon and to brands without a profile as they were', () => {
    const { vasco, ...others } = SCHEMES;
    const frames = (/** @type {import('../lib/ramses/binding.js').BindingProfile} */ profile) => ({
      remote: profile.remoteOffers.map((offer) => offerPacket('29:091138', offer, profile.addressing[0]).toFrame()),
      sensor: profile.sensorOffers.map((offer) => offerPacket('37:154011', offer, profile.addressing[0]).toFrame()),
    });

    for (const scheme of Object.values(others)) {
      assert.deepEqual(frames(scheme.binding), {
        remote: [' I --- 29:091138 --:------ 29:091138 1FC9 024 0022F17564020022F37564026710E0756402001FC9756402'],
        sensor: [
          ' I --- 37:154011 --:------ 37:154011 1FC9 024 0022F196599B0022F396599B6710E096599B001FC996599B',
          ' I --- 37:154011 --:------ 37:154011 1FC9 030 0031E096599B00129896599B002E1096599B0110E096599B001FC996599B',
        ],
      }, scheme.id);
      assert.deepEqual(scheme.binding.addressing, [Addressing.SELF]);
      assert.equal(scheme.binding.timeoutMs, BindingSession.TIMEOUT_MS);
      assert.equal(scheme.binding.shortDemand, false);
    }

    assert.equal(vasco.binding, VASCO_BINDING);
  });

  it('names the maker in an offer as its scheme does, for brands with a profile of their own', () => {
    for (const { binding, oem, id } of Object.values(SCHEMES).filter((scheme) => scheme.binding !== DEFAULT_BINDING)) {
      for (const offer of [...binding.remoteOffers, ...binding.sensorOffers]) {
        assert.equal(offer.find(([, code]) => code === '10E0')?.[0], oem, id);
      }
    }
  });

  it('picks a free address of a device type', () => {
    const taken = new Set(['29:100000']);
    const values = [0, 0.5];
    const address = freeAddress('29', taken, () => values.shift() ?? 0.5);

    assert.match(address, /^29:\d{6}$/);
    assert.notEqual(address, '29:100000');
    assert.throws(() => freeAddress('29', new Set(['29:100000']), () => 0), ValidationError);
  });
});

describe('BindingSession', () => {
  const HOMEY = '29:091138';
  const UNIT = '32:022222';
  const ACCEPT = packet(` W --- ${UNIT} ${HOMEY} --:------ 1FC9 012 0031D98056CE0031DA8056CE`);

  /**
   * @param {string | null} [unit]
   * @returns {{ session: BindingSession, sent: Packet[], timers: FakeTimers }}
   */
  function session(unit = null) {
    /** @type {Packet[]} */
    const sent = [];
    const timers = new FakeTimers();

    return {
      session: new BindingSession({
        supplicant: HOMEY,
        offers: [REMOTE_OFFER],
        unit,
        timers,
        send: async (frame) => {
          sent.push(frame);
        },
      }),
      sent,
      timers,
    };
  }

  it('repeats the offer until a unit accepts, then confirms', async () => {
    const { session: binding, sent, timers } = session();
    const result = binding.start();

    timers.tick(BindingSession.OFFER_INTERVAL_MS * 2);
    assert.equal(sent.filter((frame) => frame.code === '1FC9').length, 3);

    assert.equal(binding.handle(ACCEPT), true);
    assert.equal(await result, UNIT);
    await flush();

    assert.equal(sent.at(-1)?.toFrame(), ` I --- ${HOMEY} ${UNIT} --:------ 1FC9 001 00`);
    assert.equal(timers.pendingCount, 0);
    assert.equal(binding.handle(ACCEPT), false);
    assert.equal(binding.supplicant, HOMEY);
  });

  it('sends several offers in turn, so the unit can accept the one it knows', async () => {
    /** @type {Packet[]} */
    const sent = [];
    const timers = new FakeTimers();
    const binding = new BindingSession({
      supplicant: '37:155617',
      offers: SENSOR_OFFERS,
      timers,
      send: async (frame) => {
        sent.push(frame);
      },
    });

    binding.start().catch(() => {});
    timers.tick(BindingSession.OFFER_INTERVAL_MS * 2);

    assert.deepEqual(
      sent.map((frame) => frame.payload),
      [
        offerPacket('37:155617', SENSOR_OFFER).payload,
        offerPacket('37:155617', PLAIN_SENSOR_OFFER).payload,
        offerPacket('37:155617', SENSOR_OFFER).payload,
      ],
    );
    binding.cancel();
  });

  it('ignores accepts from other units and for other devices', () => {
    const { session: binding } = session(UNIT);

    binding.start().catch(() => {});

    assert.equal(binding.handle(packet(` W --- 32:999999 ${HOMEY} --:------ 1FC9 006 0031D9BFFFFF`)), false);
    assert.equal(binding.handle(packet(` W --- ${UNIT} 29:000001 --:------ 1FC9 006 0031D98056CE`)), false);
    assert.equal(binding.handle(packet(` I --- ${UNIT} --:------ ${UNIT} 31D9 003 000004`)), false);
    assert.equal(binding.handle(ACCEPT), true);
  });

  it('binds to a Vasco as its remote does, and only to the unit asked for', async () => {
    /** @type {Packet[]} */
    const sent = [];
    const timers = new FakeTimers();
    const { remoteOffers: offers, addressing, timeoutMs } = VASCO_BINDING;
    const binding = new BindingSession({
      supplicant: '29:083043',
      unit: '32:024669',
      offers,
      addressing,
      timeoutMs,
      timers,
      send: async (frame) => {
        sent.push(frame);
      },
    });
    const result = binding.start();

    // A Vasco takes 90 seconds to start, so it must not have given up by then.
    timers.tick(BindingSession.TIMEOUT_MS * 2);
    assert.deepEqual(sent.slice(0, 3).map((frame) => frame.addresses[1]), ['--:------', '63:262142', '--:------']);
    sent.length = 0;

    assert.equal(binding.handle(packet(' W --- 32:000001 29:083043 --:------ 1FC9 012 0031D98000010031DA800001')), false);

    const accept = packet(' W --- 32:024669 29:083043 --:------ 1FC9 012 0031D980605D0031DA80605D');

    assert.equal(binding.handle(accept), true);
    assert.equal(binding.handle(accept), false);
    assert.equal(await result, '32:024669');
    timers.tick(timeoutMs);
    assert.deepEqual(sent.map((frame) => frame.toFrame()), [' I --- 29:083043 32:024669 --:------ 1FC9 001 00']);
  });

  it('ignores a mangled accept', () => {
    const { session: binding } = session();

    binding.start().catch(() => {});

    assert.equal(binding.handle(packet(` W --- ${UNIT} ${HOMEY} --:------ 1FC9 001 00`)), false);
    assert.equal(binding.handle(packet(` W --- ${UNIT} ${HOMEY} --:------ 1FC9 008 0031D98056CE0031`)), false);
    assert.equal(binding.handle(ACCEPT), true);
  });

  it('is not bound when the confirmation could not be sent', async () => {
    const binding = new BindingSession({
      supplicant: HOMEY,
      offers: [REMOTE_OFFER],
      timers: new FakeTimers(),
      send: async (frame) => {
        if (frame.payload === '00') {
          throw new Error('no gateway');
        }
      },
    });
    const result = binding.start();

    binding.handle(ACCEPT);
    await assert.rejects(result, /no gateway/);
  });

  it('gives up when no unit is in binding mode', async () => {
    const { session: binding, timers } = session();
    const result = binding.start();

    timers.tick(BindingSession.TIMEOUT_MS);

    await assert.rejects(result, BindingTimeoutError);
    assert.equal(timers.pendingCount, 0);
  });

  it('stops when sending fails, and can be cancelled', async () => {
    const binding = new BindingSession({
      supplicant: HOMEY,
      offers: [REMOTE_OFFER],
      timers: new FakeTimers(),
      send: async () => {
        throw new Error('no gateway');
      },
    });

    await assert.rejects(binding.start(), /no gateway/);

    const { session: cancelled, timers } = session();

    cancelled.start().catch(() => {});
    cancelled.cancel();
    assert.equal(timers.pendingCount, 0);
  });
});

describe('bindingTarget', () => {
  const { orcon, vasco, climarad } = SCHEMES;
  const ORCON = { address: '29:233244', scheme: orcon };
  const VASCO = { address: '32:022222', scheme: vasco };

  /**
   * @param {import('../lib/homey/bindingTarget.js').KnownUnit[]} units
   * @param {{ brand?: unknown, address?: unknown }} [settings]
   */
  const target = (units, { brand = 'auto', address = '' } = {}) => bindingTarget({ brand, address, units });

  it('takes the brand of the unit in Homey', () => {
    assert.deepEqual(target([VASCO]), { scheme: vasco, unit: VASCO.address });
    assert.deepEqual(target([VASCO], { brand: null, address: null }), { scheme: vasco, unit: VASCO.address });
    assert.deepEqual(target([ORCON, VASCO], { address: ` ${VASCO.address} ` }), { scheme: vasco, unit: VASCO.address });
    assert.deepEqual(target([ORCON, VASCO], { address: ORCON.address }), { scheme: orcon, unit: ORCON.address });
  });

  it('lets any unit accept where it did before', () => {
    assert.deepEqual(target([]), { scheme: DEFAULT_SCHEME, unit: null });
    assert.deepEqual(target([ORCON]), { scheme: orcon, unit: null });
    assert.deepEqual(target([ORCON, { address: '32:000001', scheme: climarad }]), { scheme: orcon, unit: null });
    assert.deepEqual(target([VASCO], { brand: 'orcon' }), { scheme: orcon, unit: null });
  });

  it('counts a unit that is in Homey twice once, as the brand it is known to be', () => {
    const unsure = { address: VASCO.address, scheme: DEFAULT_SCHEME };

    for (const units of [[unsure, VASCO], [VASCO, unsure]]) {
      assert.deepEqual(target(units), { scheme: vasco, unit: VASCO.address });
    }
  });

  it('has the user choose when it is not clear which unit is meant', () => {
    assert.equal(target([ORCON, VASCO]), null);
    assert.equal(target([VASCO, { address: '32:024669', scheme: vasco }]), null);
    assert.equal(target([ORCON], { brand: 'vasco' }), null);
    assert.deepEqual(target([ORCON, VASCO], { brand: 'vasco' }), { scheme: vasco, unit: VASCO.address });
    assert.deepEqual(target([], { brand: 'vasco', address: '32:022222' }), { scheme: vasco, unit: '32:022222' });
  });

  it('explains the binding for the brand, in every language', () => {
    for (const language of ['en', 'nl']) {
      const { device } = JSON.parse(readFileSync(new URL(`../locales/${language}.json`, import.meta.url), 'utf8'));

      for (const { binding } of Object.values(SCHEMES)) {
        for (const text of /** @type {const} */ (['binding_started', 'binding_timeout'])) {
          assert.ok(device[bindingText(text, binding).replace('device.', '')]);
        }
      }
    }
  });
});

describe('VirtualSensor', () => {
  const SELF = '37:154011';
  const UNIT = '29:233244';

  /** @returns {{ sensor: VirtualSensor, sent: Packet[] }} */
  function sensor() {
    /** @type {Packet[]} */
    const sent = [];

    return {
      sensor: new VirtualSensor({
        address: SELF,
        curve: null,
        send: async (frame) => {
          sent.push(frame);
        },
      }),
      sent,
    };
  }

  it('reports like an Orcon CO2 sensor, decodable by this app', async () => {
    const { sensor: virtual, sent } = sensor();

    virtual.bindTo(UNIT);
    await virtual.reportCo2(452);
    await virtual.reportHumidity(58);
    await virtual.reportDemand(15);

    assert.deepEqual(sent.map((frame) => frame.toFrame()), [
      ` I --- ${SELF} --:------ ${SELF} 1298 003 0001C4`,
      ` I --- ${SELF} --:------ ${SELF} 12A0 002 003A`,
      ` I --- ${SELF} ${UNIT} --:------ 31E0 008 00001E0001001E00`,
    ]);
    assert.deepEqual(sent.map((frame) => decode(frame).readings), [{ co2: 452 }, { humidity: 58 }, { demand: 15 }]);
    assert.equal(virtual.unit, UNIT);
    assert.equal(virtual.address, SELF);
  });

  it('asks a Vasco in one group, and never repeats a demand to another unit', async () => {
    const { sensor: virtual, sent } = sensor();

    virtual.bindTo('32:022222', VASCO_BINDING);
    await virtual.reportDemand(0);
    await virtual.reportDemand(50);
    assert.deepEqual(sent.map((frame) => frame.toFrame()), [
      ` I --- ${SELF} 32:022222 --:------ 31E0 004 00000000`,
      ` I --- ${SELF} 32:022222 --:------ 31E0 004 00006400`,
    ]);
    assert.deepEqual(decode(/** @type {Packet} */ (sent.at(-1))).readings, { demand: 50 });

    sent.length = 0;
    virtual.bindTo(UNIT);
    await virtual.repeat();
    assert.deepEqual(sent, []);
  });

  it('derives the demand from CO₂ and humidity once bound, as a 15RF does', async () => {
    /** @type {Packet[]} */
    const sent = [];
    const virtual = new VirtualSensor({
      address: SELF,
      send: async (frame) => {
        sent.push(frame);
      },
    });

    assert.equal(await virtual.reportCo2(700), null, 'not bound yet');

    virtual.bindTo(UNIT);
    assert.equal(await virtual.reportCo2(700), 50);
    assert.equal(await virtual.reportHumidity(75), 75);
    assert.equal(sent.at(-1)?.toFrame(), ` I --- ${SELF} ${UNIT} --:------ 31E0 008 0000960001009600`);

    virtual.useCurve(null);
    assert.equal(await virtual.reportCo2(1200), null);
  });

  describe('with readings that stop', () => {
    const HOUR = VirtualSensor.STALE_MS;

    /** @param {{ curve?: null, demand?: number }} [options] */
    function timed(options = {}) {
      /** @type {Packet[]} */
      const sent = [];
      const state = { now: 0, fail: false };
      const virtual = new VirtualSensor({
        address: SELF,
        unit: UNIT,
        clock: () => state.now,
        send: async (frame) => {
          if (state.fail) {
            throw new Error('no gateway');
          }

          sent.push(frame);
        },
        ...options,
      });

      return { virtual, sent, state };
    }

    const codes = (/** @type {Packet[]} */ sent) => sent.splice(0).map(({ code, payload }) => `${code} ${payload}`);

    it('asks nothing more after an hour, and says so once', async () => {
      const { virtual, sent, state } = timed();

      await virtual.reportHumidity(90);
      sent.length = 0;
      state.now = HOUR - 1;
      assert.equal(await virtual.repeat(), null);
      assert.deepEqual(codes(sent), ['12A0 005A', '31E0 0000C8000100C800']);

      state.now = HOUR;
      assert.equal(await virtual.repeat(), 0);
      assert.deepEqual(codes(sent), ['31E0 0000000001000000']);
      assert.equal(await virtual.repeat(), null);
      assert.deepEqual(codes(sent), ['31E0 0000000001000000']);

      assert.equal(await virtual.reportHumidity(70), 50);
    });

    it('falls back to the sensor that still reports', async () => {
      const { virtual, state } = timed();

      await virtual.reportHumidity(90);
      state.now = HOUR / 2;
      assert.equal(await virtual.reportCo2(700), 100);
      state.now = HOUR;
      assert.equal(await virtual.repeat(), 50);
      state.now = HOUR + 1;
      assert.equal(await virtual.reportCo2(760), 60);
    });

    it('also drops a demand set by a flow, and one from before a restart', async () => {
      const byFlow = timed({ curve: null });

      await byFlow.virtual.reportDemand(80);
      byFlow.state.now = HOUR - 1;
      assert.equal(await byFlow.virtual.repeat(), null);
      byFlow.state.now = HOUR;
      assert.equal(await byFlow.virtual.repeat(), 0);

      const restarted = timed({ demand: 100 });

      assert.equal(await restarted.virtual.repeat(), null);
      assert.deepEqual(codes(restarted.sent), []);
      restarted.state.now = HOUR;
      assert.equal(await restarted.virtual.repeat(), 0);
    });

    it('keeps trying while there is no gateway', async () => {
      const { virtual, state } = timed();

      await virtual.reportHumidity(90);
      state.now = HOUR;
      state.fail = true;
      await assert.rejects(virtual.repeat(), /no gateway/);
      state.fail = false;
      assert.equal(await virtual.repeat(), 0);
    });
  });

  it('repeats its last reports, and refuses nonsense', async () => {
    const { sensor: virtual, sent } = sensor();

    await virtual.reportCo2(600);
    await virtual.reportCo2(650);
    await virtual.repeat();

    assert.equal(sent.at(-1)?.payload, '00028A');
    assert.equal(sent.length, 3);
    await assert.rejects(virtual.reportCo2(-5), ValidationError);
    await assert.rejects(virtual.reportHumidity(140), ValidationError);
    await assert.rejects(virtual.reportDemand(50), /Bind the sensor/);
  });
});

describe('ventilationDemand', () => {
  it('asks the highest of what CO₂ and humidity ask', () => {
    assert.equal(ventilationDemand({ co2: 450 }), 8);
    assert.equal(ventilationDemand({ co2: 700 }), 50);
    assert.equal(ventilationDemand({ co2: 1500 }), 100);
    assert.equal(ventilationDemand({ co2: 300 }), 0);
    assert.equal(ventilationDemand({ humidity: 70 }), 50);
    assert.equal(ventilationDemand({ co2: 700, humidity: 78 }), 90);
    assert.equal(ventilationDemand({}), null);
  });

  it('follows a custom curve, also a step', () => {
    const step = { ...DEFAULT_CURVE, humidityLow: 70, humidityHigh: 70 };

    assert.equal(ventilationDemand({ humidity: 69 }, step), 0);
    assert.equal(ventilationDemand({ humidity: 70 }, step), 100);
  });
});
