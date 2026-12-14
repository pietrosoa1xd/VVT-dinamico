'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

test('estado de fala usa voz:estado e não gera snapshot completo', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(player, 'voz:entrar');
  const states = [];
  const voiceEvents = [];
  master.on('sala:estado', (state) => states.push(state));
  master.on('voz:estado', (voiceEvent) => voiceEvents.push(voiceEvent));
  await emit(player, 'voz:falando', { speaking: true });
  await sleep(50);
  assert.deepEqual(voiceEvents, [{ memberId: result.state.meuMemberId, speaking: true }]);
  assert.equal(states.length, 0, 'mudança de fala não transmite a sala');

  // The server uses the sender's identity and ignores a claimed memberId.
  await emit(player, 'voz:falando', { speaking: false, memberId: master.id });
  await sleep(50);
  assert.equal(voiceEvents.at(-1).memberId, result.state.meuMemberId);
  assert.equal(voiceEvents.at(-1).speaking, false);
  master.close();
  player.close();
});

test('snapshot inicial traz o estado de fala e a desconexão o limpa', async (t) => {
  const server = await startTestServer(t, { disconnectGraceMs: 60 });
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(player, 'voz:entrar');
  await emit(player, 'voz:falando', { speaking: true });
  const late = await joinRoom(server, room.roomId, 'Tardio');
  assert.equal(late.result.state.members.find((member) => member.memberId === result.state.meuMemberId).speaking, true);

  player.disconnect();
  await sleep(140);
  assert.equal(server.rooms.get(room.roomId).voiceMembers.has(result.state.meuMemberId), false);
  const sync = await emit(master, 'sala:sincronizar', {});
  assert.equal(sync.state.members.find((member) => member.memberId === result.state.meuMemberId).speaking, false);
  master.close();
  late.socket.close();
});

test('sair da voz e desconectar limpam o estado de participantes', async (t) => {
  // Short grace so the delayed disconnect cleanup is exercised quickly.
  const server = await startTestServer(t, { disconnectGraceMs: 100 });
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
