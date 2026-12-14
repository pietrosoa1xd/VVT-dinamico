'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMetrics } = require('../lib/metrics');

test('agrega snapshots, deltas e movimentos sem guardar conteúdo', () => {
  const metrics = createMetrics({ percentileMinSamples: 3 });
  metrics.snapshot({ bytes: 1000, durationMs: 4, tokens: 2, characters: 1, fog: true, messages: false });
  metrics.snapshot({ bytes: 2000, durationMs: 6, tokens: 3, characters: 1, fog: false, messages: true });
  metrics.delta({ bytes: 120, durationMs: 1, tokens: 1, rev: 5 });
  metrics.delta({ bytes: 180, durationMs: 2, tokens: 2, rev: 6 });
  metrics.delta({ bytes: 150, durationMs: 3, tokens: 1, rev: 7 });
  metrics.movement({ accepted: true, durationMs: 2 });
  metrics.movement({ accepted: false, durationMs: 4 });
  metrics.sync();
  metrics.transportFailure();
  const summary = metrics.summary();
  assert.equal(summary.snapshots.count, 2);
  assert.equal(summary.snapshots.avgBytes, 1500);
  assert.equal(summary.snapshots.last.tokens, 3);
  assert.equal(summary.deltas.count, 3);
  assert.equal(summary.deltas.minBytes, 120);
  assert.equal(summary.deltas.maxBytes, 180);
  assert.equal(summary.deltas.lastRev, 7);
  assert.equal(summary.movements.accepted, 1);
  assert.equal(summary.movements.rejected, 1);
  assert.equal(summary.syncs, 1);
  assert.equal(summary.transportFailures, 1);
  assert.equal(summary.deltas.p95DurationMs, 3);
});

test('percentis só aparecem com amostras suficientes', () => {
  const metrics = createMetrics({ percentileMinSamples: 20 });
  for (let index = 0; index < 19; index += 1) metrics.delta({ bytes: 100, durationMs: index });
  const partial = metrics.summary();
  assert.equal(partial.deltas.p95DurationMs, null);
  assert.equal(partial.deltas.p99DurationMs, null);
  metrics.delta({ bytes: 100, durationMs: 19 });
  const complete = metrics.summary();
  assert.equal(typeof complete.deltas.p95DurationMs, 'number');
  assert.equal(typeof complete.deltas.p99DurationMs, 'number');
});

test('estado do túnel é resumido sem URL e o resumo é serializável', () => {
  const metrics = createMetrics();
  metrics.tunnel({ provider: 'cloudflared', status: 'degraded', consecutiveFailures: 2, urlChangedAt: 10, restartAttempts: 1 });
  const summary = metrics.summary();
  assert.equal(summary.tunnel.provider, 'cloudflared');
  assert.equal(summary.tunnel.consecutiveFailures, 2);
  assert.equal(Object.hasOwn(summary.tunnel, 'url'), false);
  assert.doesNotMatch(JSON.stringify(summary), /Infinity|NaN/u);
});
