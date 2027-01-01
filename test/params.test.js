import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ValidationError } from '../lib/errors.js';
import { FanUnit } from '../lib/domain/FanUnit.js';
import { ParamChanged } from '../lib/domain/events.js';
import { FanCards, FanFlowCards } from '../lib/homey/flows/FanFlowCards.js';
import { FanCommands } from '../lib/ramses/commands.js';
import { decode } from '../lib/ramses/decoders.js';
import {
  checkPair, decodeParam, encodeParam, FAN_PARAMS, paramById, VASCO_PARAMS, writeOrder,
} from '../lib/ramses/FanParams.js';
import { GatewayRegistry } from '../lib/homey/GatewayRegistry.js';
import { RingBuffer } from '../lib/homey/PacketPresenter.js';
import { ParamInventory } from '../lib/homey/ParamInventory.js';
import { RamsesApi } from '../lib/homey/RamsesApi.js';
import { SCHEMES } from '../lib/ramses/FanScheme.js';
import { Packet } from '../lib/ramses/Packet.js';
import { FakeFlow, recordingLogger } from './fakes.js';

const UNIT = '32:155617';
const REMOTE = '37:171871';
const GATEWAY = '18:203612';

/** Replies (RP and I) with a parameter, from the packet logs of ramses_rf. */
const LOGGED = readFileSync(new URL('./fixtures/ramses_rf/code_2411_wip.log', import.meta.url), 'utf8')
  .split(/\r?\n/)
  .map((row) => row.match(/(RP|\s I) --- \S+ \S+ \S+ 2411 023 ([0-9A-F]{46})/)?.[2])
  .filter((payload) => payload !== undefined);

/**
 * @param {string} frame
 * @returns {Packet}
 */
function packet(frame) {
  const parsed = Packet.parse(frame);

  assert.ok(parsed, frame);

  return parsed;
}

