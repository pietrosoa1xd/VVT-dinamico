'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, createMaster, emit, joinRoom, startTestServer } = require('./helpers');

function waitForDisconnect(socket, timeout = 1500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Jogador expulso não foi desconectado.')), timeout);
    socket.once('disconnect', (reason) => { clearTimeout(timer); resolve(reason); });
  });
}

test('expulsão invalida a sessão antes do ACK, remove tokens e bloqueia ação e reconexão antigas', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  const token = await emit(player, 'token:add', { name: 'Batedor', x: 2, y: 3, color: '#44aa77' });
  const oldToken = result.sessionToken;
  const removedEvent = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Cliente não recebeu o evento de expulsão.')), 1500);
    player.once('sala:removido', async (payload, acknowledge) => {
      clearTimeout(timeout);
      try {
        assert.equal(typeof acknowledge, 'function');
        const state = server.rooms.get(room.roomId);
        assert.equal(server.sessions.has(oldToken), false);
        assert.equal(state.members.has(result.state.meuMemberId), false);
        assert.equal(state.tokens.has(token.tokenId), false);
        const action = await emit(player, 'token:add', { name: 'Tardio', x: 4, y: 5, color: '#aa55cc' });
        assert.equal(action.ok, false);
        acknowledge();
        resolve(payload);
      } catch (error) { reject(error); }
    });
  });
  const disconnected = waitForDisconnect(player);
  const masterUpdate = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Mestre não recebeu o estado atualizado após a expulsão.')), 1500);
    const handler = (state) => {
      if (state.members.some((member) => member.memberId === result.state.meuMemberId)
        || state.tokens.some((item) => item.id === token.tokenId)) return;
      clearTimeout(timer);
      master.off('sala:estado', handler);
      resolve(state);
    };
    master.on('sala:estado', handler);
  });
  const kicked = await emit(master, 'sala:expulsar', { memberId: result.state.meuMemberId });
  assert.equal(kicked.ok, true);
  await masterUpdate;
  assert.match((await removedEvent).motivo, /removeu/u);
  await disconnected;
  await assert.rejects(connect(server, oldToken), /Sessão inválida/);
  assert.equal(server.rooms.get(room.roomId).members.has(result.state.meuMemberId), false);
  master.close();
});

test('expulsão desconecta em prazo limitado quando o cliente não confirma o aviso', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Sem ACK');
  const oldToken = result.sessionToken;
  const event = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Evento de expulsão não chegou.')), 1500);
    player.once('sala:removido', () => { clearTimeout(timer); resolve(); });
  });
  const disconnected = waitForDisconnect(player, 2000);
  const kicked = await emit(master, 'sala:expulsar', { memberId: result.state.meuMemberId });
  assert.equal(kicked.ok, true);
  await event;
  await disconnected;
  assert.equal(server.sessions.has(oldToken), false);
  master.close();
});
