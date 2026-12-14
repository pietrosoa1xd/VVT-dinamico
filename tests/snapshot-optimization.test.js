'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, makePng, startTestServer } = require('./helpers');
const { isFogCellHidden } = require('../lib/vision');

function waitForState(socket, predicate, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('sala:estado', handler);
      reject(new Error(message));
    }, 4000);
    const handler = (state) => {
      if (!predicate(state)) return;
      clearTimeout(timer);
      socket.off('sala:estado', handler);
      resolve(state);
    };
    socket.on('sala:estado', handler);
  });
}

test('snapshot completo traz imagens, chat e Fog; incremental omite o que não mudou', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const inventory = Array.from({ length: 6 }, (_, index) => ({
    name: `Item ${index}`, quantity: 1, image: makePng(400 * 1024),
  }));
  const created = await emit(player, 'personagem:criar', { name: 'Aria', inventory });
  assert.equal(created.ok, true);
  assert.equal((await emit(master, 'personagem:atualizar', { characterId: created.characterId, visibility: 'public' })).ok, true);
  assert.equal((await emit(player, 'chat', { message: 'olá' })).ok, true);
  assert.equal((await emit(master, 'visao:fog:pintar', { x: 1, y: 1, hidden: true })).ok, true);

  const late = await joinRoom(server, room.roomId, 'Tardio');
  const full = late.result.state;
  assert.equal(full.characters[0].inventory.length, 6);
  assert.ok(full.characters[0].inventory.every((item) => item.image?.startsWith('/assets/')));
  assert.ok(full.mensagens.some((message) => message.texto === 'olá'));
  assert.equal(isFogCellHidden(full.fog.hiddenMask, 1, 1), true);

  const incrementalState = waitForState(player, (state) => state.gridSpacing === 64, 'grade não sincronizou');
  await emit(master, 'mapa:grade', { gridSpacing: 64 });
  const incremental = await incrementalState;
  assert.equal(Object.hasOwn(incremental, 'mensagens'), false, 'chat não muda em evento de grade');
  assert.equal(Object.hasOwn(incremental, 'fog'), false, 'Fog não muda em evento de grade');
  const item = incremental.characters[0].inventory[0];
  assert.equal(Object.hasOwn(item, 'image'), false);
  assert.equal(item.hasImage, true);
  assert.equal(item.name, 'Item 0');
  const payloadBytes = Buffer.byteLength(JSON.stringify(incremental));
  assert.ok(payloadBytes < 40 * 1024, `snapshot incremental com ${payloadBytes} bytes`);

  const chatState = waitForState(player, (state) => state.mensagens?.at(-1)?.texto === 'segunda', 'chat não sincronizou');
  await emit(player, 'chat', { message: 'segunda' });
  assert.equal((await chatState).mensagens.at(-1).texto, 'segunda');

  const fogState = waitForState(player, (state) => state.fog && isFogCellHidden(state.fog.hiddenMask, 2, 2), 'Fog não sincronizou');
  await emit(master, 'visao:fog:pintar', { x: 2, y: 2, hidden: true });
  assert.equal(isFogCellHidden((await fogState).fog.hiddenMask, 2, 2), true);

  master.close();
  player.close();
  late.socket.close();
});
