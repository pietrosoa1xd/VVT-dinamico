'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { INITIAL_ACK_TIMEOUT_MS, MAX_JOIN_WAIT_MS, retryDelay } = require('../lib/join-policy');

test('ACK lento com socket conectado estende a espera em vez de repetir na hora', () => {
  assert.equal(retryDelay({ errorCode: 'ACK_TIMEOUT', socketConnected: true, elapsedMs: 0 }), 15_000);
  assert.equal(retryDelay({ errorCode: 'ACK_TIMEOUT', socketConnected: false, elapsedMs: 0 }), 1_000);
});

test('prazo máximo encerra as tentativas', () => {
  assert.equal(retryDelay({ errorCode: 'ACK_TIMEOUT', socketConnected: true, elapsedMs: MAX_JOIN_WAIT_MS }), null);
  assert.equal(retryDelay({ errorCode: 'ACK_TIMEOUT', socketConnected: true, elapsedMs: MAX_JOIN_WAIT_MS - 100 }), 100);
});

test('resposta pendente do servidor espera e tenta de novo sem reenviar binários', () => {
  assert.equal(retryDelay({ errorCode: 'PENDING', elapsedMs: 0 }), 500);
  assert.equal(retryDelay({ errorCode: 'SESSION_ALREADY_ACTIVE', elapsedMs: 0 }), 1_000);
});

test('erro real não gera repetição automática', () => {
  assert.equal(retryDelay({ errorCode: null, elapsedMs: 0 }), null);
  assert.equal(retryDelay({ errorCode: 'SALA_NAO_ENCONTRADA', elapsedMs: 0 }), null);
});

test('timeout inicial de referência é 30 s', () => {
  assert.equal(INITIAL_ACK_TIMEOUT_MS, 30_000);
});
