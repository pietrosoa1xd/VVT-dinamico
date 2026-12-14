'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { clientIpFrom, forwardedIp, isLoopback, normalizeIp } = require('../lib/client-ip');

test('peer externo ignora cabeçalhos forjados', () => {
  assert.equal(clientIpFrom({
    peer: '203.0.113.9',
    headers: { 'x-forwarded-for': '1.2.3.4', 'cf-connecting-ip': '5.6.7.8' },
  }), '203.0.113.9');
});

test('peer loopback confia nos cabeçalhos do túnel local', () => {
  assert.equal(clientIpFrom({ peer: '127.0.0.1', headers: { 'cf-connecting-ip': '198.51.100.7' } }), '198.51.100.7');
  assert.equal(clientIpFrom({ peer: '::1', headers: { 'x-forwarded-for': '198.51.100.8' } }), '198.51.100.8');
});

test('x-forwarded-for com múltiplos endereços usa o hop mais próximo válido', () => {
  assert.equal(forwardedIp('198.51.100.1, 203.0.113.5, 192.0.2.9'), '192.0.2.9');
  assert.equal(forwardedIp('198.51.100.1, inválido, 192.0.2.9'), '192.0.2.9');
  assert.equal(forwardedIp('invalido'), null);
});

test('cabeçalhos ausentes ou inválidos caem no peer observado', () => {
  assert.equal(clientIpFrom({ peer: '127.0.0.1', headers: {} }), '127.0.0.1');
  assert.equal(clientIpFrom({
    peer: '127.0.0.1', headers: { 'cf-connecting-ip': 'nope', 'x-forwarded-for': '' },
  }), '127.0.0.1');
  assert.equal(clientIpFrom({}), 'unknown');
});

test('normaliza IPv4, IPv6, porta e IPv4 mapeado em IPv6', () => {
  assert.equal(normalizeIp('::ffff:10.0.0.1'), '10.0.0.1');
  assert.equal(normalizeIp('[::1]:4567'), '::1');
  assert.equal(normalizeIp('192.0.2.5:1234'), '192.0.2.5');
  assert.equal(normalizeIp('2001:db8::1'), '2001:db8::1');
  assert.equal(normalizeIp(''), null);
  assert.equal(normalizeIp('não-é-ip'), null);
  assert.equal(isLoopback('::ffff:127.0.0.1'), true);
  assert.equal(isLoopback('::1'), true);
  assert.equal(isLoopback('203.0.113.9'), false);
});
