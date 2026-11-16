'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, createMaster, emit, startTestServer } = require('./helpers');

test('limita chat e tentativas de entrada', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const attempts = await Promise.all(Array.from({ length: 9 }, (_, i) => emit(master, 'chat', { message: `msg ${i}` })));
  assert.equal(attempts.filter((result) => result.ok).length, 8);
  assert.match(attempts.at(-1).error, /rápido demais/);

  const anonymous = await connect(server);
  const joins = await Promise.all(Array.from({ length: 9 }, () => emit(anonymous, 'sala:entrar', { roomId: 'FFFFFFFF', name: 'Pessoa' })));
  assert.match(joins.at(-1).error, /Muitas tentativas/);
  anonymous.close();
  master.close();
  assert.ok(room.roomId);
});
