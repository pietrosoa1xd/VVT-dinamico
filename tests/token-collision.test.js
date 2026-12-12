'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { tokensOverlap } = require('../lib/token-collision');

test('footprints of equal tokens allow touching edges but detect overlap', () => {
  const first = { x: 2, y: 2, size: 1, collision: true };
  assert.equal(tokensOverlap(first, { x: 3, y: 2, size: 1, collision: true }), false);
  assert.equal(tokensOverlap(first, { x: 2.99, y: 2, size: 1, collision: true }), true);
  assert.equal(tokensOverlap(first, { x: 2.5, y: 2.5, size: 1, collision: true }), true);
});

test('footprints use each token size and every token is solid', () => {
  const large = { x: 4, y: 8, size: 2, collision: true };
  assert.equal(tokensOverlap(large, { x: 5.49, y: 8, size: 1, collision: true }), true);
  assert.equal(tokensOverlap(large, { x: 5.5, y: 8, size: 1, collision: true }), false);
  assert.equal(tokensOverlap(large, { x: 4.5, y: 8, size: 1, collision: false }), true,
    'a propriedade antiga não desabilita a colisão física');
});
