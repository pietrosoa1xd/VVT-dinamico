'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { cellPoint, panBy, screenToWorld, visibleCellRange, worldToScreen, zoomAt } = require('../lib/board-camera');

test('transforma coordenadas do mapa para a tela após zoom e pan', () => {
  const camera = { x: 127, y: -64, zoom: 1.75 };
  const world = { x: 480, y: 912 };
  const screen = worldToScreen(world, camera);
  assert.deepEqual(screenToWorld(screen, camera), world);
});

test('zoom mantém o ponto sob o cursor no mesmo lugar da tela', () => {
  const camera = { x: 40, y: 95, zoom: 1 };
  const cursor = { x: 280, y: 190 };
  const before = screenToWorld(cursor, camera);
  const afterCamera = zoomAt(camera, cursor, 1.8);
  assert.ok(Math.abs(screenToWorld(cursor, afterCamera).x - before.x) < 1e-9);
  assert.ok(Math.abs(screenToWorld(cursor, afterCamera).y - before.y) < 1e-9);
  assert.equal(afterCamera.zoom, 1.8);
});

test('pan move a câmera sem alterar coordenadas do mundo', () => {
  const camera = { x: 20, y: 35, zoom: 1.25 };
  const point = { x: 200, y: 100 };
  const after = panBy(camera, 45, -20);
  assert.deepEqual(after, { x: 65, y: 15, zoom: 1.25 });
  assert.deepEqual(worldToScreen(point, after), { x: 315, y: 140 });
});

test('câmera limita zoom e posições livres ou alinhadas à grade', () => {
  const tooFar = zoomAt({ x: 0, y: 0, zoom: 3.5 }, { x: 10, y: 10 }, 100);
  const tooNear = zoomAt({ x: 0, y: 0, zoom: 0.25 }, { x: 10, y: 10 }, 0.001);
  assert.equal(tooFar.zoom, 3.5);
  assert.equal(tooNear.zoom, 0.25);
  assert.deepEqual(cellPoint({ x: 4.37, y: 7.66 }), { x: 4.37, y: 7.66 });
  assert.deepEqual(cellPoint({ x: 4.37, y: 7.66 }, true), { x: 4, y: 8 });
  assert.deepEqual(cellPoint({ x: -2, y: 203 }), { x: 0, y: 200 });
  assert.deepEqual(cellPoint({ x: 0, y: 200 }, false, 3), { x: 0.64, y: 199.36 });
  assert.deepEqual(cellPoint({ x: 0, y: 200 }, true, 3), { x: 1, y: 199 });
});

test('cálculo da grade visível respeita viewport, câmera e limites do mapa', () => {
  const range = visibleCellRange({ x: 0, y: 0, zoom: 1 }, { width: 480, height: 240 });
  assert.deepEqual(range, { left: 0, top: 0, right: 10, bottom: 5 });
});