describe('FanParams', () => {
  it('reads a parameter as ramses_rf does', () => {
    assert.deepEqual(decodeParam('0000312E10000000B400000000000007080000001EA62C'), {
      id: '31',
      type: '10',
      value: 180,
      min: 0,
      max: 1800,
      step: 30,
      trailer: 'A62C',
    });
    assert.equal(decodeParam('00003D370F00000016000000000000005000000001A632')?.value, 11);
  });

  it('writes exactly the frames a real controller writes', () => {
    const filter = decodeParam('0000312E10000000B400000000000007080000001EA62C');
    const away = decodeParam('00003D370F00000016000000000000005000000001A632');

    assert.equal(encodeParam('31', 150, filter), '00003100100000009600000000000007080000001E002C');
    assert.equal(encodeParam('3D', 12, away), '00003D000F000000180000000000000050000000010032');
  });

  it('reads every logged reply sensibly, and writes it back unchanged', () => {
    assert.ok(LOGGED.length > 20, `only ${LOGGED.length} replies in the log`);

    for (const payload of LOGGED) {
      const param = decodeParam(payload);

      if (!param) {
        continue;
      }

      assert.match(param.id, /^[0-9A-F]{2}$/);
      assert.ok(param.min <= param.max, `${payload}: min ${param.min} > max ${param.max}`);

      if (param.value >= param.min && param.value <= param.max && paramById(param.id)) {
        const written = encodeParam(param.id, param.value, param);

        assert.equal(written.slice(10, 42), payload.slice(10, 42), `${payload} written back as ${written}`);
      }
    }
  });

  it('falls back to the table before the unit reported a range', () => {
    assert.equal(encodeParam('3F', 45), '00003F000F0000005A0000000000000096000000010032');
    assert.equal(encodeParam('75', 21.5).slice(10, 18), '00000866');
  });

  it('refuses unknown parameters and values out of range', () => {
    assert.throws(() => encodeParam('99', 1), ValidationError);
    assert.throws(() => encodeParam('3F', 80), ValidationError);
    assert.throws(() => encodeParam('3F', Number.NaN), ValidationError);
    assert.equal(decodeParam('000031'), null);
    assert.equal(decodeParam('000031000FFFFFFFFF000000000000005000000001A632'), null);
  });

  it('uses the range of the table when the unit reports an open range, as an HRC400 does', () => {
    const open = decodeParam('0000F5000000000000000000000000FFFE00000001A600');

    assert.deepEqual(open && [open.min, open.max, open.step], [-15, -5, 1]);
    assert.doesNotThrow(() => encodeParam('F5', -10, open));
    assert.throws(() => encodeParam('F5', 10, open), /between -15 and -5/);
    assert.equal(decodeParam('0000AA000000000000000000000000FFFE00000001A600')?.max, 0xfffe);
  });

  for (const [driver, params] of Object.entries({ fan: FAN_PARAMS, vasco: VASCO_PARAMS })) {
    it(`leaves the ranges to the unit, so the settings form of ${driver} never rejects a save`, () => {
      const file = new URL(`../drivers/${driver}/driver.settings.compose.json`, import.meta.url);
      /** @type {Array<{ id?: string, type?: string, value?: number, min?: number, max?: number, children?: any[] }>} */
      const groups = JSON.parse(readFileSync(file, 'utf8'));
      const settings = groups.flatMap((group) => group.children ?? []);

      for (const setting of settings.filter((candidate) => candidate.type === 'number')) {
        assert.ok(setting.min === undefined || Number(setting.value) >= setting.min, `${setting.id} default below min`);
        assert.ok(setting.max === undefined || Number(setting.value) <= setting.max, `${setting.id} default above max`);

        if (String(setting.id).startsWith('param_')) {
          assert.equal(setting.min ?? setting.max, undefined, `${setting.id} has a fixed range`);
        }
      }

      assert.deepEqual(
        settings.filter(({ id }) => /^param_/.test(id)).map(({ id }) => id),
        params.map(({ id }) => `param_${id}`),
      );
    });
  }

  it('knows its parameters by id', () => {
    assert.equal(paramById('3f')?.name.nl, 'Laag: toevoer');
    assert.equal(paramById('99'), null);
    assert.equal(FAN_PARAMS.length, 25);
  });

  it('is decoded from a 2411 packet', () => {
    const reply = packet(`RP --- ${UNIT} ${REMOTE} --:------ 2411 023 0000312E10000000B400000000000007080000001EA62C`);

    assert.equal(decode(reply).param?.value, 180);
    assert.deepEqual(decode(packet(`RQ --- ${REMOTE} ${UNIT} --:------ 2411 003 000031`)), {});
  });

  it('builds the request and write commands', () => {
    const commands = new FanCommands({ remote: REMOTE, unit: UNIT });

    assert.equal(commands.getParam(GATEWAY, '3f').toFrame(), `RQ --- ${GATEWAY} ${UNIT} --:------ 2411 003 00003F`);
    assert.equal(commands.setParam('3F', 45).verb, 'W');
  });
});

