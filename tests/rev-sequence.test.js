'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { acceptSnapshot, buffer, classify, drain } = require('../lib/rev-sequence');

test('classifica delta como aplicável, obsoleto ou lacuna', () => {
  assert.equal(classify(1, null), 'apply');
  assert.equal(classify(11, 10), 'apply');
  assert.equal(classify(10, 10), 'ignore');
  assert.equal(classify(9, 10), 'ignore');
  assert.equal(classify(13, 10), 'gap');
  assert.equal(classify('13', 10), 'ignore');
});

test('snapshot antigo é recusado e snapshot da mesma revisão é aceito', () => {
  assert.equal(acceptSnapshot(9, 10), false);
  assert.equal(acceptSnapshot(10, 10), true);
  assert.equal(acceptSnapshot(11, 10), true);
  assert.equal(acceptSnapshot(5, null), true);
});

test('deltas fora de ordem são drenados em sequência e param na lacuna', () => {
  const buffered = new Map();
  buffer(buffered, { rev: 12 });
  buffer(buffered, { rev: 11 });
  buffer(buffered, { rev: 14 });
  const applied = [];
  const rev = drain(buffered, 10, (delta) => applied.push(delta.rev));
  assert.equal(rev, 12);
  assert.deepEqual(applied, [11, 12]);
  assert.deepEqual([...buffered.keys()], [14]);
});

test('snapshot e deltas concorrentes convergem sem aplicar revisão antiga', () => {
  const buffered = new Map();
  buffer(buffered, { rev: 21 });
  buffer(buffered, { rev: 22 });
  // A snapshot at rev 20 arrives after the deltas; it is accepted and the
  // buffered deltas continue from it.
  assert.equal(acceptSnapshot(20, 19), true);
  const applied = [];
  const rev = drain(buffered, 20, (delta) => applied.push(delta.rev));
  assert.equal(rev, 22);
  assert.deepEqual(applied, [21, 22]);
  // A late snapshot at rev 18 must not roll the state back.
  assert.equal(acceptSnapshot(18, rev), false);
});
