'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDice, rollDice } = require('../lib/validation');
const { createMaster, emit, startTestServer } = require('./helpers');

test('parser limita dados, lados e modificador sem eval', () => {
  assert.deepEqual(parseDice('2d6+3'), { count: 2, sides: 6, modifier: 3 });
  assert.deepEqual(rollDice('2d6+3', () => 4), { rolls: [4, 4], modifier: 3, total: 11 });
  for (const expression of ['0d6', '51d6', '2d1', '1d1001', '2d6+10001', '1d6; process.exit()']) {
    assert.throws(() => parseDice(expression));
  }
});

test('múltiplos grupos de dados são somados com modificadores', () => {
  const sequence = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  let index = 0;
  const rng = (min, max) => {
    const value = sequence[index % sequence.length];
    index += 1;
    return Math.min(max - 1, Math.max(min, value));
  };
  const result = rollDice('1d4+1d6+1d10', rng);
  assert.deepEqual(result.rolls, [1, 2, 3]);
  assert.equal(result.total, 6);
  assert.deepEqual(result.groups.map((group) => `${group.count}d${group.sides}`), ['1d4', '1d6', '1d10']);

  const negative = rollDice('3d8+2d6-2', () => 3);
  assert.deepEqual(negative.rolls, [3, 3, 3, 3, 3]);
  assert.equal(negative.total, 13);

  const mixed = rollDice('2d6+1d20+3', () => 1);
  assert.equal(mixed.total, 6);

  for (const expression of ['1d4+1d6', '1d4+1d6+1d10', '2d6+1d20+3', '3d8+2d6-2', '1d20+5', '4d6']) {
    assert.ok(parseDice(expression).groups.length >= 1);
  }
  for (const expression of [
    '1d4+', '1d4+0d6', '60d6+1d6', '1d6-1d8',
    '1d4+1d6+1d8+1d10+1d12+1d20+1d100+1d4+1d6+1d8+1d10',
  ]) {
    assert.throws(() => parseDice(expression));
  }
});

test('servidor rejeita rolagem inválida e calcula resultado oficial', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const invalid = await emit(master, 'chat', { message: '/r 51d6' });
  assert.equal(invalid.ok, false);
  const result = await emit(master, 'chat', { message: '/r 2d6+3' });
  assert.equal(result.ok, true);
  const stored = server.rooms.get(room.roomId).messages.at(-1);
  assert.equal(stored.tipo, 'dado');
  assert.equal(stored.rolagens.length, 2);
  assert.equal(stored.total, stored.rolagens.reduce((sum, die) => sum + die, 3));
  master.close();
});
