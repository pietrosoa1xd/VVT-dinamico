'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { bodyHitTest, bodyImageRect } = require('../lib/token-render');

test('imagem vertical preserva proporção e não corta cabeça nem pés', () => {
  const rect = bodyImageRect(100, 400, 48);
  assert.deepEqual({ width: rect.width, height: rect.height }, { width: 12, height: 48 });
  assert.equal(rect.height, 48);
  assert.equal(rect.width / rect.height, 100 / 400);
});

test('imagem horizontal preserva proporção dentro do footprint', () => {
  const rect = bodyImageRect(400, 100, 48);
  assert.deepEqual({ width: rect.width, height: rect.height }, { width: 48, height: 12 });
  assert.equal(rect.width, 48);
  assert.equal(rect.width / rect.height, 400 / 100);
});

test('imagem quadrada ocupa o footprint inteiro', () => {
  const rect = bodyImageRect(256, 256, 64);
  assert.deepEqual({ width: rect.width, height: rect.height }, { width: 64, height: 64 });
});

test('nenhuma dimensão excede o footprint em escalas diferentes', () => {
  for (const footprint of [12, 24, 48, 96, 144]) {
    for (const [width, height] of [[1, 1000], [1000, 1], [16, 9], [9, 16], [300, 200]]) {
      const rect = bodyImageRect(width, height, footprint);
      assert.ok(rect.width <= footprint + 1e-9);
      assert.ok(rect.height <= footprint + 1e-9);
      assert.ok(Math.abs(Math.max(rect.width, rect.height) - footprint) < 1e-9);
      assert.ok(Math.abs(rect.width / rect.height - width / height) < 1e-9);
    }
  }
});

test('hit test de corpo inteiro usa a imagem desenhada, não o quadrado', () => {
  // 100x400 em footprint 48 => 12x48: o lado não faz parte do personagem.
  assert.equal(bodyHitTest(100, 400, 48, 0, 20), true);
  assert.equal(bodyHitTest(100, 400, 48, 0, 0), true);
  assert.equal(bodyHitTest(100, 400, 48, 10, 0), false);
  assert.equal(bodyHitTest(100, 400, 48, 0, 30), false);
  assert.equal(bodyHitTest(400, 100, 48, 20, 0), true);
  assert.equal(bodyHitTest(400, 100, 48, 0, 10), false);
});

test('dimensões inválidas são rejeitadas', () => {
  assert.throws(() => bodyImageRect(0, 10, 48), /inválid/u);
  assert.throws(() => bodyImageRect(10, Number.NaN, 48), /inválid/u);
  assert.throws(() => bodyImageRect(10, 10, 0), /inválid/u);
});
