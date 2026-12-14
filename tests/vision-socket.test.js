'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');
const { isFogCellHidden } = require('../lib/vision');

test('cliente recebe os helpers de visÃ£o, paredes e corpo inteiro pela origem local', async (t) => {
  const server = await startTestServer(t);
  const [htmlResponse, visionResponse, wallsResponse, tokenRenderResponse, mapControlsResponse, rulerResponse, stateMergeResponse, revSequenceResponse, joinPolicyResponse] = await Promise.all([
    fetch(`http://127.0.0.1:${server.port}/`),
    fetch(`http://127.0.0.1:${server.port}/vision.js`),
    fetch(`http://127.0.0.1:${server.port}/walls.js`),
    fetch(`http://127.0.0.1:${server.port}/token-render.js`),
    fetch(`http://127.0.0.1:${server.port}/map-controls.js`),
    fetch(`http://127.0.0.1:${server.port}/ruler.js`),
    fetch(`http://127.0.0.1:${server.port}/state-merge.js`),
    fetch(`http://127.0.0.1:${server.port}/rev-sequence.js`),
    fetch(`http://127.0.0.1:${server.port}/join-policy.js`),
  ]);
  assert.equal(htmlResponse.status, 200);
  assert.equal(visionResponse.status, 200);
  assert.equal(wallsResponse.status, 200);
  assert.equal(tokenRenderResponse.status, 200);
  assert.equal(mapControlsResponse.status, 200, 'map-controls.js precisa ser servido ao cliente');
  assert.equal(rulerResponse.status, 200, 'ruler.js precisa ser servido ao cliente');
  assert.equal(stateMergeResponse.status, 200, 'state-merge.js precisa ser servido ao cliente');
  assert.equal(revSequenceResponse.status, 200, 'rev-sequence.js precisa ser servido ao cliente');
  assert.equal(joinPolicyResponse.status, 200, 'join-policy.js precisa ser servido ao cliente');
  const [html, script, wallsScript, tokenRenderScript, mapControlsScript, rulerScript, stateMergeScript, revSequenceScript, joinPolicyScript] = await Promise.all([
    htmlResponse.text(), visionResponse.text(), wallsResponse.text(), tokenRenderResponse.text(),
    mapControlsResponse.text(), rulerResponse.text(), stateMergeResponse.text(), revSequenceResponse.text(),
    joinPolicyResponse.text(),
  ]);
  assert.match(html, /<script src="\/vision\.js" defer><\/script>/u);
  assert.match(html, /<script src="\/walls\.js" defer><\/script>/u);
  assert.match(html, /<script src="\/token-render\.js" defer><\/script>/u);
  assert.match(html, /<script src="\/map-controls\.js" defer><\/script>/u);
  assert.match(html, /<script src="\/ruler\.js" defer><\/script>/u);
  assert.match(html, /id="vision-admin-controls"/u);
  assert.match(html, /id="wall-admin-controls"/u);
  assert.match(html, /id="token-render-mode"/u);
  assert.match(html, /id="clear-fog"/u);
  assert.match(html, /id="ruler-toggle"/u);
  assert.match(script, /buildVisionLayers/u);
  assert.match(wallsScript, /tokenPathHitsWall/u);
  assert.match(tokenRenderScript, /bodyImageRect/u);
  assert.match(mapControlsScript, /wheelAction/u);
  assert.match(rulerScript, /rulerPoint/u);
  assert.match(stateMergeScript, /mergeInventoryImages/u);
  assert.match(revSequenceScript, /acceptSnapshot/u);
  assert.match(joinPolicyScript, /retryDelay/u);
  assert.match(html, /<script src="\/state-merge\.js" defer><\/script>/u);
  assert.match(html, /<script src="\/rev-sequence\.js" defer><\/script>/u);
  assert.match(html, /<script src="\/join-policy\.js" defer><\/script>/u);
});

