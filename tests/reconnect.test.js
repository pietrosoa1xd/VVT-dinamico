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

test('a sessão mais recente assume a conexão antiga sem esperar timeout', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Explorador');
  const replaced = new Promise((resolve) => player.once('sessao:substituida', resolve));
  const retry = io(`http://127.0.0.1:${server.port}`, {
    autoConnect: false,
    reconnection: false,
    auth: { sessionToken: result.sessionToken },
  });
  const recoveredState = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('A sessão não foi assumida pela conexão nova.')), 1500);
    retry.once('sala:estado', (state) => { clearTimeout(timer); resolve(state); });
  });
  await new Promise((resolve, reject) => {
    retry.once('connect', resolve);
    retry.once('connect_error', reject);
    retry.connect();
  });
  const state = await recoveredState;
  assert.equal(state.meuMemberId, result.state.meuMemberId);
  assert.equal(state.id, room.roomId);
  assert.ok(await replaced, 'socket antigo foi avisado');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(player.connected, false, 'socket antigo foi desconectado');

  master.close();
  retry.close();
});

test('repete uma entrada cujo ACK se perdeu sem duplicar membro e assume a conexão antiga', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server, 'Mestre', 'Senha da mesa');
  const requestId = 'a'.repeat(64);
  const first = await connect(server);
  // Simulate a lost ACK: the request is processed but the response is dropped.
  first.emit('sala:entrar', { roomId: room.roomId, name: 'Explorador', password: 'Senha da mesa', joinRequestId: requestId });
  let session = null;
  for (let attempt = 0; attempt < 100 && !session; attempt += 1) {
    session = [...server.sessions.values()].find((value) => value.joinRequestId === requestId) || null;
    if (!session) await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(session, 'a entrada foi processada no servidor');

  const retry = await connect(server);
  const recovered = await new Promise((resolve) => {
    retry.emit('sala:entrar', { roomId: room.roomId, name: 'Explorador', joinRequestId: requestId }, resolve);
  });
  assert.equal(recovered.ok, true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(first.connected, false, 'a conexão antiga foi substituída');
  assert.equal(recovered.sessionToken, session.sessionToken);
  assert.equal(recovered.state.meuMemberId, session.memberId);
  assert.equal(server.rooms.get(room.roomId).members.size, 2);

  master.close();
  retry.close();
});
