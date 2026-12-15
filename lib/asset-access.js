'use strict';

const crypto = require('node:crypto');

// Asset URLs are bearer capabilities tied to one member. The signature only
// proves who asked; the HTTP route still re-checks that the member exists and
// can currently see the referenced entity.
function signAssetToken({ secret, roomId, assetId, memberId }) {
  if (!secret || !roomId || !assetId || !memberId) throw new Error('Dados de assinatura incompletos.');
  return crypto.createHmac('sha256', secret)
    .update(`${roomId}:${assetId}:${memberId}`)
    .digest('base64url')
    .slice(0, 32);
}

function verifyAssetToken({ secret, roomId, assetId, memberId, token }) {
  if (!secret || !roomId || !assetId || !memberId || typeof token !== 'string' || !token) return false;
  const expected = Buffer.from(signAssetToken({ secret, roomId, assetId, memberId }));
  const received = Buffer.from(token);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

function parseDataUrl(value) {
  if (typeof value !== 'string') return null;
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-z0-9+/]*={0,2})$/iu.exec(value);
  if (!match) return null;
  const bytes = Buffer.from(match[2], 'base64');
  return { mime: match[1].toLowerCase(), bytes };
}

function dataUrlFromBytes(mime, bytes) {
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}

function assetIdFor(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

module.exports = { assetIdFor, dataUrlFromBytes, parseDataUrl, signAssetToken, verifyAssetToken };
