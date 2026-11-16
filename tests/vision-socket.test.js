'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');
const { isFogCellRevealed } = require('../lib/vision');

test('cliente recebe o helper de visão e os controles do mapa pela origem local', async (t) => {
  const server = await startTestServer(t);
  const [htmlResponse, visionResponse] = await Promise.all([
    fetch(`http://127.0.0.1:${server.port}/`),
    fetch(`http://127.0.0.1:${server.port}/vision.js`),
  ]);
  assert.equal(htmlResponse.status, 200);
  assert.equal(visionResponse.status, 200);
  const [html, script] = await Promise.all([htmlResponse.text(), visionResponse.text()]);
  assert.match(html, /<script src="\/vision\.js" defer><\/script>/u);
  assert.match(html, /id="vision-admin-controls"/u);
  assert.match(html, /id="token-render-mode"/u);
  assert.match(script, /buildVisibilityGrid/u);
});

function waitForState(socket, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('sala:estado', handler);
      reject(new Error('Atualização de visão não recebida.'));
    }, 1500);
    function handler(state) {
      if (!predicate(state)) return;
      clearTimeout(timer);
      socket.off('sala:estado', handler);
      resolve(state);
    }
    socket.on('sala:estado', handler);
  });
}

test('Mestre controla Fog/Neblina, revela/esconde células e sincroniza estado atual e inicial', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result: joined } = await joinRoom(server, room.roomId, 'Jogador');
  const roomState = server.rooms.get(room.roomId);
  assert.equal(joined.state.fog.enabled, false);
  assert.equal(isFogCellRevealed(joined.state.fog.revealedMask, 10, 12), false);
  assert.equal(joined.state.mistEnabled, false);

  const config = waitForState(player, (state) => state.fog?.enabled === true && state.mistEnabled === true);
  const enabled = await emit(master, 'visao:configurar', { fogEnabled: true, mistEnabled: true });
  assert.equal(enabled.ok, true);
  const syncedConfig = await config;
  assert.equal(syncedConfig.fog.enabled, true);
  assert.equal(syncedConfig.mistEnabled, true);

  const deniedConfig = await emit(player, 'visao:configurar', { fogEnabled: false });
  const deniedPaint = await emit(player, 'visao:fog:pintar', { x: 10, y: 12, revealed: true });
  assert.equal(deniedConfig.ok, false);
  assert.equal(deniedPaint.ok, false);
  assert.equal(roomState.fog.enabled, true);
  assert.equal(isFogCellRevealed(roomState.fog.revealedMask, 10, 12), false);

  const reveal = waitForState(player, (state) => isFogCellRevealed(state.fog.revealedMask, 10, 12));
  assert.equal((await emit(master, 'visao:fog:pintar', { x: 10, y: 12, revealed: true })).ok, true);
  assert.equal(isFogCellRevealed((await reveal).fog.revealedMask, 10, 12), true);

  const hidden = waitForState(player, (state) => !isFogCellRevealed(state.fog.revealedMask, 10, 12));
  assert.equal((await emit(master, 'visao:fog:pintar', { x: 10, y: 12, revealed: false })).ok, true);
  await hidden;

  const late = await joinRoom(server, room.roomId, 'Tardio');
  assert.equal(late.result.state.fog.enabled, true);
  assert.equal(late.result.state.mistEnabled, true);
  assert.equal(isFogCellRevealed(late.result.state.fog.revealedMask, 10, 12), false);
  master.close();
  player.close();
  late.socket.close();
});

test('lanterna só é administrada pelo Mestre, acompanha movimento e chega no snapshot tardio', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Explorador');
  const created = await emit(player, 'token:add', { name: 'Batedor', x: 4, y: 5, color: '#44aa77' });
  const token = server.rooms.get(room.roomId).tokens.get(created.tokenId);
  const denied = await emit(player, 'token:atualizar', { tokenId: created.tokenId, lantern: true });
  assert.equal(denied.ok, false);
  assert.equal(token.lantern, false);

  const litState = waitForState(player, (state) => state.tokens.some((item) => item.id === created.tokenId && item.lantern));
  assert.equal((await emit(master, 'token:atualizar', { tokenId: created.tokenId, lantern: true })).ok, true);
  const lit = await litState;
  assert.equal(lit.tokens.find((item) => item.id === created.tokenId).ownerId, result.state.meuMemberId);

  const movedState = waitForState(player, (state) => {
    const moved = state.tokens.find((item) => item.id === created.tokenId);
    return moved?.x === 9 && moved?.y === 11 && moved.lantern;
  });
  assert.equal((await emit(player, 'token:mover', { tokenId: created.tokenId, x: 9, y: 11 })).ok, true);
  const moved = await movedState;
  assert.deepEqual({ x: moved.tokens[0].x, y: moved.tokens[0].y, lantern: moved.tokens[0].lantern }, { x: 9, y: 11, lantern: true });
  const late = await joinRoom(server, room.roomId, 'Observador');
  const lateToken = late.result.state.tokens.find((item) => item.id === created.tokenId);
  assert.deepEqual({ x: lateToken.x, y: lateToken.y, lantern: lateToken.lantern, ownerId: lateToken.ownerId }, {
    x: 9, y: 11, lantern: true, ownerId: result.state.meuMemberId,
  });
  master.close();
  player.close();
  late.socket.close();
});
