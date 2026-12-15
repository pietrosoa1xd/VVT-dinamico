'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';

function waitForState(socket, predicate, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('sala:estado', handler);
      reject(new Error('estado não recebido'));
    }, timeout);
    const handler = (state) => {
      if (!predicate(state)) return;
      clearTimeout(timer);
      socket.off('sala:estado', handler);
      resolve(state);
    };
    socket.on('sala:estado', handler);
  });
}

test('Mestre cria, renomeia, reordena e apresenta mapas; jogador é bloqueado', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const room = server.rooms.get(created.roomId);
  assert.equal(room.maps.size, 1);
  const first = room.activeMapId;

  const second = await emit(master, 'mapa:criar', { name: 'Caverna' });
  assert.equal(second.ok, true);
  assert.equal(room.maps.size, 2);
  assert.equal((await emit(master, 'mapa:renomear', { mapId: second.mapId, name: 'Caverna Profunda' })).ok, true);
  assert.equal(room.maps.get(second.mapId).name, 'Caverna Profunda');
  assert.equal((await emit(master, 'mapa:reordenar', { mapId: second.mapId, direction: 'up' })).ok, true);
  assert.equal([...room.maps.values()].sort((left, right) => left.order - right.order)[0].id, second.mapId);
  assert.equal((await emit(master, 'mapa:ativar', { mapId: second.mapId })).ok, true);
  assert.equal(room.activeMapId, second.mapId);

  const { socket: player } = await joinRoom(server, created.roomId, 'Jogador');
  assert.equal((await emit(player, 'mapa:criar', { name: 'X' })).ok, false);
  assert.equal((await emit(player, 'mapa:ativar', { mapId: first })).ok, false);
  assert.equal((await emit(player, 'mapa:renomear', { mapId: first, name: 'Y' })).ok, false);
  assert.equal((await emit(player, 'mapa:excluir', { mapId: second.mapId })).ok, false);
  master.close();
  player.close();
});

test('cada mapa mantém fundo, grade, tokens, paredes, Fog e iluminação independentes', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const room = server.rooms.get(created.roomId);
  const first = room.activeMapId;

  await emit(master, 'fundo:definir', { dataUrl: PNG });
  await emit(master, 'mapa:grade', { gridSpacing: 72 });
  await emit(master, 'visao:configurar', { fogEnabled: true, mistEnabled: true, ambientMode: 'noite' });
  const tokenA = await emit(master, 'token:add', { name: 'A', x: 4, y: 4, color: '#aa0000' });
  await emit(master, 'paredes:adicionar', { x1: 1, y1: 1, x2: 5, y2: 1, thickness: 0.2 });

  const second = await emit(master, 'mapa:criar', { name: 'B' });
  await emit(master, 'mapa:ativar', { mapId: second.mapId });
  assert.equal(room.background, null);
  assert.equal(room.gridSpacing, 48);
  assert.equal(room.tokens.size, 0);
  assert.equal(room.walls.length, 0);
  assert.equal(room.fog.enabled, false);
  assert.equal(room.mistEnabled, false);
  assert.equal(room.ambient.mode, 'dia');
  const tokenB = await emit(master, 'token:add', { name: 'B', x: 9, y: 9, color: '#0000aa' });

  await emit(master, 'mapa:ativar', { mapId: first });
  assert.equal(room.background, PNG);
  assert.equal(room.gridSpacing, 72);
  assert.equal(room.tokens.has(tokenA.tokenId), true);
  assert.equal(room.tokens.has(tokenB.tokenId), false);
  assert.equal(room.walls.length, 1);
  assert.equal(room.fog.enabled, true);
  assert.equal(room.mistEnabled, true);
  assert.equal(room.ambient.mode, 'noite');

  // Repeated switching during one session must not leak state between maps.
  for (let index = 0; index < 5; index += 1) {
    await emit(master, 'mapa:ativar', { mapId: second.mapId });
    await emit(master, 'mapa:ativar', { mapId: first });
  }
  assert.equal(room.tokens.size, 1);
  assert.equal(room.tokens.has(tokenA.tokenId), true);
  assert.equal(room.walls.length, 1);
  master.close();
});

