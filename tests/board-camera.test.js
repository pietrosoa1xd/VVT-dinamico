'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CELL_SIZE, GRID_SIDE, MAX_ZOOM, cameraLimits, cellPoint, centerMapInViewport,
  fitZoomForViewport, fullMapSize, mapSizeForImage, mapWorldSize, panBy,
  screenToWorld, visibleCellRange, visibleGridRange, worldToScreen, zoomAt,
} = require('../lib/board-camera');

const VIEWPORT = { width: 1280, height: 720 };

function assertClose(actual, expected, epsilon = 1e-9) {
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} não está próximo de ${expected}`);
}

function assertAspect(map, imageWidth, imageHeight) {
  assertClose(map.width / map.height, imageWidth / imageHeight);
  assertClose(Math.max(map.width, map.height), GRID_SIDE);
}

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

test('zoom centrado no cursor respeita o mínimo dinâmico da viewport', () => {
  const map = mapSizeForImage(1920, 1080);
  const limits = cameraLimits(map, VIEWPORT);
  const camera = centerMapInViewport(map, VIEWPORT, limits.minZoom);
  const cursor = { x: 1000, y: 150 };
  const before = screenToWorld(cursor, camera);
  const after = zoomAt(camera, cursor, 0.01, limits);
  assert.equal(after.zoom, limits.minZoom);
  assertClose(screenToWorld(cursor, after).x, before.x);
  assertClose(screenToWorld(cursor, after).y, before.y);
});

test('pan move a câmera sem alterar coordenadas do mundo', () => {
  const camera = { x: 20, y: 35, zoom: 1.25 };
  const point = { x: 200, y: 100 };
  const after = panBy(camera, 45, -20);
  assert.deepEqual(after, { x: 65, y: 15, zoom: 1.25 });
  assert.deepEqual(worldToScreen(point, after), { x: 315, y: 140 });
});

test('pan desloca a tela igualmente em qualquer nível de zoom', () => {
  const point = { x: 37.5, y: 81.25 };
  for (const zoom of [0.08, 0.5, 1, MAX_ZOOM]) {
    const camera = { x: -120, y: 64, zoom };
    const before = worldToScreen(point, camera);
    const after = worldToScreen(point, panBy(camera, 33, -19));
    assert.deepEqual({ x: after.x - before.x, y: after.y - before.y }, { x: 33, y: -19 });
  }
});

test('câmera limita zoom e posições livres ou alinhadas à grade', () => {
  const tooFar = zoomAt({ x: 0, y: 0, zoom: 3.5 }, { x: 10, y: 10 }, 100);
  const tooNear = zoomAt({ x: 0, y: 0, zoom: 0.25 }, { x: 10, y: 10 }, 0.001);
  assert.equal(tooFar.zoom, 3.5);
  assert.equal(tooNear.zoom, 0.25);
  assert.deepEqual(cellPoint({ x: 4.37, y: 7.66 }), { x: 4.37, y: 7.66 });
  assert.deepEqual(cellPoint({ x: 4.37, y: 7.66 }, true), { x: 4, y: 8 });
  assert.deepEqual(cellPoint({ x: -2, y: 203 }), { x: 0, y: 200 });
  assert.deepEqual(cellPoint({ x: 0, y: 200 }, false, 3), { x: 1, y: 199 });
  assert.deepEqual(cellPoint({ x: 0, y: 200 }, true, 3), { x: 1, y: 199 });
  // A 50-cell token still fits inside the 201-cell world.
  assert.deepEqual(cellPoint({ x: 0, y: 200 }, true, 50), { x: 25, y: 175 });
});

test('mapa quadrado mantém a grade histórica de 201 x 201', () => {
  assert.deepEqual(fullMapSize(), { width: 201, height: 201 });
  assert.deepEqual(mapSizeForImage(1024, 1024), { width: 201, height: 201 });
});

test('mapa horizontal preserva a proporção da imagem', () => {
  const map = mapSizeForImage(1920, 1080);
  assert.equal(map.width, 201);
  assertClose(map.height, 113.0625);
  assertAspect(map, 1920, 1080);
  assert.deepEqual(mapWorldSize(map), { width: 201 * CELL_SIZE, height: map.height * CELL_SIZE });
});

test('mapa vertical preserva a proporção da imagem', () => {
  const map = mapSizeForImage(1080, 1920);
  assertClose(map.width, 113.0625);
  assert.equal(map.height, 201);
  assertAspect(map, 1080, 1920);
});

test('proporções diferentes usam o lado maior e nunca deformam a imagem', () => {
  for (const [width, height] of [[1024, 768], [1600, 900], [800, 1200], [4000, 1000], [300, 100]]) {
    assertAspect(mapSizeForImage(width, height), width, height);
  }
  assert.deepEqual(mapSizeForImage(0, 500), fullMapSize());
  assert.deepEqual(mapSizeForImage(Number.NaN, 500), fullMapSize());
});

test('zoom mínimo mostra o mapa inteiro e é justo com a viewport', () => {
  for (const [imageWidth, imageHeight] of [[1920, 1080], [1080, 1920], [1024, 1024]]) {
    const map = mapSizeForImage(imageWidth, imageHeight);
    const world = mapWorldSize(map);
    const limits = cameraLimits(map, VIEWPORT);
    assert.ok(world.width * limits.minZoom <= VIEWPORT.width + 1e-9);
    assert.ok(world.height * limits.minZoom <= VIEWPORT.height + 1e-9);
    const fillsWidth = Math.abs(world.width * limits.minZoom - VIEWPORT.width) < 1e-9;
    const fillsHeight = Math.abs(world.height * limits.minZoom - VIEWPORT.height) < 1e-9;
    assert.ok(fillsWidth || fillsHeight, 'o mapa deve preencher ao menos um eixo no zoom mínimo');
    assert.equal(limits.minZoom, fitZoomForViewport(map, VIEWPORT));
  }
});

test('zoom mínimo acompanha o tamanho da viewport e do mapa', () => {
  const wide = mapSizeForImage(1920, 1080);
  const tall = mapSizeForImage(1080, 1920);
  const smallViewport = cameraLimits(wide, { width: 640, height: 480 }).minZoom;
  const largeViewport = cameraLimits(wide, { width: 1920, height: 1080 }).minZoom;
  assert.ok(largeViewport > smallViewport);
  // A wide viewport is limited by the tall map's height, so that map needs a
  // smaller zoom to fit entirely.
  assert.ok(cameraLimits(wide, VIEWPORT).minZoom > cameraLimits(tall, VIEWPORT).minZoom);
  assert.equal(cameraLimits(wide, VIEWPORT).maxZoom, MAX_ZOOM);
});

test('redimensionar a viewport atualiza os limites sem mudar o mundo', () => {
  const map = mapSizeForImage(1600, 900);
  const before = cameraLimits(map, { width: 800, height: 600 });
  const after = cameraLimits(map, { width: 1600, height: 1200 });
  assert.ok(after.minZoom > before.minZoom);
  const worldPoint = { x: 320, y: 180 };
  for (const zoom of [before.minZoom, after.minZoom]) {
    const screen = worldToScreen(worldPoint, { x: 0, y: 0, zoom });
    assert.deepEqual(screen, { x: worldPoint.x * zoom, y: worldPoint.y * zoom });
  }
});

test('mapa centralizado fica dentro da viewport no zoom mínimo', () => {
  const map = mapSizeForImage(1920, 1080);
  const limits = cameraLimits(map, VIEWPORT);
  const camera = centerMapInViewport(map, VIEWPORT, limits.minZoom);
  const world = mapWorldSize(map);
  const topLeft = worldToScreen({ x: 0, y: 0 }, camera);
  const bottomRight = worldToScreen({ x: world.width, y: world.height }, camera);
  assert.ok(topLeft.x >= -1e-6 && topLeft.y >= -1e-6);
  assert.ok(bottomRight.x <= VIEWPORT.width + 1e-6);
  assert.ok(bottomRight.y <= VIEWPORT.height + 1e-6);
});

test('cálculo da grade visível respeita viewport, câmera e limites do mapa', () => {
  const range = visibleCellRange({ x: 0, y: 0, zoom: 1 }, { width: 480, height: 240 });
  assert.deepEqual(range, { left: 0, top: 0, right: 10, bottom: 5 });
});

test('grade é limitada à área real do mapa e acompanha o zoom', () => {
  const map = mapSizeForImage(1920, 1080);
  for (const [zoom, x, y] of [[0.08, -300, -200], [0.5, -120, -80], [1, 0, 0]]) {
    const range = visibleGridRange({ x, y, zoom }, VIEWPORT, map);
    assert.ok(range.left >= 0 && range.top >= 0);
    assert.ok(range.right <= Math.floor(map.width));
    assert.ok(range.bottom <= Math.floor(map.height));
    assert.ok(range.left <= range.right && range.top <= range.bottom);
  }
  const full = visibleGridRange({ x: 0, y: 0, zoom: 1 }, { width: 100000, height: 100000 }, map);
  assert.equal(full.right, Math.floor(map.width));
  assert.equal(full.bottom, Math.floor(map.height));
  const legacy = visibleCellRange({ x: 0, y: 0, zoom: 1 }, { width: 100000, height: 100000 });
  assert.equal(legacy.right, GRID_SIDE);
  assert.equal(legacy.bottom, GRID_SIDE);
});

test('espaçamento visual muda só a quantidade de linhas, não o mundo', () => {
  const map = fullMapSize();
  const viewport = { width: 100000, height: 100000 };
  const at96 = visibleGridRange({ x: 0, y: 0, zoom: 1 }, viewport, map, 96);
  const at24 = visibleGridRange({ x: 0, y: 0, zoom: 1 }, viewport, map, 24);
  assert.equal(at96.right, Math.floor(GRID_SIDE * CELL_SIZE / 96));
  assert.equal(at24.right, Math.floor(GRID_SIDE * CELL_SIZE / 24));
  assert.ok(at24.right > at96.right);
  assert.deepEqual(mapWorldSize(map), { width: GRID_SIDE * CELL_SIZE, height: GRID_SIDE * CELL_SIZE });
  assert.equal(cameraLimits(map, VIEWPORT).minZoom,
    Math.min(VIEWPORT.width / (GRID_SIDE * CELL_SIZE), VIEWPORT.height / (GRID_SIDE * CELL_SIZE)));
});

test('tokens usam o mesmo espaço de coordenadas do mapa em qualquer zoom', () => {
  const token = { x: 10, y: 5 };
  const center = { x: (token.x + 0.5) * CELL_SIZE, y: (token.y + 0.5) * CELL_SIZE };
  for (const zoom of [0.08, 0.25, 1, 3.5]) {
    const camera = { x: -73, y: 41, zoom };
    const origin = worldToScreen({ x: 0, y: 0 }, camera);
    const screen = worldToScreen(center, camera);
    assertClose(screen.x - origin.x, center.x * zoom);
    assertClose(screen.y - origin.y, center.y * zoom);
    const roundTrip = screenToWorld(screen, camera);
    assertClose(roundTrip.x, center.x);
    assertClose(roundTrip.y, center.y);
  }
});

test('token com snap fica no centro da célula e o movimento livre preserva frações', () => {
  const snapped = cellPoint({ x: 10.49, y: 5.51 }, true);
  assert.deepEqual(snapped, { x: 10, y: 6 });
  assert.deepEqual({ x: (snapped.x + 0.5) * CELL_SIZE, y: (snapped.y + 0.5) * CELL_SIZE }, { x: 10.5 * CELL_SIZE, y: 6.5 * CELL_SIZE });
  assert.deepEqual(cellPoint({ x: 10.49, y: 5.51 }, false), { x: 10.49, y: 5.51 });
});
