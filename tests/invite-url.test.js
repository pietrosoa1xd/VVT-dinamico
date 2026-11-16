'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createInviteUrl } = require('../lib/invite-url');

test('convite público preserva parâmetros e fragmento existentes e usa o ID atual da sala', () => {
  const link = createInviteUrl(
    'https://mesa.trycloudflare.com',
    'http://192.168.1.20:3000/?sala=antiga&idioma=pt&modo=convidado#mesa',
    'NOVA1234',
  );
  const result = new URL(link);
  assert.equal(result.origin, 'https://mesa.trycloudflare.com');
  assert.equal(result.searchParams.get('sala'), 'NOVA1234');
  assert.equal(result.searchParams.get('idioma'), 'pt');
  assert.equal(result.searchParams.get('modo'), 'convidado');
  assert.equal(result.hash, '#mesa');
});

test('convite local usa o endereço selecionado e exige uma sala válida', () => {
  assert.equal(
    createInviteUrl('http://192.168.1.20:3000', 'http://localhost/?tema=claro', 'ABCD1234'),
    'http://192.168.1.20:3000/?tema=claro&sala=ABCD1234',
  );
  assert.throws(() => createInviteUrl('http://localhost', 'http://localhost/', ''), /ID da sala inválido/);
});