test('troca de mapa sincroniza participantes e deltas carregam mapId', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const room = server.rooms.get(created.roomId);
  const first = room.activeMapId;
  const second = await emit(master, 'mapa:criar', { name: 'B' });

  const { socket: player, result } = await joinRoom(server, created.roomId, 'Jogador');
  assert.equal(result.state.activeMapId, first);
  assert.deepEqual(result.state.maps.map((map) => map.name), ['Mapa 1', 'B']);

  const switched = waitForState(player, (state) => state.activeMapId === second.mapId);
  await emit(master, 'mapa:ativar', { mapId: second.mapId });
  assert.equal((await switched).activeMapId, second.mapId);

  // A movement delta is tagged with its map so a late delta from the previous
  // map can be discarded by the client.
  const token = await emit(master, 'token:add', { name: 'Andarilho', x: 3, y: 3, color: '#00aa00' });
  const delta = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('delta não recebido')), 2000);
    player.once('tokens:delta', (value) => { clearTimeout(timer); resolve(value); });
  });
  await emit(master, 'token:mover', { tokenId: token.tokenId, x: 6, y: 3 });
  assert.equal((await delta).mapId, second.mapId);

  // Reconnection/re-sync recovers the active map and its tokens.
  const resync = await emit(player, 'sala:sincronizar', {});
  assert.equal(resync.state.activeMapId, second.mapId);
  assert.equal(resync.state.tokens.some((item) => item.id === token.tokenId), true);
  master.close();
  player.close();
});

test('exclusão de mapa é segura e preserva assets compartilhados', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const room = server.rooms.get(created.roomId);
  const first = room.activeMapId;
  const second = await emit(master, 'mapa:criar', { name: 'B' });

  await emit(master, 'mapa:ativar', { mapId: second.mapId });
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  assert.equal(room.assets.size, 1);
  assert.equal((await emit(master, 'mapa:excluir', { mapId: second.mapId })).ok, true);
  assert.equal(room.maps.size, 1);
  assert.equal(room.activeMapId, first, 'excluir o ativo muda para o restante');
  assert.equal(room.assets.size, 0, 'asset exclusivo do mapa excluído é limpo');

  assert.equal((await emit(master, 'mapa:excluir', { mapId: first })).ok, false, 'último mapa é protegido');

  const third = await emit(master, 'mapa:criar', { name: 'C' });
  await emit(master, 'mapa:ativar', { mapId: third.mapId });
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  await emit(master, 'mapa:ativar', { mapId: first });
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  assert.equal(room.assets.size, 1, 'mesma imagem deduplicada');
  await emit(master, 'mapa:excluir', { mapId: third.mapId });
  assert.equal(room.assets.size, 1, 'asset ainda usado no mapa restante não é apagado');
  master.close();
});

test('ACM preserva vários mapas independentes e restaura o mapa ativo', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const room = server.rooms.get(created.roomId);
  const first = room.activeMapId;

  await emit(master, 'fundo:definir', { dataUrl: PNG });
  await emit(master, 'mapa:grade', { gridSpacing: 64 });
  const tokenA = await emit(master, 'token:add', { name: 'A', x: 4, y: 4, color: '#aa0000' });
  await emit(master, 'paredes:adicionar', { x1: 2, y1: 2, x2: 6, y2: 2, thickness: 0.3 });
  await emit(master, 'visao:configurar', { fogEnabled: true, ambientMode: 'entardecer' });

  const second = await emit(master, 'mapa:criar', { name: 'Caverna' });
  await emit(master, 'mapa:ativar', { mapId: second.mapId });
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  const tokenB = await emit(master, 'token:add', { name: 'B', x: 8, y: 8, color: '#0000aa' });
  await emit(master, 'visao:configurar', { fogEnabled: true, mistEnabled: true, ambientMode: 'noite' });
  await emit(master, 'mapa:ativar', { mapId: first });

  const archive = await server.exportAcm(master.id);
  await server.importAcm(master.id, archive);
  assert.equal(room.maps.size, 2);
  assert.equal(room.activeMapId, first);

  const byName = new Map([...room.maps.values()].map((map) => [map.name, map]));
  assert.equal(byName.has('Mapa 1'), true);
  assert.equal(byName.has('Caverna'), true);
  assert.equal(room.tokens.has(tokenA.tokenId), true);
  assert.equal(room.gridSpacing, 64);
  assert.equal(room.fog.enabled, true);
  assert.equal(room.ambient.mode, 'entardecer');
  assert.equal(room.walls.length, 1);

  await emit(master, 'mapa:ativar', { mapId: byName.get('Caverna').id });
  assert.equal(room.tokens.has(tokenB.tokenId), true);
  assert.equal(room.tokens.has(tokenA.tokenId), false);
  assert.equal(room.mistEnabled, true);
  assert.equal(room.ambient.mode, 'noite');
  assert.equal(room.walls.length, 0);
  master.close();
});

