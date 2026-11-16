(function expose(root) {
'use strict';

const GRID_SIDE = 201;
const CELL_COUNT = GRID_SIDE * GRID_SIDE;
const MASK_BYTES = Math.ceil(CELL_COUNT / 8);
const decodedMasks = new Map();

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

function decodeFogMask(mask) {
  if (decodedMasks.has(mask)) return decodedMasks.get(mask);
  if (typeof mask !== 'string' || !/^(?:[A-Za-z\d+/]{4})*(?:[A-Za-z\d+/]{2}==|[A-Za-z\d+/]{3}=)?$/u.test(mask)) {
    throw new Error('Máscara de visão inválida.');
  }
  let bytes;
  try {
    if (typeof Buffer !== 'undefined') bytes = Uint8Array.from(Buffer.from(mask, 'base64'));
    else bytes = Uint8Array.from(atob(mask), (character) => character.charCodeAt(0));
  } catch {
    throw new Error('Máscara de visão inválida.');
  }
  if (bytes.length !== MASK_BYTES || bytesToBase64(bytes) !== mask) throw new Error('Máscara de visão inválida.');
  if (decodedMasks.size >= 4) decodedMasks.delete(decodedMasks.keys().next().value);
  decodedMasks.set(mask, bytes);
  return bytes;
}

function validateCell(x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= GRID_SIDE || y >= GRID_SIDE) {
    throw new Error('Coordenada de célula inválida.');
  }
  return y * GRID_SIDE + x;
}

function createFogMask() {
  return bytesToBase64(new Uint8Array(MASK_BYTES));
}

function paintFogCell(mask, x, y, revealed) {
  if (typeof revealed !== 'boolean') throw new Error('Estado da célula inválido.');
  const bits = Uint8Array.from(decodeFogMask(mask));
  const index = validateCell(x, y);
  const byte = index >> 3;
  const bit = 1 << (index & 7);
  bits[byte] = revealed ? bits[byte] | bit : bits[byte] & ~bit;
  return bytesToBase64(bits);
}

function isFogCellRevealed(mask, x, y) {
  const index = validateCell(x, y);
  const bits = decodeFogMask(mask);
  return Boolean(bits[index >> 3] & (1 << (index & 7)));
}

function isCellVisible({ fogEnabled, mistEnabled, fogMask, role, memberId, lights }, x, y) {
  validateCell(x, y);
  if (role === 'mestre') return true;
  if (fogEnabled && !isFogCellRevealed(fogMask, x, y)) return false;
  if (!mistEnabled) return true;
  if (!Array.isArray(lights)) return false;
  const cellX = x + 0.5;
  const cellY = y + 0.5;
  return lights.some((light) => {
    if (!light || light.ownerId !== memberId || !Number.isFinite(light.x) || !Number.isFinite(light.y)
      || !Number.isFinite(light.radius) || light.radius < 0) return false;
    return Math.hypot(cellX - (light.x + 0.5), cellY - (light.y + 0.5)) <= light.radius;
  });
}

function buildVisibilityGrid({ fogEnabled, mistEnabled, fogMask, role, memberId, lights }) {
  const visible = new Uint8Array(CELL_COUNT);
  if (role === 'mestre') {
    visible.fill(1);
    return visible;
  }
  const revealed = fogEnabled ? decodeFogMask(fogMask) : null;
  const lit = mistEnabled ? new Uint8Array(CELL_COUNT) : null;
  if (lit && Array.isArray(lights)) {
    for (const light of lights) {
      if (!light || light.ownerId !== memberId || !Number.isFinite(light.x) || !Number.isFinite(light.y)
        || !Number.isFinite(light.radius) || light.radius < 0) continue;
      const minX = Math.max(0, Math.floor(light.x - light.radius));
      const maxX = Math.min(GRID_SIDE - 1, Math.ceil(light.x + light.radius));
      const minY = Math.max(0, Math.floor(light.y - light.radius));
      const maxY = Math.min(GRID_SIDE - 1, Math.ceil(light.y + light.radius));
      for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          if (Math.hypot(x - light.x, y - light.y) <= light.radius) lit[y * GRID_SIDE + x] = 1;
        }
      }
    }
  }
  for (let index = 0; index < CELL_COUNT; index += 1) {
    const fogVisible = !revealed || Boolean(revealed[index >> 3] & (1 << (index & 7)));
    visible[index] = fogVisible && (!lit || lit[index] === 1) ? 1 : 0;
  }
  return visible;
}

const api = { CELL_COUNT, GRID_SIDE, MASK_BYTES, buildVisibilityGrid, createFogMask, decodeFogMask, isCellVisible, isFogCellRevealed, paintFogCell };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttVision = api;
})(globalThis);
