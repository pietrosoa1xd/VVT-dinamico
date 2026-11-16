'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { connect, createMaster, joinRoom, startTestServer } = require('./helpers');

test('reconecta a mesma sessão e preserva identidade e sala', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Explorador');
  const originalMemberId = result.state.meuMemberId;
  player.disconnect();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(server.sessions.get(result.sessionToken).activeSocketId, null);

  const reconnected = io(`http://127.0.0.1:${server.port}`, {
    autoConnect: false,
    reconnection: false,
    auth: { sessionToken: result.sessionToken },
  });
  const statePromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Estado da sala não foi reenviado')), 1500);
    reconnected.once('sala:estado', (value) => { clearTimeout(timer); resolve(value); });
  });
  await new Promise((resolve, reject) => {
    reconnected.once('connect', resolve);
    reconnected.once('connect_error', reject);
    reconnected.connect();
  });
  const state = await statePromise;
  assert.equal(state.meuMemberId, originalMemberId);
  assert.equal(state.id, room.roomId);
  master.close();
  reconnected.close();
});

test('identifica a recusa temporária de sessão ativa para permitir nova tentativa segura', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Explorador');
  const retry = io(`http://127.0.0.1:${server.port}`, {
    autoConnect: false,
    reconnection: false,
    auth: { sessionToken: result.sessionToken },
  });

  const denied = new Promise((resolve, reject) => {
    retry.once('connect_error', resolve);
    retry.once('connect', () => reject(new Error('A sessão ativa foi assumida por uma segunda conexão.')));
  });
  retry.connect();
  const error = await denied;
  assert.equal(error.data.code, 'SESSION_ALREADY_ACTIVE');
  assert.equal(retry.active, false);

  player.close();
  await new Promise((resolve) => setTimeout(resolve, 80));
  const recoveredState = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('A sessão não foi recuperada após a conexão antiga sair.')), 1500);
    retry.once('sala:estado', (state) => { clearTimeout(timer); resolve(state); });
  });
  retry.connect();
  const state = await recoveredState;
  assert.equal(state.meuMemberId, result.state.meuMemberId);
  assert.equal(state.id, room.roomId);

  master.close();
  retry.close();
});

test('repete uma entrada cujo ACK se perdeu sem duplicar membro nem assumir sessão ativa', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server, 'Mestre', 'Senha da mesa');
  const requestId = 'a'.repeat(64);
  const first = await connect(server);
  const firstState = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('A entrada não foi processada.')), 1500);
    first.once('sala:estado', (state) => { clearTimeout(timer); resolve(state); });
  });
  first.emit('sala:entrar', { roomId: room.roomId, name: 'Explorador', password: 'Senha da mesa', joinRequestId: requestId });
  const initialState = await firstState;
  const session = [...server.sessions.values()].find((value) => value.joinRequestId === requestId);
  assert.ok(session);

  const retry = await connect(server);
  const rejected = await new Promise((resolve) => {
    retry.emit('sala:entrar', { roomId: room.roomId, name: 'Explorador', joinRequestId: requestId }, resolve);
  });
  assert.equal(rejected.code, 'SESSION_ALREADY_ACTIVE');

  first.close();
  await new Promise((resolve) => setTimeout(resolve, 80));
  const recovered = await new Promise((resolve) => {
    retry.emit('sala:entrar', { roomId: room.roomId, name: 'Explorador', joinRequestId: requestId }, resolve);
  });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.sessionToken, session.sessionToken);
  assert.equal(recovered.state.meuMemberId, initialState.meuMemberId);
  assert.equal(server.rooms.get(room.roomId).members.size, 2);

  master.close();
  retry.close();
});
