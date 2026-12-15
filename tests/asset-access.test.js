'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  assetIdFor, dataUrlFromBytes, parseDataUrl, signAssetToken, verifyAssetToken,
} = require('../lib/asset-access');
const { GIF, gifBytes } = require('./gif-fixture');

const SECRET = crypto.randomBytes(32);
const TOKEN = { roomId: 'ABCDEF', assetId: 'a'.repeat(64), memberId: 'b'.repeat(16) };

test('assinatura de asset é estável e vinculada a sala, asset e membro', () => {
  const token = signAssetToken({ secret: SECRET, ...TOKEN });
  assert.equal(token, signAssetToken({ secret: SECRET, ...TOKEN }));
  assert.equal(verifyAssetToken({ secret: SECRET, ...TOKEN, token }), true);
  assert.equal(verifyAssetToken({ secret: SECRET, ...TOKEN, memberId: 'c'.repeat(16), token }), false);
  assert.equal(verifyAssetToken({ secret: SECRET, ...TOKEN, assetId: 'd'.repeat(64), token }), false);
  assert.equal(verifyAssetToken({ secret: crypto.randomBytes(32), ...TOKEN, token }), false);
  assert.equal(verifyAssetToken({ secret: SECRET, ...TOKEN, token: 'curto' }), false);
});

test('data URL válida é separada em MIME e bytes; inválida é rejeitada', () => {
  const bytes = Buffer.from([1, 2, 3, 4]);
  const parsed = parseDataUrl(dataUrlFromBytes('image/png', bytes));
  assert.equal(parsed.mime, 'image/png');
  assert.deepEqual(parsed.bytes, bytes);
  const parsedGif = parseDataUrl(GIF);
  assert.equal(parsedGif.mime, 'image/gif');
  assert.deepEqual(parsedGif.bytes, gifBytes());
  assert.equal(parseDataUrl('data:text/html;base64,AAAA'), null);
  assert.equal(parseDataUrl('http://exemplo/imagem.png'), null);
  assert.equal(parseDataUrl(null), null);
});

test('hash identifica o conteúdo e deduplica bytes iguais', () => {
  const first = Buffer.from('imagem');
  const second = Buffer.from('imagem');
  assert.equal(assetIdFor(first), assetIdFor(second));
  assert.notEqual(assetIdFor(first), assetIdFor(Buffer.from('outra')));
  assert.match(assetIdFor(first), /^[a-f0-9]{64}$/u);
});