function waitForState(socket, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('sala:estado', handler);
      reject(new Error('AtualizaÃ§Ã£o de visÃ£o nÃ£o recebida.'));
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

test('Mestre controla Fog/Neblina, pinta Ã¡reas ocultas e sincroniza estado atual e inicial', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result: joined } = await joinRoom(server, room.roomId, 'Jogador');
  const roomState = server.rooms.get(room.roomId);
  assert.equal(joined.state.fog.enabled, false);
  assert.equal(isFogCellHidden(joined.state.fog.hiddenMask, 10, 12), false);
  assert.equal(joined.state.mistEnabled, false);
  assert.equal(joined.state.mistOpacity, 0.3);

  // Ligar o Fog nÃ£o pode cobrir o mapa inteiro: a mÃ¡scara comeÃ§a vazia.
  assert.equal((await emit(master, 'visao:configurar', { fogEnabled: true })).ok, true);
  assert.equal(isFogCellHidden(roomState.fog.hiddenMask, 10, 12), false);
  assert.equal(isFogCellHidden(roomState.fog.hiddenMask, 0, 0), false);

  const config = waitForState(player, (state) => state.fog?.enabled === true && state.mistEnabled === true
    && state.fog.color === '#112233' && state.fog.opacity === 0.5 && state.mistOpacity === 0.4);
  const configured = await emit(master, 'visao:configurar', {
    mistEnabled: true, fogColor: '#112233', fogOpacity: 0.5, mistOpacity: 0.4,
  });
  assert.equal(configured.ok, true);
  const syncedConfig = await config;
  assert.equal(syncedConfig.fog.color, '#112233');
  assert.equal(syncedConfig.fog.opacity, 0.5);
  assert.equal(syncedConfig.mistOpacity, 0.4);

  assert.equal((await emit(master, 'visao:configurar', { fogOpacity: 2 })).ok, false);
  assert.equal((await emit(master, 'visao:configurar', { fogColor: 'vermelho' })).ok, false);
  assert.equal((await emit(master, 'visao:configurar', { mistOpacity: -0.1 })).ok, false);
  assert.equal(roomState.fog.opacity, 0.5);
  assert.equal(roomState.mistOpacity, 0.4);

  const deniedConfig = await emit(player, 'visao:configurar', { fogEnabled: false });
  const deniedPaint = await emit(player, 'visao:fog:pintar', { x: 10, y: 12, hidden: true });
  assert.equal(deniedConfig.ok, false);
  assert.equal(deniedPaint.ok, false);
  assert.equal(roomState.fog.enabled, true);
  assert.equal(isFogCellHidden(roomState.fog.hiddenMask, 10, 12), false);

  const hidden = waitForState(player, (state) => isFogCellHidden(state.fog.hiddenMask, 10, 12));
  assert.equal((await emit(master, 'visao:fog:pintar', { x: 10, y: 12, hidden: true })).ok, true);
  assert.equal(isFogCellHidden((await hidden).fog.hiddenMask, 10, 12), true);

  const revealed = waitForState(player, (state) => !isFogCellHidden(state.fog.hiddenMask, 10, 12));
  assert.equal((await emit(master, 'visao:fog:pintar', { cells: [{ x: 10, y: 12 }], hidden: false })).ok, true);
  await revealed;

  await emit(master, 'visao:fog:pintar', { x: 20, y: 20, hidden: true });
  const cleared = waitForState(player, (state) => !isFogCellHidden(state.fog.hiddenMask, 20, 20));
  assert.equal((await emit(master, 'visao:fog:limpar', {})).ok, true);
  await cleared;
  assert.equal(isFogCellHidden(roomState.fog.hiddenMask, 20, 20), false);

  const late = await joinRoom(server, room.roomId, 'Tardio');
  assert.equal(late.result.state.fog.enabled, true);
  assert.equal(late.result.state.mistEnabled, true);
  assert.equal(late.result.state.fog.color, '#112233');
  assert.equal(late.result.state.fog.opacity, 0.5);
  assert.equal(late.result.state.mistOpacity, 0.4);
  master.close();
  player.close();
  late.socket.close();
});

test('jogador liga a prÃ³pria lanterna; outro jogador nÃ£o, e o estado chega no snapshot tardio', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Explorador');
  const created = await emit(player, 'token:add', { name: 'Batedor', x: 4, y: 5, color: '#44aa77' });
  const token = server.rooms.get(room.roomId).tokens.get(created.tokenId);

  const deniedRadius = await emit(player, 'token:atualizar', { tokenId: created.tokenId, lanternRadius: 8 });
  assert.equal(deniedRadius.ok, false);
  assert.equal(token.lanternRadius, 3);

  const litState = waitForState(player, (state) => state.tokens.some((item) => item.id === created.tokenId && item.lantern));
  assert.equal((await emit(player, 'token:atualizar', { tokenId: created.tokenId, lantern: true })).ok, true);
  const lit = await litState;
  assert.equal(lit.tokens.find((item) => item.id === created.tokenId).ownerId, result.state.meuMemberId);

  const late = await joinRoom(server, room.roomId, 'Observador');
  const lateToken = late.result.state.tokens.find((item) => item.id === created.tokenId);
  assert.deepEqual({ lantern: lateToken.lantern, ownerId: lateToken.ownerId }, { lantern: true, ownerId: result.state.meuMemberId });

  const deniedOther = await emit(late.socket, 'token:atualizar', { tokenId: created.tokenId, lantern: false });
  assert.equal(deniedOther.ok, false);
  assert.equal(token.lantern, true);
  master.close();
  player.close();
  late.socket.close();
});

