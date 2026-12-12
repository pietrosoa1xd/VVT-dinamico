'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, createMaster, emit, joinRoom, startTestServer } = require('./helpers');

test('papel vem da sessão criada pelo servidor e não de campos do cliente', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  assert.equal(result.state.members.find((member) => member.name === 'Jogador').role, 'jogador');
  const create = await emit(player, 'sala:criar', { name: 'Jogador', souMestre: true });
  assert.equal(create.ok, false);
  const token = await emit(player, 'token:add', { name: 'Atacante', x: 0, y: 0, color: '#ffffff', souMestre: true });
  assert.equal(token.ok, true);
  assert.equal(server.rooms.get(room.roomId).members.get(result.state.meuMemberId).role, 'jogador');
  master.close();
  player.close();
});

test('token de sessão inválido ou já ativo não autentica outra conexão', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId);
  await assert.rejects(connect(server, 'not-a-session-token'), (error) => {
    assert.match(error.message, /Sessão inválida/);
    assert.equal(error.data?.code, 'SESSION_INVALID');
    return true;
  });
  await assert.rejects(connect(server, result.sessionToken), /já está conectada/);
  master.close();
  player.close();
});

test('bloqueia origem de navegador diferente do host da sala', async (t) => {
  const server = await startTestServer(t);
  const { socket: master } = await createMaster(server);
  const { io } = require('socket.io-client');
  await assert.rejects(new Promise((resolve, reject) => {
    const attacker = io(`http://127.0.0.1:${server.port}`, {
      autoConnect: false,
      reconnection: false,
      transports: ['websocket'],
      extraHeaders: { Origin: 'https://attacker.example' },
    });
    attacker.once('connect', () => { attacker.close(); resolve(); });
    attacker.once('connect_error', (error) => { attacker.close(); reject(error); });
    attacker.connect();
  }), /websocket|xhr poll error|websocket error/i);
  master.close();
});

test('saída invalida a sessão e remove os tokens do jogador', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  const token = await emit(player, 'token:add', { name: 'Explorador', x: 0, y: 0, color: '#ffffff' });
  const oldSession = result.sessionToken;
  const left = await emit(player, 'sala:sair');
  assert.equal(left.ok, true);
  assert.equal(server.sessions.has(oldSession), false);
  assert.equal(server.rooms.get(room.roomId).tokens.has(token.tokenId), false);
  const secondJoin = await emit(player, 'sala:entrar', { roomId: room.roomId, name: 'Jogador 2' });
  assert.equal(secondJoin.ok, true);
  assert.notEqual(secondJoin.sessionToken, oldSession);
  master.close();
  player.close();
});
