'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { frameIndexAt, framesFitBudget, timelineFromDurations } = require('../lib/gif-animation');

test('timeline acumula durações e trata valores inválidos com o padrão', () => {
  const timeline = timelineFromDurations([100, 0, 250, -5]);
  assert.deepEqual(timeline.durations, [100, 100, 250, 100]);
  assert.deepEqual(timeline.starts, [0, 100, 200, 450]);
  assert.equal(timeline.totalMs, 550);
});

test('frameIndexAt mapeia o tempo, faz loop e aceita tempo negativo', () => {
  const timeline = timelineFromDurations([100, 50, 150]);
  assert.equal(frameIndexAt(timeline, 0), 0);
  assert.equal(frameIndexAt(timeline, 99), 0);
  assert.equal(frameIndexAt(timeline, 100), 1);
  assert.equal(frameIndexAt(timeline, 150), 2);
  assert.equal(frameIndexAt(timeline, 299), 2);
  assert.equal(frameIndexAt(timeline, 300), 0, 'reinicia o ciclo');
  assert.equal(frameIndexAt(timeline, 450), 2, 'loop com resto');
  assert.equal(frameIndexAt(timeline, -50), 2, 'tempo negativo volta ao fim do ciclo');
  assert.equal(frameIndexAt(null, 10), 0);
});

test('framesFitBudget limita quadros e bytes decodificados', () => {
  const limits = { maxBytes: 1024, maxFrames: 4 };
  assert.equal(framesFitBudget({ width: 4, height: 4, frameCount: 2, ...limits }), true);
  assert.equal(framesFitBudget({ width: 16, height: 16, frameCount: 2, ...limits }), false, '2048 bytes decodificados excedem 1024');
  assert.equal(framesFitBudget({ width: 4, height: 4, frameCount: 5, ...limits }), false);
  assert.equal(framesFitBudget({ width: 4, height: 4, frameCount: 0, ...limits }), false);
  assert.equal(framesFitBudget({ width: 0, height: 4, frameCount: 1, ...limits }), false);
  assert.equal(framesFitBudget({ width: 4, height: 4, frameCount: 1.5, ...limits }), false);
});