test('alcance e Ã¢ngulo da lanterna sincronizam e continuam restritos ao Mestre', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Explorador');
  const created = await emit(player, 'token:add', { name: 'Batedor', x: 4, y: 5, color: '#44aa77' });
  const token = server.rooms.get(room.roomId).tokens.get(created.tokenId);
  assert.deepEqual({ radius: token.lanternRadius, angle: token.lanternAngle }, { radius: 3, angle: 90 });

  assert.equal((await emit(player, 'token:atualizar', { tokenId: created.tokenId, lanternRadius: 8 })).ok, false);
  assert.equal((await emit(player, 'token:atualizar', { tokenId: created.tokenId, lanternAngle: 90 })).ok, false);
  assert.deepEqual({ radius: token.lanternRadius, angle: token.lanternAngle }, { radius: 3, angle: 90 });

  for (const invalid of [{ lanternRadius: 0 }, { lanternRadius: 13 }, { lanternRadius: 2.5 }, { lanternAngle: 20 }, { lanternAngle: 400 }, { lanternAngle: 90.5 }]) {
    assert.equal((await emit(master, 'token:atualizar', { tokenId: created.tokenId, ...invalid })).ok, false);
  }
  assert.deepEqual({ radius: token.lanternRadius, angle: token.lanternAngle }, { radius: 3, angle: 90 });

  const synced = waitForState(player, (state) => {
    const item = state.tokens.find((value) => value.id === created.tokenId);
    return item?.lantern === true && item.lanternRadius === 8 && item.lanternAngle === 120;
  });
  assert.equal((await emit(master, 'token:atualizar', {
    tokenId: created.tokenId, lantern: true, lanternRadius: 8, lanternAngle: 120,
  })).ok, true);
  const state = await synced;
  assert.deepEqual(state.tokens.find((value) => value.id === created.tokenId).lanternRadius, 8);
  master.close();
  player.close();
});

test('pintura do Fog em lote aplica todas as cÃ©lulas e rejeita o lote invÃ¡lido sem alterar a mÃ¡scara', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const roomState = server.rooms.get(room.roomId);
  const painted = await emit(master, 'visao:fog:pintar', {
    cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }], hidden: true,
  });
  assert.equal(painted.ok, true);
  assert.equal(painted.count, 3);
  for (const x of [1, 2, 3]) assert.equal(isFogCellHidden(roomState.fog.hiddenMask, x, 1), true);
  assert.equal(isFogCellHidden(roomState.fog.hiddenMask, 4, 1), false);

  const before = roomState.fog.hiddenMask;
  const invalid = await emit(master, 'visao:fog:pintar', { cells: [{ x: 4, y: 4 }, { x: 500, y: 4 }], hidden: true });
  assert.equal(invalid.ok, false);
  assert.equal(roomState.fog.hiddenMask, before, 'a cÃ©lula vÃ¡lida do lote nÃ£o pode ser aplicada sozinha');
  master.close();
});

test('Mestre altera a iluminaÃ§Ã£o ambiente e o jogador apenas recebe o estado', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const roomState = server.rooms.get(room.roomId);
  assert.deepEqual(roomState.ambient, { mode: 'dia', level: 1 });

  assert.equal((await emit(player, 'visao:configurar', { ambientMode: 'noite' })).ok, false);
  assert.deepEqual(roomState.ambient, { mode: 'dia', level: 1 });

  const dusk = waitForState(player, (state) => state.ambient?.mode === 'entardecer' && state.ambient.level === 0.6);
  assert.equal((await emit(master, 'visao:configurar', { ambientMode: 'entardecer' })).ok, true);
  await dusk;

  const custom = waitForState(player, (state) => state.ambient?.mode === 'personalizado' && state.ambient.level === 0.42);
  assert.equal((await emit(master, 'visao:configurar', { ambientLevel: 0.42 })).ok, true);
  await custom;

  assert.equal((await emit(master, 'visao:configurar', { ambientMode: 'invalido' })).ok, false);
  assert.equal((await emit(master, 'visao:configurar', { ambientLevel: 1.5 })).ok, false);
  assert.deepEqual(roomState.ambient, { mode: 'personalizado', level: 0.42 });
  master.close();
  player.close();
});
