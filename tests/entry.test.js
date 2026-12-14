'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { connect, createMaster, emit, joinRoom, startTestServer } = require('./helpers');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('entrada normal entrega o estado apenas uma vez, no ACK', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const socket = await connect(server);
  const states = [];
  socket.on('sala:estado', (state) => states.push(state));
  const result = await emit(socket, 'sala:entrar', { roomId: room.roomId, name: 'Jogador' });
  assert.equal(result.ok, true);
  assert.ok(result.state, 'estado veio no ACK');
  await sleep(100);
  assert.equal(states.length, 0, 'nenhum snapshot extra para quem entrou');
  master.close();
  socket.close();
});

test('sala:criar devolve o estado no ACK sem emitir de novo', async (t) => {
  const server = await startTestServer(t);
  const socket = await connect(server);
  const states = [];
  socket.on('sala:estado', (state) => states.push(state));
  const created = await emit(socket, 'sala:criar', { name: 'Mestre', hostTicket: server.issueHostTicket(socket.id) });
  assert.equal(created.ok, true);
  assert.ok(created.state);
  await sleep(100);
  assert.equal(states.length, 0);
  socket.close();
});

test('reconexão pelo handshake continua recebendo o estado por evento', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  player.close();
  await sleep(50);
  const resumed = io(`http://127.0.0.1:${server.port}`, {
    autoConnect: false, reconnection: false, auth: { sessionToken: result.sessionToken },
  });
  const statePromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('estado de retomada não recebido')), 2000);
    resumed.once('sala:estado', (value) => { clearTimeout(timer); resolve(value); });
  });
  resumed.connect();
  const state = await statePromise;
  assert.equal(state.meuMemberId, result.state.meuMemberId);
  master.close();
  resumed.close();
});

test('repetir sala:entrar não duplica membro, sessão nem mensagem', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const roomState = server.rooms.get(room.roomId);
  const before = { members: roomState.members.size, sessions: server.sessions.size, messages: roomState.messages.length };
  const socket = await connect(server);
  const joinRequestId = 'b'.repeat(64);
  const first = await emit(socket, 'sala:entrar', { roomId: room.roomId, name: 'Repetido', joinRequestId });
  const second = await emit(socket, 'sala:entrar', { roomId: room.roomId, name: 'Repetido', joinRequestId });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(second.sessionToken, first.sessionToken);
  assert.equal(roomState.members.size, before.members + 1);
  assert.equal(server.sessions.size, before.sessions + 1);
  assert.equal(roomState.messages.length, before.messages + 1);
  master.close();
  socket.close();
});

test('solicitação concorrente idêntica recebe resposta pendente leve', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server, 'Mestre', 'senha123');
  const socket = await connect(server);
  const joinRequestId = 'c'.repeat(64);
  const payload = { roomId: room.roomId, name: 'Concorrente', password: 'senha123', joinRequestId };
  const [first, second] = await Promise.all([emit(socket, 'sala:entrar', payload), emit(socket, 'sala:entrar', payload)]);
  const responses = [first, second];
  assert.ok(responses.every((response) => response.pending || response.state));
  const confirmed = responses.filter((response) => !response.pending).map((response) => response.sessionToken);
  assert.equal(new Set(confirmed).size, 1, 'mesma sessão');
  assert.ok(responses.filter((response) => response.pending).length <= 1, 'no máximo uma resposta leve');
  assert.ok(responses.some((response) => response.state), 'uma resposta traz o estado');
  assert.equal(server.rooms.get(room.roomId).members.size, 2, 'apenas um membro novo');
  master.close();
  socket.close();
});

test('resposta pendente idêntica é leve e não carrega snapshot', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const socket = await connect(server);
  const joinRequestId = 'e'.repeat(64);
  const roomState = server.rooms.get(room.roomId);
  // Deterministic stand-in for the in-flight authentication window.
  roomState.pendingJoins.set(joinRequestId, { name: 'Pendente', socketId: socket.id, at: Date.now() });
  try {
    const response = await emit(socket, 'sala:entrar', { roomId: room.roomId, name: 'Pendente', joinRequestId });
    assert.equal(response.ok, true);
    assert.equal(response.pending, true);
    assert.equal(response.state, undefined);
    assert.equal(Buffer.byteLength(JSON.stringify(response)) < 200, true);
  } finally {
    roomState.pendingJoins.delete(joinRequestId);
  }
  master.close();
  socket.close();
});

test('entrada funciona em polling e WebSocket', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  for (const [name, options] of [
    ['Polling', { transports: ['polling'], upgrade: false }],
    ['WebSocket', { transports: ['websocket'] }],
  ]) {
    const { socket, result } = await joinRoom(server, room.roomId, name, '', options);
    assert.equal(result.ok, true, name);
    assert.ok(result.state, name);
    socket.close();
  }
  master.close();
});

test('erro real não bloqueia nova tentativa controlada', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server, 'Mestre', 'senha123');
  const socket = await connect(server);
  const joinRequestId = 'd'.repeat(64);
  const wrong = await emit(socket, 'sala:entrar', { roomId: room.roomId, name: 'Tentativa', password: 'errada', joinRequestId });
  assert.equal(wrong.ok, false);
  assert.match(wrong.error, /Senha incorreta/u);
  const right = await emit(socket, 'sala:entrar', { roomId: room.roomId, name: 'Tentativa', password: 'senha123', joinRequestId });
  assert.equal(right.ok, true);
  assert.ok(right.state);
  master.close();
  socket.close();
});
