'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { connectionErrorLabel, transportName } = require('../lib/connection-status');

test('nome do transporte é traduzido para a interface', () => {
  assert.equal(transportName('websocket'), 'WebSocket');
  assert.equal(transportName('polling'), 'polling');
  assert.equal(transportName('outro'), null);
  assert.equal(transportName(undefined), null);
});

test('erros técnicos de conexão viram mensagens amigáveis', () => {
  assert.match(connectionErrorLabel(new Error('xhr poll error')), /Não foi possível conectar/u);
  assert.match(connectionErrorLabel(new Error('websocket error')), /Não foi possível conectar/u);
  assert.match(connectionErrorLabel(new Error('boom')), /Conexão interrompida/u);
  const invalid = Object.assign(new Error('Sessão inválida'), { data: { code: 'SESSION_INVALID' } });
  assert.match(connectionErrorLabel(invalid), /sessão expirou/u);
  const active = Object.assign(new Error('já conectada'), { data: { code: 'SESSION_ALREADY_ACTIVE' } });
  assert.match(connectionErrorLabel(active), /reconectando/u);
});

test('renderer não faz polling periódico de /api/status', () => {
  const source = readFileSync(join(__dirname, '..', 'public', 'renderer.js'), 'utf8');
  assert.doesNotMatch(source, /setInterval\(refreshConnection/u);
});
