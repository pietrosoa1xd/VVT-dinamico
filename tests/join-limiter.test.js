'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createJoinFailureLimiter } = require('../lib/join-limiter');

test('conta falhas por IP e uma entrada válida não consome o orçamento', () => {
  const clock = { now: 1_000 };
  const limiter = createJoinFailureLimiter({ maxFailures: 2, windowMs: 1000, now: () => clock.now });
  limiter.fail('a');
  // A successful entry never calls fail().
  assert.equal(limiter.blocked('a'), false);
  limiter.fail('a');
  assert.equal(limiter.blocked('a'), true);
  assert.equal(limiter.blocked('b'), false, 'outro IP tem orçamento próprio');
});

test('registros expiram e são limpos', () => {
  const clock = { now: 5_000 };
  const limiter = createJoinFailureLimiter({ maxFailures: 1, windowMs: 1000, now: () => clock.now });
  limiter.fail('a');
  assert.equal(limiter.blocked('a'), true);
  clock.now += 1001;
  assert.equal(limiter.blocked('a'), false);
  assert.equal(limiter.size(), 0);
});

test('limpeza evita acúmulo de IPs quando o mapa cresce', () => {
  const clock = { now: 10_000 };
  const limiter = createJoinFailureLimiter({ maxFailures: 5, windowMs: 100, now: () => clock.now, maxEntries: 2 });
  limiter.fail('a');
  limiter.fail('b');
  clock.now += 101;
  limiter.fail('c');
  assert.equal(limiter.size(), 1);
});