describe('Vasco parameters', () => {
  /** Replies of a T500 to the Vasco gateway, with the values the Vasco app shows. */
  const REPLIES = Object.freeze({
    '00000B0E100000015E00000000000003E80000000164': ['0B', 350],
    '00000C0F100000015E00000000000003E80000000164': ['0C', 350],
    '0000530C000000004B00000000000000640000000164': ['53', 75],
    '0000540D000000004B00000000000000640000000164': ['54', 75],
    '00000908000000003C00000000000000640000000164': ['09', 60],
    '00000A09000000003C00000000000000640000000164': ['0A', 60],
    '00000706000000002800000000000000640000000164': ['07', 40],
    '00000807000000002800000000000000640000000164': ['08', 40],
    '0000510A000000001900000000000000640000000164': ['51', 25],
    '0000520B000000001900000000000000640000000164': ['52', 25],
    '0000202B91000000DCFFFFFF38000001F40000000164': ['20', 22],
    '0000212C9100000096FFFFFF38000001F40000000164': ['21', 15],
    '0000222D910000001EFFFFFF38000001F40000000164': ['22', 3],
    '0000232E100000070800000000FFFFFFFF0000000164': ['23', 1800],
    '0000242F910000FFE2FFFFFF38000001F40000000164': ['24', -3],
    '000025309100000064FFFFFF38000001F40000000164': ['25', 10],
    '00002B3810000002D000000000000007080000001E64': ['2B', 720],
    '00000E11000000000C00000000000000640000000164': ['0E', 12],
    '00000F12000000001E00000000000000640000000164': ['0F', 30],
    '00001013000000001900000000000000640000000164': ['10', 25],
    '00001114000000003C00000000000000640000000164': ['11', 60],
    '00001215000000003200000000000000640000000164': ['12', 50],
    '00001316000000006400000000000000640000000164': ['13', 100],
    '00005817000000000C00000000000000640000000164': ['58', 12],
    '00005918000000001E00000000000000640000000164': ['59', 30],
    '00005A19000000003200000000000000640000000164': ['5A', 50],
    '00005B1A000000006400000000000000640000000164': ['5B', 100],
  });

  it('reads every parameter as the Vasco app shows it', () => {
    assert.deepEqual(VASCO_PARAMS.map((param) => param.id), Object.values(REPLIES).map(([id]) => id));

    for (const [payload, [id, value]] of Object.entries(REPLIES)) {
      const param = decodeParam(payload, VASCO_PARAMS);

      assert.deepEqual([param?.id, param?.value], [id, value]);
    }

    assert.equal(decodeParam('00000B0E10000000FF00000000000003E80000000164', VASCO_PARAMS)?.value, 255);
  });

  it('writes exactly the frame the Vasco gateway writes', () => {
    const low = decodeParam('00000706000000002300000000000000640000000164', VASCO_PARAMS);
    const frost = decodeParam('0000242F910000FFE2FFFFFF38000001F40000000164', VASCO_PARAMS);

    assert.equal(low?.value, 35);
    assert.equal(encodeParam('07', 40, low, VASCO_PARAMS), '00000700000000002800000000000000000000000000');
    assert.equal(encodeParam('24', -4, frost, VASCO_PARAMS), `0000240091${'0000FFD8'}${'0'.repeat(26)}`);
    assert.throws(() => encodeParam('07', 101, low, VASCO_PARAMS), /between 0 and 100/);
  });

  it('keeps the cycle time of the bypass within a range of its own, as the unit sets no maximum', () => {
    const cycle = decodeParam('0000232E100000070800000000FFFFFFFF0000000164', VASCO_PARAMS);

    assert.deepEqual(cycle && [cycle.min, cycle.max, cycle.step], [600, 7200, 1]);
    assert.equal(encodeParam('23', 3600, cycle, VASCO_PARAMS), `000023001000000E10${'0'.repeat(26)}`);
    assert.throws(() => encodeParam('23', 0, cycle, VASCO_PARAMS), /between 600 and 7200/);
    assert.throws(() => encodeParam('23', 7201, cycle, VASCO_PARAMS), /between 600 and 7200/);
    assert.equal(decodeParam('0000232E000000070800000000FFFFFFFF0000000164', VASCO_PARAMS), null);
  });

  it('keeps the lowest fan speed of a mode at or below the highest', async () => {
    /** @type {string[]} */
    const sent = [];
    const fan = new FanUnit({
      address: UNIT,
      remote: REMOTE,
      gateway: GATEWAY,
      scheme: SCHEMES.vasco,
      send: async (frame) => {
        sent.push(frame.payload.slice(4, 18));
      },
    });
    const report = (/** @type {string} */ payload) => {
      fan.accept(packet(`RP --- ${UNIT} ${GATEWAY} --:------ 2411 022 ${payload}`));
    };

    report('00001013000000001900000000000000640000000164');
    await assert.rejects(fan.setParams({ 10: 30 }), /highest fan speed" yet/);

    report('00001114000000003C00000000000000640000000164');
    await assert.rejects(fan.setParams({ 10: 61 }), /cannot be above/);
    await assert.rejects(fan.setParams({ 11: 24 }), /cannot be below/);
    await fan.setParams({ 10: 60 });
    await assert.rejects(fan.setParams({ 11: 59 }), /cannot be below/);
    await fan.setParams({ 11: 60 });
    await assert.rejects(fan.setParams({ 10: 70, 11: 65 }), /cannot be below/);
    assert.deepEqual(sent, ['1000000000003C', '1100000000003C']);

    await fan.setParams({ 10: 70, 11: 80 });
    assert.deepEqual(sent.slice(2), ['11000000000050', '10000000000046']);
    // What was just sent counts, before the unit confirms it.
    await fan.setParams({ 10: 80 });
    await assert.rejects(fan.setParams({ 11: 79 }), /cannot be below/);
  });

  it('sends nothing when one of several is refused', async () => {
    /** @type {string[]} */
    const sent = [];
    const fan = new FanUnit({
      address: UNIT,
      remote: REMOTE,
      gateway: GATEWAY,
      scheme: SCHEMES.vasco,
      send: async (frame) => {
        sent.push(frame.payload);
      },
    });

    for (const payload of ['00001013000000001900000000000000640000000164', '00001114000000003C00000000000000640000000164']) {
      fan.accept(packet(`RP --- ${UNIT} ${GATEWAY} --:------ 2411 022 ${payload}`));
    }

    await assert.rejects(fan.setParams({ 10: 30, 11: 101 }), ValidationError);
    await assert.rejects(fan.setParams({ 10: 30, 12: 50 }), ValidationError);
    assert.deepEqual(sent, []);
    assert.equal(fan.param('10')?.value, 25);
  });

  it('writes the limit that widens the range first', () => {
    const order = (/** @type {Record<string, number>} */ values) => writeOrder(
      values,
      (id) => ({ '0B': 350, '0E': 12, '0F': 30 })[id],
      VASCO_PARAMS,
    );

    assert.deepEqual(order({ '0E': 40, '0F': 60 }), ['0F', '0E']);
    assert.deepEqual(order({ '0F': 11, '0E': 10 }), ['0E', '0F']);
    assert.deepEqual(order({ '0B': 300, '0E': 20, 10: 30 }).sort(), ['0B', '0E', '10']);
    assert.deepEqual(writeOrder({ 31: 60, '3F': 20 }, () => 10), ['31', '3F']);
    assert.doesNotThrow(() => checkPair('3F', 20, () => undefined));
  });

  it('ignores a parameter of another type, and writes none the unit did not report', () => {
    assert.equal(decodeParam('0000070F0F0000002800000000000000640000000164', VASCO_PARAMS), null);
    assert.throws(() => encodeParam('07', 40, null, VASCO_PARAMS), /not reported/);
  });

  it('shows no value under an Orcon name when the type tells it is another parameter', () => {
    assert.equal(decodeParam('00003D4A100000015E0000000000000E100000000164'), null);
    assert.equal(decodeParam('00003E4B10000007080000000000000E100000000164'), null);
    assert.equal(decodeParam('0000524A010000000A00000000000000FA00000001A632')?.value, 1);
  });

  it('refuses parameters of another brand, and forgets them when the brand becomes known', async () => {
    /** @type {Packet[]} */
    const sent = [];
    const fan = new FanUnit({
      address: UNIT,
      remote: REMOTE,
      gateway: GATEWAY,
      send: async (frame) => {
        sent.push(frame);
      },
    });
    const reply = packet(`RP --- ${UNIT} ${GATEWAY} --:------ 2411 022 0000540D000000004B00000000000000640000000164`);

    fan.accept(reply);
    assert.equal(fan.param('54')?.value, 75);

    fan.configure({ scheme: SCHEMES.vasco });
    assert.equal(fan.param('54'), null);
    await assert.rejects(fan.setParams({ 54: 50 }), ValidationError);
    await assert.rejects(fan.setParams({ '3F': 50 }), ValidationError);

    fan.accept(reply);
    await fan.setParams({ 54: 50 });
    assert.equal(sent.at(-1)?.payload, '00005400000000003200000000000000000000000000');
  });
});

describe('FanUnit parameters', () => {
  /** @returns {{ fan: FanUnit, sent: Packet[], events: unknown[] }} */
  function unit() {
    /** @type {Packet[]} */
    const sent = [];
    /** @type {unknown[]} */
    const events = [];
    const fan = new FanUnit({
      address: UNIT,
      remote: REMOTE,
      gateway: GATEWAY,
      send: async (frame) => {
        sent.push(frame);
      },
    });

    fan.on('event', (event) => events.push(event));

    return { fan, sent, events };
  }

  it('reads a parameter and writes within the range the unit reported', async () => {
    const { fan, sent, events } = unit();

    assert.equal(await fan.readParam('3D'), true);
    fan.accept(packet(`RP --- ${UNIT} ${GATEWAY} --:------ 2411 023 00003D370F00000016000000000000005000000001A632`));

    assert.equal(fan.paramsSupported, true);
    assert.equal(fan.param('3d')?.value, 11);
    assert.ok(events.some((event) => event instanceof ParamChanged && event.param.id === '3D'));

    await fan.setParams({ '3D': 12 });

    assert.equal(sent.at(-1)?.payload, '00003D000F000000180000000000000050000000010032');
    await assert.rejects(fan.setParams({ '3D': 45 }), ValidationError);
  });

  it('stops asking when the unit never answers parameter requests', async () => {
    const { fan, sent } = unit();

    assert.equal(await fan.readParam('31'), true);
    assert.equal(await fan.readParam('31'), true);
    assert.equal(await fan.readParam('31'), false);
    assert.equal(fan.paramsSupported, false);
    assert.equal(sent.length, 2);
    assert.equal(fan.param('31'), null);
  });

  it('takes any value the unit sends as an answer, but not its own request', async () => {
    const { fan } = unit();

    await fan.readParam('31');
    fan.accept(packet(`RP --- ${UNIT} ${GATEWAY} --:------ 2411 003 000031`));
    assert.equal(fan.paramsSupported, null);

    fan.accept(packet(`RP --- ${UNIT} ${GATEWAY} --:------ 2411 022 0000F00F000000002800000000000000640000000164`));
    assert.equal(fan.paramsSupported, true);
  });

  it('needs a gateway to ask with', async () => {
    const fan = new FanUnit({ address: UNIT, send: async () => {} });

    await assert.rejects(fan.readParam('31'), ValidationError);
  });
});

describe('FanFlowCards parameters', () => {
  it('searches parameters by name in the language of Homey, and sets them', async () => {
    const flow = new FakeFlow();
    /** @type {unknown[]} */
    const calls = [];
    const cards = new FanFlowCards(flow, recordingLogger(), 'nl').register();
    const device = {
      writeParams: async (/** @type {Record<string, number>} */ values) => calls.push(values),
    };
    const search = flow.autocompletes.get(`${FanCards.SET_PARAM}.param`);
    const found = /** @type {Array<{ id: string, name: string }>} */ (await search?.('toevoer'));

    assert.ok(found.some((param) => param.id === '3F' && param.name === 'Laag: toevoer'));
    assert.deepEqual(cards.searchParams('3f').map((param) => param.id), ['3F']);
    const vasco = { unit: { scheme: SCHEMES.vasco } };
    const offered = /** @type {Array<{ id: string }>} */ (await /** @type {any} */ (search)?.('54', { device: vasco }));

    assert.deepEqual(offered.map((param) => /** @type {any} */ (param).name), ['Partystand: afvoer']);
    assert.equal(new FanFlowCards(flow, recordingLogger()).searchParams('comfort')[0].name, 'Comfort temperature');

    await flow.actions.get(FanCards.SET_PARAM)?.({ device, param: { id: '75' }, value: 21 });
    assert.deepEqual(calls, [{ 75: 21 }]);
  });
});

describe('ParamInventory', () => {
  const VASCO_GATEWAY = '30:000001';

  /** What a T500 answers: id, value, and the payload. */
  const T500 = /** @type {Array<[string, number, string]>} */ ([
    ['05', 400, '00000504100000019000000000000003E80000000564'],
    ['07', 35, '00000706000000002300000000000000640000000164'],
    ['08', 35, '00000807000000002300000000000000640000000164'],
    ['09', 45, '00000908000000002D00000000000000640000000164'],
    ['0A', 45, '00000A09000000002D00000000000000640000000164'],
    ['0B', 350, '00000B0E100000015E00000000000003E80000000164'],
    ['0C', 350, '00000C0F100000015E00000000000003E80000000164'],
    ['20', 22, '0000202B91000000DCFFFFFF38000001F40000000164'],
    ['24', -3, '0000242F910000FFE2FFFFFF38000001F40000000164'],
    ['25', 10, '000025309100000064FFFFFF38000001F40000000164'],
    ['2B', 720, '00002B3810000002D000000000000007080000001E64'],
    ['51', 25, '0000510A000000001900000000000000640000000164'],
    ['52', 25, '0000520B000000001900000000000000640000000164'],
    ['53', 75, '0000530C000000004B00000000000000640000000164'],
    ['54', 75, '0000540D000000004B00000000000000640000000164'],
  ]);

  /**
   * @param {string} payload
   * @param {{ verb?: string, to?: string }} [options]
   */
  const reply = (payload, { verb = 'RP', to = GATEWAY } = {}) => packet(
    `${verb.padStart(2)} --- ${UNIT} ${to} --:------ 2411 ${String(payload.length / 2).padStart(3, '0')} ${payload}`,
  );
  const vasco = () => SCHEMES.vasco;

  it('lists all a T500 reports, and admits which one it does not know', () => {
    const inventory = new ParamInventory();

    for (const [, , payload] of [...T500].reverse()) {
      assert.equal(inventory.accept(reply(payload), { time: 1 }), true);
    }

    const params = inventory.list(vasco);

    assert.deepEqual(params.map(({ id, value, payload }) => [id, value, payload]), T500);
    assert.deepEqual(params.filter(({ status }) => status !== 'known').map(({ id }) => id), ['05']);
    assert.deepEqual(params[0], {
      unit: UNIT,
      brand: 'vasco',
      id: '05',
      name: null,
      status: 'unknown',
      type: '10',
      value: 400,
      min: 0,
      max: 1000,
      step: 5,
      units: null,
      payload: T500[0][2],
      askedBy: GATEWAY,
      time: 1,
    });
    assert.equal(params.find(({ id }) => id === '24')?.min, -20);
  });

  it('reads 255 on a Vasco, where other brands mean unavailable, also without a name', () => {
    const inventory = new ParamInventory();

    inventory.accept(reply('0000050410000000FF00000000000003E80000000564'), { time: 1 });

    assert.deepEqual(inventory.list(vasco).map(({ status, value }) => [status, value]), [['unknown', 255]]);
    assert.deepEqual(inventory.list(() => null).map(({ status, value }) => [status, value]), [['unreadable', null]]);
  });

  it('is served by the web API', () => {
    const inventory = new ParamInventory();

    inventory.accept(reply(T500[1][2]), { time: 1 });

    const options = { registry: new GatewayRegistry(), log: new RingBuffer(1), isPaired: () => true };
    const api = new RamsesApi({ ...options, params: () => inventory.list(vasco) });

    assert.deepEqual(api.params().map(({ id, value }) => [id, value]), [['07', 35]]);
    assert.deepEqual(new RamsesApi(options).params(), []);
  });

  it('keeps the last report of each, whoever asked for it', () => {
    const inventory = new ParamInventory();

    inventory.accept(reply(T500[1][2]), { time: 1 });
    inventory.accept(reply('00000706000000002800000000000000640000000164', { to: VASCO_GATEWAY }), { time: 2 });

    const [param, ...others] = inventory.list(vasco);

    assert.deepEqual([param.value, param.askedBy, param.time, others.length], [40, VASCO_GATEWAY, 2, 0]);
  });

  it('ignores requests, writes, echoes, broken frames and other codes', () => {
    const inventory = new ParamInventory();
    const payload = T500[1][2];

    assert.equal(inventory.accept(packet(`RQ --- ${GATEWAY} ${UNIT} --:------ 2411 003 000007`), { time: 1 }), false);
    assert.equal(inventory.accept(reply(payload, { verb: 'W' }), { time: 1 }), false);
    assert.equal(inventory.accept(reply(payload), { echo: true, time: 1 }), false);
    assert.equal(inventory.accept(reply(payload.slice(0, 40)), { time: 1 }), false);
    assert.equal(inventory.accept(packet(`RP --- ${UNIT} ${GATEWAY} --:------ 31D9 003 000003`), { time: 1 }), false);
    assert.deepEqual(inventory.list(vasco), []);
  });

  it('gives no name or value it is not sure of', () => {
    const inventory = new ParamInventory();

    inventory.accept(reply('0000070F0F0000002800000000000000640000000164'), { time: 1 });
    inventory.accept(reply('00009904770000019000000000000003E80000000564'), { time: 1 });
    inventory.accept(reply(T500[14][2]), { time: 1 });

    const states = (/** @type {ReturnType<ParamInventory['list']>} */ params) => {
      return params.map(({ id, status, name, value }) => [id, status, name?.en ?? null, value]);
    };

    assert.deepEqual(states(inventory.list(vasco)), [
      ['07', 'other_type', null, null],
      ['54', 'known', 'Party: exhaust', 75],
      ['99', 'unreadable', null, null],
    ]);
    // 54 is the overrun of a humidity sensor on an Orcon: without the brand it has no name.
    assert.deepEqual(states(inventory.list(() => null))[1], ['54', 'unknown', null, 75]);
  });
});
