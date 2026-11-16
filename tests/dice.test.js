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