test('sala:expulsar remove tokens do participante em todos os mapas', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const room = server.rooms.get(created.roomId);
  const first = room.activeMapId;
  const { socket: player, result } = await joinRoom(server, created.roomId, 'Jogador');
  const firstToken = await emit(player, 'token:add', { name: 'A', x: 2, y: 2, color: '#aa0000' });
  const second = await emit(master, 'mapa:criar', { name: 'B' });
  await emit(master, 'mapa:ativar', { mapId: second.mapId });
  const secondToken = await emit(player, 'token:add', { name: 'B', x: 5, y: 5, color: '#0000aa' });
  assert.equal(room.tokens.has(secondToken.tokenId), true);

  await emit(master, 'sala:expulsar', { memberId: result.state.meuMemberId });
  assert.equal(room.tokens.size, 0, 'mapa ativo limpo');
  await emit(master, 'mapa:ativar', { mapId: first });
  assert.equal(room.tokens.has(firstToken.tokenId), false, 'outro mapa também limpo');
  assert.equal(room.tokens.size, 0);
  master.close();
});

test('exportar e importar um mapa individual preserva estado e não troca o apresentado', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const room = server.rooms.get(created.roomId);
  const first = room.activeMapId;
  const second = await emit(master, 'mapa:criar', { name: 'Caverna' });
  await emit(master, 'mapa:ativar', { mapId: second.mapId });
  await emit(master, 'mapa:grade', { gridSpacing: 96 });
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  const token = await emit(master, 'token:add', { name: 'Guardião', x: 6, y: 6, color: '#00aa00' });
  await emit(master, 'mapa:ativar', { mapId: first });

  // Exporting an inactive map must use its captured state.
  const archive = await server.exportMapAcm(master.id, second.mapId);
  const result = await server.importMapAcm(master.id, archive);
  assert.equal(result.maps.length, 1);
  assert.equal(room.maps.size, 3);
  assert.equal(room.activeMapId, first, 'importar não troca o mapa apresentado');
  const imported = room.maps.get(result.maps[0].id);
  assert.equal(imported.state.gridSpacing, 96);
  assert.equal(imported.state.background, PNG);
  assert.equal(imported.state.tokens.size, 1);
  const importedToken = [...imported.state.tokens.values()][0];
  assert.notEqual(importedToken.id, token.tokenId, 'ids de token são regenerados');

  // Importing the same archive again never collides ids or names.
  const again = await server.importMapAcm(master.id, archive);
  assert.equal(room.maps.size, 4);
  assert.equal(again.maps[0].name, 'Caverna (3)');
  const ids = [...room.maps.values()].flatMap((map) => [...map.state.tokens.keys()]);
  assert.equal(new Set(ids).size, ids.length);
  master.close();
});

test('token de personagem acompanha o mapa sem duplicar ou orfanar', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const room = server.rooms.get(created.roomId);
  const first = room.activeMapId;
  const character = await emit(master, 'personagem:criar', { name: 'Herói', visibility: 'public' });
  const placed = await emit(master, 'personagem:token', { characterId: character.characterId, action: 'place', x: 4, y: 4 });
  assert.equal(placed.ok, true);
  assert.equal(room.tokens.has(placed.tokenId), true);

  const second = await emit(master, 'mapa:criar', { name: 'B' });
  await emit(master, 'mapa:ativar', { mapId: second.mapId });
  const moved = await emit(master, 'personagem:token', { characterId: character.characterId, action: 'place', x: 6, y: 6 });
  assert.equal(moved.ok, true);
  assert.equal(room.tokens.has(moved.tokenId), true);
  await emit(master, 'mapa:ativar', { mapId: first });
  assert.equal(room.tokens.has(placed.tokenId), false, 'token antigo saiu do mapa A');
  assert.equal((await emit(master, 'personagem:token', { characterId: character.characterId, action: 'sync' })).ok, false,
    'sincronizar não atua em token de outro mapa');
  await emit(master, 'mapa:ativar', { mapId: second.mapId });
  assert.equal((await emit(master, 'personagem:token', { characterId: character.characterId, action: 'sync' })).ok, true);
  assert.equal((await emit(master, 'personagem:token', { characterId: character.characterId, action: 'remove' })).ok, true);
  assert.equal(room.characters.get(character.characterId).tokenId, null);
  assert.equal(room.tokens.size, 0);
  master.close();
});
