'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { connect, createMaster, emit, joinRoom, startTestServer } = require('./helpers');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function openSession(server, sessionToken) {
  const socket = io(`http://127.0.0.1:${server.port}`, {
    autoConnect: false, reconnection: false, auth: { sessionToken },
  });
  const state = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('estado da sessão não recebido')), 2000);
    socket.once('sala:estado', (value) => { clearTimeout(timer); resolve(value); });
  });
  socket.connect();
  return { socket, state };
}

test('carência padrão de desconexão fica entre 8 e 10 segundos', async (t) => {
  const server = await startTestServer(t);
  assert.ok(server.disconnectGraceMs >= 8000 && server.disconnectGraceMs <= 10000);
});

test('takeover imediato: sessão nova assume e o socket antigo não altera mais a sala', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: oldSocket, result } = await joinRoom(server, room.roomId, 'Ana');
  const replaced = new Promise((resolve) => oldSocket.once('sessao:substituida', resolve));
  const next = openSession(server, result.sessionToken);
  const state = await next.state;
  assert.equal(state.meuMemberId, result.state.meuMemberId);
  assert.ok(await replaced);
  await sleep(50);
  assert.equal(oldSocket.connected, false);

  const roomState = server.rooms.get(room.roomId);
  const tokenCount = roomState.tokens.size;
  oldSocket.emit('token:add', { name: 'Fantasma', x: 1, y: 1, color: '#ffffff' }, () => {});
  await sleep(100);
  assert.equal(roomState.tokens.size, tokenCount, 'socket antigo não muda a sala');
  assert.equal((await emit(next.socket, 'token:add', { name: 'Real', x: 2, y: 2, color: '#ffffff' })).ok, true);
  master.close();
  next.socket.close();
});

test('desconexão atrasada do socket antigo não desmarca nem anuncia o novo', async (t) => {
  const server = await startTestServer(t, { disconnectGraceMs: 60 });
  const { socket: master, room } = await createMaster(server);
  const { socket: oldSocket, result } = await joinRoom(server, room.roomId, 'Ana');
  const next = openSession(server, result.sessionToken);
  await next.state;
  const roomState = server.rooms.get(room.roomId);
  const messages = roomState.messages.length;
  await sleep(180);
  assert.equal(roomState.members.get(result.state.meuMemberId).connected, true);
  assert.equal(roomState.messages.length, messages, 'sem mensagem de desconexão');
  master.close();
  next.socket.close();
  oldSocket.close();
});

test('oscilação curta cancela o temporizador e não anuncia saída', async (t) => {
  const server = await startTestServer(t, { disconnectGraceMs: 120 });
  const { socket: master, room } = await createMaster(server);
  assert.equal(server.disconnectGraceMs, 120);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Ana');
  const roomState = server.rooms.get(room.roomId);
  const messages = roomState.messages.length;
  player.disconnect();
  await sleep(40);
  const session = server.sessions.get(result.sessionToken);
  assert.ok(session.disconnectTimer, 'temporizador agendado');
  const next = openSession(server, result.sessionToken);
  await next.state;
  await sleep(180);
  assert.equal(session.disconnectTimer, null, 'temporizador cancelado');
  assert.equal(roomState.members.get(result.state.meuMemberId).connected, true);
  assert.equal(roomState.messages.length, messages, 'sem mensagem de saída');
  master.close();
  next.socket.close();
});

test('sessão expulsa não pode ser retomada pelo token antigo', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Ana');
  assert.equal((await emit(master, 'sala:expulsar', { memberId: result.state.meuMemberId })).ok, true);
  await sleep(50);
  await assert.rejects(connect(server, result.sessionToken), (error) => {
    assert.equal(error.data?.code, 'SESSION_INVALID');
    return true;
  });
  master.close();
});

test('duas reconexões simultâneas deixam uma única sessão ativa consistente', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Ana');
  const first = openSession(server, result.sessionToken);
  const second = openSession(server, result.sessionToken);
  await sleep(250);
  const session = server.sessions.get(result.sessionToken);
  const connected = [first.socket, second.socket].filter((socket) => socket.connected);
  assert.equal(connected.length, 1, 'exatamente uma conexão vence');
  assert.equal(session.activeSocketId, connected[0].id);
  assert.equal(server.rooms.get(room.roomId).members.get(result.state.meuMemberId).connected, true);
  assert.equal((await emit(connected[0], 'token:add', { name: 'Vivo', x: 3, y: 3, color: '#ffffff' })).ok, true);
  master.close();
  connected[0].close();
  player.close();
});
