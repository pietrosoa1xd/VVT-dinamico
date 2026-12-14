'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, createMaster, emit, joinRoom, startTestServer } = require('./helpers');

test('limita chat e tentativas de entrada por IP', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const attempts = await Promise.all(Array.from({ length: 9 }, (_, i) => emit(master, 'chat', { message: `msg ${i}` })));
  assert.equal(attempts.filter((result) => result.ok).length, 8);
  assert.match(attempts.at(-1).error, /rápido demais/);

  const anonymous = await connect(server, null, { extraHeaders: { 'cf-connecting-ip': '203.0.113.50' } });
  for (let index = 0; index < 20; index += 1) {
    const attempt = await emit(anonymous, 'sala:entrar', { roomId: 'FFFFFFFF', name: 'Pessoa' });
    assert.match(attempt.error, /Sala não encontrada/u);
  }
  const above = await emit(anonymous, 'sala:entrar', { roomId: 'FFFFFFFF', name: 'Pessoa' });
  assert.match(above.error, /Muitas tentativas/u);
  // The same IP is blocked even for a valid room until the window expires.
  const blockedValid = await emit(anonymous, 'sala:entrar', { roomId: room.roomId, name: 'Pessoa' });
  assert.match(blockedValid.error, /Muitas tentativas/u);
  anonymous.close();
  master.close();
});

test('dez jogadores atrás do mesmo túnel entram com IPs encaminhados diferentes', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const players = [];
  for (let index = 0; index < 10; index += 1) {
    const { socket, result } = await joinRoom(server, room.roomId, `Jogador ${index}`, '', {
      extraHeaders: { 'cf-connecting-ip': `203.0.113.${index + 1}` },
    });
    assert.equal(result.ok, true, `jogador ${index} entrou`);
    players.push(socket);
  }
  assert.equal(server.rooms.get(room.roomId).members.size, 11);
  for (const socket of players) socket.close();
  master.close();
});
