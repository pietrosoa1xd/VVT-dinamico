'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, createMaster, emit, joinRoom, startTestServer } = require('./helpers');

test('cria sala e permite entrada com a senha correta', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server, 'Mestre', 'segredo');
  const wrong = await joinRoom(server, room.roomId, 'Jogador', 'errada');
  assert.equal(wrong.result.ok, false);
  assert.equal(wrong.result.error, 'Senha incorreta.');
  wrong.socket.close();
  const joined = await joinRoom(server, room.roomId, 'Jogador', 'segredo');
  assert.equal(joined.result.ok, true);
  assert.equal(joined.result.state.id, room.roomId);
  assert.equal(joined.result.state.members.length, 2);
  assert.equal(joined.result.state.members.find((member) => member.name === 'Jogador').role, 'jogador');
  master.close();
  joined.socket.close();
});

test('porta ocupada seleciona uma porta livre e informa a porta real', async (t) => {
  const first = await startTestServer(t);
  const second = await (async () => {
    const { createVttServer } = require('../server');
    return createVttServer({ host: '127.0.0.1', port: first.port });
  })();
  t.after(async () => second.close());
  assert.notEqual(second.port, first.port);
  assert.equal(second.getConnectionInfo().porta, second.port);
});

test('não encontra IDs inválidos ou salas inexistentes', async (t) => {
  const server = await startTestServer(t);
  const socket = await connect(server);
  const invalid = await emit(socket, 'sala:entrar', { roomId: 'bad!', name: 'Pessoa' });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /ID da sala inválido/);
  const missing = await emit(socket, 'sala:entrar', { roomId: 'ABCDEF12', name: 'Pessoa' });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /Sala não encontrada/);
  socket.close();
});
