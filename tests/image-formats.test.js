'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isAnimatedImageDataUrl, validateImageDataUrl } = require('../lib/validation');
const { GIF, gifBytes } = require('./gif-fixture');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';

test('GIF animado com transparência é aceito e identificado como animado', () => {
  assert.equal(validateImageDataUrl(GIF), GIF);
  assert.equal(isAnimatedImageDataUrl(GIF), true);
  assert.equal(isAnimatedImageDataUrl(PNG), false);
  assert.equal(isAnimatedImageDataUrl(null), false);
});

test('o GIF de teste tem múltiplos quadros e transparência reais', () => {
  const bytes = gifBytes();
  assert.equal(bytes.toString('ascii', 0, 6), 'GIF89a');
  let frames = 0;
  let transparentFrames = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] === 0x2C) frames += 1;
    if (bytes[index] === 0x21 && bytes[index + 1] === 0xF9 && (bytes[index + 3] & 0x01)) transparentFrames += 1;
  }
  assert.equal(frames, 2);
  assert.equal(transparentFrames, 2);
  assert.equal(bytes.at(-1), 0x3B, 'trailer GIF');
});

test('GIF com conteúdo que não corresponde à assinatura é rejeitado', () => {
  const notGif = Buffer.from('isto não é um gif').toString('base64');
  assert.throws(() => validateImageDataUrl(`data:image/gif;base64,${notGif}`), /não corresponde/);
  assert.throws(() => validateImageDataUrl(GIF.replace('image/gif', 'image/png')), /não corresponde/);
  assert.throws(() => validateImageDataUrl('data:image/gif;base64,%%%'), /válida/);
});

test('PNG continua aceito sem ser tratado como animado', () => {
  assert.equal(validateImageDataUrl(PNG), PNG);
  assert.equal(isAnimatedImageDataUrl(PNG), false);
});
