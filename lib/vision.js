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

function paintFogCells(mask, cells, revealed) {
  if (typeof revealed !== 'boolean') throw new Error('Estado da célula inválido.');
  if (!Array.isArray(cells) || !cells.length) throw new Error('Nenhuma célula informada.');
  const bits = Uint8Array.from(decodeFogMask(mask));
  for (const cell of cells) {
    const index = validateCell(cell?.x, cell?.y);
    const byte = index >> 3;
    const bit = 1 << (index & 7);
    bits[byte] = revealed ? bits[byte] | bit : bits[byte] & ~bit;
  }
  return bytesToBase64(bits);
}

function paintFogCell(mask, x, y, revealed) {
  return paintFogCells(mask, [{ x, y }], revealed);
}

// Bresenham between two valid cells, so a fast pointer stroke paints a
// continuous line instead of isolated cells.
function lineCells(from, to) {
  let x0 = from?.x;
  let y0 = from?.y;
  const x1 = to?.x;
  const y1 = to?.y;
  validateCell(x0, y0);
  validateCell(x1, y1);
  const cells = [];
  const dx = Math.abs(x1 - x0);
  const sx = x0 < x1 ? 1 : -1;
  const dy = -Math.abs(y1 - y0);
  const sy = y0 < y1 ? 1 : -1;
  let error = dx + dy;
  for (;;) {
    cells.push({ x: x0, y: y0 });
    if (x0 === x1 && y0 === y1) break;
    const doubled = 2 * error;
    if (doubled >= dy) { error += dy; x0 += sx; }
    if (doubled <= dx) { error += dx; y0 += sy; }
  }
  return cells;
}

function isFogCellHidden(mask, x, y) {
  const index = validateCell(x, y);
  const bits = decodeFogMask(mask);
  return Boolean(bits[index >> 3] & (1 << (index & 7)));
}

function invertFogMask(mask) {
  const bits = Uint8Array.from(decodeFogMask(mask));
  for (let index = 0; index < bits.length; index += 1) bits[index] = ~bits[index] & 0xff;
  const unused = MASK_BYTES * 8 - CELL_COUNT;
  if (unused) bits[MASK_BYTES - 1] &= 0xff >> unused;
  return bytesToBase64(bits);
}

// A light is a token-owned vision source. `radius` is in cells, `angle` is the
// field-of-view aperture in degrees (360 = circular) and `rotation` is the
// facing direction in degrees: 0 points up/north, increasing clockwise, which
// matches the Canvas token rotation.
// Lantern range is configured in visual grid cells, while the vision bitmap
// uses world cells (48 units). This converts one to the other so the cone keeps
// the same relation to the drawn grid at any spacing.
function lanternRadiusForGrid(radius, spacing, cellSize = 48) {
  if (!Number.isFinite(radius) || radius < 0 || !Number.isFinite(spacing) || spacing <= 0 || !(cellSize > 0)) {
    return radius;
  }
  return radius * spacing / cellSize;
}

function normalizeLight(light) {
  if (!light || !Number.isFinite(light.x) || !Number.isFinite(light.y)
    || !Number.isFinite(light.radius) || light.radius < 0) return null;
  const angle = light.angle === undefined ? 360 : light.angle;
  const rotation = light.rotation === undefined ? 0 : light.rotation;
  if (!Number.isFinite(angle) || angle <= 0 || angle > 360 || !Number.isFinite(rotation)) return null;
  return { x: light.x, y: light.y, radius: light.radius, angle, rotation };
}

function lightCoversPoint(light, x, y) {
  const dx = x - light.x;
  const dy = y - light.y;
  if (Math.hypot(dx, dy) > light.radius) return false;
  if (light.angle >= 360 || (dx === 0 && dy === 0)) return true;
  const bearing = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
  const delta = Math.abs(((bearing - light.rotation + 540) % 360) - 180);
  return delta <= light.angle / 2;
}

function lightCoversCell(light, cellX, cellY) {
  return lightCoversPoint(light, cellX, cellY);
}

function ownLights(lights, memberId) {
  if (!Array.isArray(lights)) return [];
  return lights.filter((light) => light && light.ownerId === memberId)
    .map(normalizeLight).filter(Boolean);
}

function markLit(lit, light) {
  const minX = Math.max(0, Math.floor(light.x - light.radius));
  const maxX = Math.min(GRID_SIDE - 1, Math.ceil(light.x + light.radius));
  const minY = Math.max(0, Math.floor(light.y - light.radius));
  const maxY = Math.min(GRID_SIDE - 1, Math.ceil(light.y + light.radius));
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      if (lightCoversCell(light, x, y)) lit[y * GRID_SIDE + x] = 1;
    }
  }
}

// Fog hides painted cells; a lit lantern limits the player to its cone(s).
// A player with no lantern lit sees the map normally (only Fog applies).
function buildVisionLayers({ fogEnabled, hiddenMask, role, memberId, lights }) {
  const visible = new Uint8Array(CELL_COUNT);
  const fogHidden = new Uint8Array(CELL_COUNT);
  const dark = new Uint8Array(CELL_COUNT);
  if (role === 'mestre') {
    visible.fill(1);
    return { visible, fogHidden, dark };
  }
  const hiddenBits = fogEnabled ? decodeFogMask(hiddenMask) : null;
  const playerLights = ownLights(lights, memberId);
  let lit = null;
  if (playerLights.length) {
    lit = new Uint8Array(CELL_COUNT);
    for (const light of playerLights) markLit(lit, light);
  }
  for (let index = 0; index < CELL_COUNT; index += 1) {
    const blockedByFog = hiddenBits ? Boolean(hiddenBits[index >> 3] & (1 << (index & 7))) : false;
    const blockedByDarkness = lit ? lit[index] === 0 : false;
    fogHidden[index] = blockedByFog ? 1 : 0;
    dark[index] = blockedByDarkness ? 1 : 0;
    visible[index] = blockedByFog || blockedByDarkness ? 0 : 1;
  }
  return { visible, fogHidden, dark };
}

function isCellVisible({ fogEnabled, hiddenMask, role, memberId, lights }, x, y) {
  validateCell(x, y);
  if (role === 'mestre') return true;
  if (fogEnabled && isFogCellHidden(hiddenMask, x, y)) return false;
  const playerLights = ownLights(lights, memberId);
  if (!playerLights.length) return true;
  return playerLights.some((light) => lightCoversCell(light, x, y));
}

// Continuous check used for a token's own position. Fog still applies to the
// cell containing the point, but the lantern cone is tested against the exact
// point: a fractional position or a directional cone can never make the token
// lose sight of itself.
function isPointVisible({ fogEnabled, hiddenMask, role, memberId, lights }, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (role === 'mestre') return true;
  const cellX = Math.floor(x);
  const cellY = Math.floor(y);
  validateCell(cellX, cellY);
  if (fogEnabled && isFogCellHidden(hiddenMask, cellX, cellY)) return false;
  const playerLights = ownLights(lights, memberId);
  if (!playerLights.length) return true;
  return playerLights.some((light) => lightCoversPoint(light, x, y));
}

function buildVisibilityGrid(options) {
  return buildVisionLayers(options).visible;
}

const api = {
  CELL_COUNT, GRID_SIDE, MASK_BYTES, buildVisibilityGrid, buildVisionLayers, createFogMask, decodeFogMask,
  invertFogMask, isCellVisible, isFogCellHidden, isPointVisible, lanternRadiusForGrid, lightCoversPoint,
  lineCells, paintFogCell, paintFogCells,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttVision = api;
})(globalThis);
