/** Checks the code against the recordings of a Vasco T500 (see fixtures/vasco/README.md). */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { FanUnit } from '../lib/domain/FanUnit.js';
import { FanCommands } from '../lib/ramses/commands.js';
import { decode } from '../lib/ramses/decoders.js';
import { VASCO_PARAMS } from '../lib/ramses/FanParams.js';
import { SCHEMES } from '../lib/ramses/FanScheme.js';
import { Packet } from '../lib/ramses/Packet.js';

const FIXTURES = new URL('./fixtures/vasco/', import.meta.url);
const UNIT = '32:123456';
const VASCO_GATEWAY = '30:123456';
const GATEWAY = '18:123456';
const ADDRESSES = new Set([UNIT, VASCO_GATEWAY, GATEWAY, '37:123456', '37:111111', '29:123456', '63:262142']);

/**
 * @typedef {object} Entry
 * @property {number} at milliseconds since the start of the file
 * @property {Packet} packet
 * @property {string} note
 */

/**
 * @param {string} name
 * @returns {Entry[]}
 */
function read(name) {
  return readFileSync(new URL(name, FIXTURES), 'utf8').split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const [, time, frame, note = ''] = line.match(/^(\S{26}) \.\.\. (.*?)(?: {2}# (.*))?$/) ?? [];
      const packet = Packet.parse(frame);

      assert.ok(packet, line);

      return { at: Date.parse(`${time.slice(0, 23)}Z`) - Date.UTC(2000, 0, 1), packet, note };
    });
}

const FILES = readdirSync(FIXTURES).filter((name) => name.endsWith('.log'));
const is = (/** @type {string} */ code, /** @type {string} */ verb) => (/** @type {Entry} */ { packet }) => {
  return packet.code === code && packet.verb === verb;
};

/** @param {string} name */
function play(name) {
  const fan = new FanUnit({
    address: UNIT, gateway: GATEWAY, scheme: SCHEMES.vasco, send: async () => {},
  });

  return read(name).map((entry) => {
    fan.accept(entry.packet);

    return { ...entry, fan: { mode: fan.mode, fireplace: fan.reading('fireplace') } };
  });
}

describe('Recordings of a Vasco T500', () => {
  it('are valid, in order, and hold example addresses only', () => {
    assert.ok(FILES.length > 0);

    for (const name of FILES) {
      let last = 0;

      for (const { at, packet } of read(name)) {
        assert.ok(at >= last, name);
        assert.equal(packet.payload.length % 2, 0);
        last = at;

        for (const address of packet.toString().match(/\d\d:\d{6}/g) ?? []) {
          assert.ok(ADDRESSES.has(address), `${name}: ${address}`);
        }

        if (packet.code === '1FC9' && packet.payload.length > 2) {
          for (const [, hex] of packet.payload.matchAll(/.{6}(.{6})/g)) {
            const value = parseInt(hex, 16);
            const address = `${value >> 18}:${String(value & 0x3FFFF).padStart(6, '0')}`;

            assert.equal(address, packet.src, name);
          }
        }
      }
    }
  });

  it('are all described in the README', () => {
    const readme = readFileSync(new URL('README.md', FIXTURES), 'utf8');

    for (const name of FILES) {
      assert.ok(readme.includes(`\`${name}\``), name);
    }
  });

  it('show a binding as the app does it', () => {
    const log = read('binding.log');
    const [offer, accept, confirm] = log.filter(({ packet }) => packet.code === '1FC9');

    assert.deepEqual([offer, accept, confirm].map(({ packet }) => packet.verb.trim()), ['I', 'W', 'I']);
    assert.ok(accept.at - offer.at < 100);
    assert.equal(offer.packet.payload.slice(24, 26), '66');
    assert.ok(read('binding_rejected.log').every(({ packet }) => packet.code !== '1FC9' || packet.src === '37:111111'));
  });

  it('show the mode and the fireplace mode the app follows', () => {
    const steps = play('modes.log')
      .map(({ fan }) => `${fan.mode}${fan.fireplace ? ' + fireplace' : ''}`)
      .filter((step, index, all) => step !== all[index - 1]);

    // Auto is taken from the command at first; the unit then still reports holiday.
    assert.deepEqual(steps, [
      'party', 'party + fireplace', 'medium + fireplace', 'medium', 'holiday', 'auto', 'holiday', 'medium',
    ]);
    assert.equal(play('mode_low.log').at(-1)?.fan.mode, 'low');
  });

  it('show the same commands the app builds', () => {
    const commands = new FanCommands({ remote: VASCO_GATEWAY, unit: UNIT, scheme: SCHEMES.vasco });
    const sent = read('modes.log').filter(({ packet }) => ['22F1', '22F3'].includes(packet.code));
    const payload = (/** @type {string} */ note) => sent.find((entry) => entry.note === note)?.packet.payload;

    assert.equal(commands.setMode('party').payload, payload('choose party'));
    assert.equal(commands.setMode('holiday').payload, payload('choose holiday'));
    assert.equal(commands.fireplace(50).payload, payload('fireplace mode on, 50 minutes'));
    assert.equal(commands.fireplace(0).payload, payload('fireplace mode off'));
  });

  it('show fan speeds and flows as the explanations say', () => {
    let checked = 0;

    for (const { packet, note } of ['modes.log', 'flows.log'].flatMap(read)) {
      const speeds = note.match(/exhaust fan ([\d.]+)%, supply fan ([\d.]+)%, supply (\d+) m3\/h, exhaust (\d+) m3/);

      if (speeds) {
        const { readings } = decode(packet, { scheme: SCHEMES.vasco });

        assert.deepEqual([
          readings?.fanSpeed,
          readings?.supplyFanSpeed,
          Math.round(Number(readings?.supplyFlow) * 3.6),
          Math.round(Number(readings?.exhaustFlow) * 3.6),
        ], speeds.slice(1).map(Number));
        checked += 1;
      }
    }

    assert.ok(checked > 10);
  });

  it('show every setting the app offers, numbered by the unit', () => {
    const log = read('parameters.log').filter(is('2411', 'RP'));
    const params = new Map(log.map(({ packet, note }) => {
      return [packet.payload.slice(4, 6), { note, param: decode(packet, { scheme: SCHEMES.vasco }).param }];
    }));
    const numbers = log.map(({ packet }) => parseInt(packet.payload.slice(6, 8), 16));

    assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b));

    for (const { id, name } of VASCO_PARAMS) {
      const { note, param } = params.get(id) ?? {};

      assert.equal(note, `parameter ${id}: ${name.en}`);
      assert.ok(param && param.value >= param.min && param.value <= param.max, id);
    }
  });

  it('show a write of a setting as the app does it', () => {
    const [before, write, after] = read('parameter_write.log');
    const known = decode(before.packet, { scheme: SCHEMES.vasco }).param ?? null;
    const commands = new FanCommands({ remote: VASCO_GATEWAY, unit: UNIT, scheme: SCHEMES.vasco });

    assert.equal(known?.value, 35);
    assert.equal(commands.setParam('07', 40, known).toString().trim(), write.packet.toString().trim());
    assert.equal(decode(after.packet, { scheme: SCHEMES.vasco }).param?.value, 40);
  });
});
