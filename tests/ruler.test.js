'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatDistance, measure, rulerPoint } = require('../lib/ruler');

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} não está próximo de ${expected}`);
}

test('régua mede distâncias horizontais e verticais em células', () => {
  const horizontal = measure({ x: 0, y: 0 }, { x: 144, y: 0 });
  assert.deepEqual({ dx: horizontal.dx, dy: horizontal.dy }, { dx: 144, dy: 0 });
  close(horizontal.cells, 3);
  close(horizontal.squares, 3);
  const vertical = measure({ x: 24, y: 24 }, { x: 24, y: 120 });
  close(vertical.cells, 2);
  close(vertical.squares, 2);
});

test('régua mede diagonais e conta as casas percorridas', () => {
  const diagonal = measure({ x: 0, y: 0 }, { x: 144, y: 192 });
  close(diagonal.cells, 5);
  close(diagonal.squares, 4);
  assert.equal(diagonal.world, 240);
  assert.equal(formatDistance(diagonal, { showSquares: true }), '5 células · 4 casas');
});

test('régua acompanha o tamanho atual do grid', () => {
  const at48 = measure({ x: 0, y: 0 }, { x: 240, y: 0 }, { cellSize: 48 });
  const at96 = measure({ x: 0, y: 0 }, { x: 240, y: 0 }, { cellSize: 96 });
  close(at48.cells, 5);
  close(at96.cells, 2.5);
  close(at96.squares, 2.5);
});

test('régua converte células para a unidade de jogo configurada', () => {
  const distance = measure({ x: 0, y: 0 }, { x: 96, y: 0 }, { cellSize: 48, unitPerCell: 1.5 });
  close(distance.cells, 2);
  close(distance.units, 3);
  assert.equal(formatDistance(distance, { unitLabel: 'm' }), '2 células · 3 m');
  assert.equal(formatDistance(distance), '2 células · 3 m');
  const withoutUnit = measure({ x: 0, y: 0 }, { x: 48, y: 0 });
  assert.equal(formatDistance(withoutUnit), '1 célula');
});

test('régua ignora pontos inválidos e tamanho de célula inválido', () => {
  assert.equal(measure(null, { x: 0, y: 0 }), null);
  assert.equal(measure({ x: 0, y: 0 }, { x: Number.NaN, y: 0 }), null);
  assert.equal(measure({ x: 0, y: 0 }, { x: 10, y: 10 }, { cellSize: 0 }), null);
});

test('régua encaixa no centro da célula com snap e aceita pontos livres sem snap', () => {
  assert.deepEqual(rulerPoint({ x: 10, y: 10 }, { snapToGrid: true, cellSize: 48 }), { x: 24, y: 24 });
  assert.deepEqual(rulerPoint({ x: 49, y: 100 }, { snapToGrid: true, cellSize: 48 }), { x: 72, y: 120 });
  assert.deepEqual(rulerPoint({ x: 10.5, y: 20.25 }, { snapToGrid: false, cellSize: 48 }), { x: 10.5, y: 20.25 });
  assert.equal(rulerPoint(null, { snapToGrid: true }), null);
});

test('régua é independente do zoom e do pan da câmera', () => {
  const from = { x: 100, y: 200 };
  const to = { x: 340, y: 440 };
  const base = measure(from, to);
  for (const zoom of [0.08, 0.5, 1, 3.5]) {
    for (const pan of [{ x: 0, y: 0 }, { x: -320, y: 145 }]) {
      // Screen positions differ, but converting back to world yields the same
      // distance: the ruler lives in world coordinates, not screen pixels.
      const toScreen = (point) => ({ x: point.x * zoom + pan.x, y: point.y * zoom + pan.y });
      const toWorld = (point) => ({ x: (point.x - pan.x) / zoom, y: (point.y - pan.y) / zoom });
      const measured = measure(toWorld(toScreen(from)), toWorld(toScreen(to)));
      close(measured.cells, base.cells);
      close(measured.squares, base.squares);
    }
  }
});
