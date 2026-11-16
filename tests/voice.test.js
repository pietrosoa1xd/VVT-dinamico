'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');

test('sinalização WebRTC é encaminhada apenas entre participantes autorizados na voz', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result: playerResult } = await joinRoom(server, room.roomId, 'Jogador');
  const { socket: outsider } = await joinRoom(server, room.roomId, 'Observador');
  await emit(master, 'voz:entrar');
  await emit(player, 'voz:entrar');

  const forwardedPromise = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('WebRTC signal not received')), 2000);
    master.once('voz:sinal', (signal) => { clearTimeout(timeout); resolve(signal); });
  });
  const sdp = 'v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=VTT\r\nt=0 0\r\n';
  const sent = await emit(player, 'voz:sinal', {
    targetMemberId: room.memberId,
    data: { kind: 'description', description: { type: 'offer', sdp } },
  });
  assert.equal(sent.ok, true);
  assert.deepEqual(await forwardedPromise, {
    fromMemberId: playerResult.state.meuMemberId,
    data: { kind: 'description', description: { type: 'offer', sdp } },
  });

  const outsiderSignal = await emit(outsider, 'voz:sinal', {
    targetMemberId: room.memberId,
    data: { kind: 'description', description: { type: 'offer', sdp } },
  });
  assert.equal(outsiderSignal.ok, false);
  assert.equal(server.rooms.get(room.roomId).voiceMembers.size, 2);
  master.close();
  player.close();
  outsider.close();
});

test('sair da voz e desconectar limpam o estado de participantes', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(player, 'voz:entrar');
  assert.equal(server.rooms.get(room.roomId).voiceMembers.has(result.state.meuMemberId), true);
  await emit(player, 'voz:sair');
  assert.equal(server.rooms.get(room.roomId).voiceMembers.has(result.state.meuMemberId), false);
  await emit(player, 'voz:entrar');
  const removedFromVoice = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('voice cleanup not received')), 2000);
    const handler = (state) => {
      if (state.voiceMembers.includes(result.state.meuMemberId)) return;
      clearTimeout(timeout);
      master.off('sala:estado', handler);
      resolve();
    };
    master.on('sala:estado', handler);
  });
  player.close();
  await removedFromVoice;
  assert.equal(server.rooms.get(room.roomId).voiceMembers.has(result.state.meuMemberId), false);
  master.close();
});
