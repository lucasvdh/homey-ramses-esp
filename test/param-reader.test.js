import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FanUnit } from '../lib/domain/FanUnit.js';
import { ParamReader } from '../lib/homey/ParamReader.js';
import { SCHEMES } from '../lib/ramses/FanScheme.js';
import { Packet } from '../lib/ramses/Packet.js';
import { FakeTimers } from './fakes.js';

const UNIT = '32:155617';
const GATEWAY = '18:203612';
const IDS = SCHEMES.vasco.params.map((param) => param.id);

/**
 * @param {(id: string, count: number) => boolean} answers whether the unit does, by how often it was asked
 */
function setup(answers) {
  const timers = new FakeTimers();
  /** @type {string[]} */
  const asked = [];
  const unsupported = { count: 0 };
  /** @type {FanUnit} */
  const unit = new FanUnit({
    address: UNIT,
    gateway: GATEWAY,
    scheme: SCHEMES.vasco,
    send: async (packet) => {
      const id = packet.payload.slice(4, 6);

      asked.push(id);

      if (answers(id, asked.filter((other) => other === id).length)) {
        const type = SCHEMES.vasco.param(id)?.type;
        const reply = Packet.parse(
          `RP --- ${UNIT} ${GATEWAY} --:------ 2411 022 0000${id}${type}000000001900000000000000640000000164`,
        );

        assert.ok(reply);
        unit.accept(reply);
      }
    },
  });
  const reader = new ParamReader({
    unit,
    timers,
    run: (task) => {
      task().catch((error) => assert.fail(error));
    },
    onUnsupported: () => {
      unsupported.count += 1;
    },
  });

  return {
    timers, asked, unsupported, unit, reader,
  };
}

const ROUND = ParamReader.PROBE_MS + (IDS.length + 2) * ParamReader.SPACING_MS;

describe('ParamReader', () => {
  it('reads every parameter, one at a time', async () => {
    const { timers, asked, reader } = setup(() => true);

    reader.start();
    await timers.advance(ParamReader.PROBE_MS + ParamReader.SPACING_MS);
    assert.ok(asked.length <= 3);
    await timers.advance(ROUND);
    assert.deepEqual(asked.slice(0, IDS.length), IDS);
  });

  it('asks the first again when its answer got lost', async () => {
    const { timers, asked, unsupported, reader } = setup((id, count) => id !== IDS[0] || count > 1);

    reader.start();
    await timers.advance(2 * ROUND);
    assert.deepEqual(asked.slice(0, 3), [IDS[0], IDS[0], IDS[1]]);
    assert.equal(unsupported.count, 0);
  });

  it('asks once more for what is missing and cannot be written without', async () => {
    const lost = SCHEMES.vasco.params.filter((param) => param.bare).at(-1)?.id;
    const { timers, asked, reader } = setup((id, count) => id !== lost || count > 1);

    reader.start();
    await timers.advance(2 * ROUND);
    assert.equal(asked.filter((id) => id === lost).length, 2);
  });

  it('gives up on a unit that never answers', async () => {
    const { timers, asked, unsupported, reader } = setup(() => false);

    reader.start();
    await timers.advance(3 * ROUND);
    assert.deepEqual(asked, [IDS[0], IDS[0]]);
    assert.equal(unsupported.count, 1);
  });

  it('stops, and a new round replaces the last', async () => {
    const { timers, asked, reader } = setup(() => true);

    reader.start();
    reader.start();
    await timers.advance(ParamReader.PROBE_MS + 200);
    assert.deepEqual(asked, [IDS[0], IDS[0], IDS[1]]);

    reader.confirm(['10', '11']);
    reader.stop();
    await timers.advance(ROUND);
    assert.equal(asked.length, 3);
  });

  it('confirms what was written', async () => {
    const { timers, asked, reader } = setup(() => true);

    reader.confirm(['10', '11']);
    await timers.advance(ParamReader.SPACING_MS);
    assert.deepEqual(asked, ['10']);
    await timers.advance(ParamReader.SPACING_MS);
    assert.deepEqual(asked, ['10', '11']);
  });
});
