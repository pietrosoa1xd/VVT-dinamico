'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');

test('chat armazena texto sem interpretar marcação HTML', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const result = await emit(player, 'chat', { message: '<img src=x onerror=alert(1)>' });
  assert.equal(result.ok, true);
  const stored = server.rooms.get(room.roomId).messages.at(-1);
  assert.equal(stored.texto, '<img src=x onerror=alert(1)>');
  assert.equal(stored.tipo, 'mensagem');
  const invalid = await emit(player, 'chat', { message: 'x'.repeat(301) });
  assert.equal(invalid.ok, false);
  master.close();
  player.close();
});
