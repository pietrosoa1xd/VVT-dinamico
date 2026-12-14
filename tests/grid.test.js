'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');
const {
  CELL_SIZE, MAX_GRID_SPACING, MIN_GRID_SPACING, cameraLimits, cellPoint, fullMapSize,
  screenToWorld, visibleGridRange, worldToScreen,
} = require('../lib/board-camera');

test('Mestre altera o espaçamento da grade e todos recebem; jogador não pode', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  assert.equal(result.state.gridSpacing, CELL_SIZE);
  assert.equal(server.rooms.get(room.roomId).gridSpacing, CELL_SIZE);

  const denied = await emit(player, 'mapa:grade', { gridSpacing: 64 });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /Apenas o Mestre/u);

  const synced = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('novo espaçamento não sincronizado')), 2000);
    const handler = (state) => {
      if (state.gridSpacing !== 64) return;
      clearTimeout(timer);
      player.off('sala:estado', handler);
      resolve(state);
    };
    player.on('sala:estado', handler);
  });
  const changed = await emit(master, 'mapa:grade', { gridSpacing: 64 });
  assert.deepEqual({ ok: changed.ok, gridSpacing: changed.gridSpacing }, { ok: true, gridSpacing: 64 });
  assert.equal(server.rooms.get(room.roomId).gridSpacing, 64);
  assert.equal((await synced).gridSpacing, 64);

  for (const gridSpacing of [MIN_GRID_SPACING - 1, MAX_GRID_SPACING + 1, 48.5, '48', null]) {
    const invalid = await emit(master, 'mapa:grade', { gridSpacing });
    assert.equal(invalid.ok, false, `espaçamento ${gridSpacing} deveria ser rejeitado`);
  }
  master.close();
  player.close();
});

test('mudar o espaçamento não move tokens, paredes nem a unidade de coordenadas', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const token = await emit(master, 'token:add', { name: 'Mira', x: 5.25, y: 6.5, color: '#aa55cc' });
  const wall = await emit(master, 'paredes:adicionar', { x1: 2, y1: 3, x2: 8, y2: 3, thickness: 0.2 });
  const stored = server.rooms.get(room.roomId);
  const before = {
    token: { x: stored.tokens.get(token.tokenId).x, y: stored.tokens.get(token.tokenId).y },
    wall: { x1: stored.walls.find((item) => item.id === wall.wallId).x1, x2: stored.walls.find((item) => item.id === wall.wallId).x2 },
  };
  assert.equal((await emit(master, 'mapa:grade', { gridSpacing: 120 })).ok, true);
  const after = server.rooms.get(room.roomId);
  assert.deepEqual({
    token: { x: after.tokens.get(token.tokenId).x, y: after.tokens.get(token.tokenId).y },
    wall: { x1: after.walls.find((item) => item.id === wall.wallId).x1, x2: after.walls.find((item) => item.id === wall.wallId).x2 },
  }, before);
  // Snap and collisions still use the fixed 48-unit world cell.
  assert.deepEqual(cellPoint({ x: 3.45, y: 4.78 }, true), { x: 3, y: 5 });
  assert.equal(CELL_SIZE, 48);
  master.close();
});

test('espaçamento da grade e token grande persistem no ACM', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'mapa:grade', { gridSpacing: 96 });
  await emit(master, 'token:add', { name: 'Grande', x: 10, y: 10, size: 10, color: '#aa55cc' });
  const archive = await server.exportAcm(master.id);
  const { parseAcm } = require('../lib/acm');
  const restored = parseAcm(archive);
  assert.equal(restored.cellSize, 96, 'o campo ACM cellSize guarda o espaçamento visual');
  assert.equal(restored.tokens[0].size, 10);
  assert.equal(server.rooms.get(room.roomId).gridSpacing, 96);
  master.close();
});

test('espaçamento só muda as linhas: mapa, câmera e coordenadas ficam iguais', () => {
  const map = fullMapSize();
  const viewport = { width: 1280, height: 720 };
  const camera = { x: -120, y: -80, zoom: 0.6 };
  const dense = visibleGridRange(camera, viewport, map, 24);
  const sparse = visibleGridRange(camera, viewport, map, 96);
  assert.ok(dense.right - dense.left > sparse.right - sparse.left, 'menor espaçamento desenha mais linhas');
  const limits = cameraLimits(map, viewport);
  assert.equal(limits.minZoom, Math.min(viewport.width / (201 * CELL_SIZE), viewport.height / (201 * CELL_SIZE)));
  const screen = worldToScreen({ x: 100, y: 50 }, camera);
  assert.deepEqual(screenToWorld(screen, camera), { x: 100, y: 50 });
  assert.deepEqual(cellPoint({ x: 10.49, y: 5.51 }, true), { x: 10, y: 6 });
});
