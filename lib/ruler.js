(function expose(root) {
'use strict';

function validPoint(value) {
  if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
  return { x: value.x, y: value.y };
}

// `cells` is the euclidean distance in grid cells (diagonals included) and
// `squares` is the number of grid squares crossed, useful for RPG movement.
function measure(from, to, { cellSize = 48, unitPerCell = 0 } = {}) {
  const start = validPoint(from);
  const end = validPoint(to);
  if (!start || !end || !(cellSize > 0)) return null;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const world = Math.hypot(dx, dy);
  const cells = world / cellSize;
  const squares = Math.max(Math.abs(dx), Math.abs(dy)) / cellSize;
  const units = unitPerCell > 0 ? cells * unitPerCell : 0;
  return { dx, dy, world, cells, squares, units };
}

// Snapping measures from cell center to cell center, matching token centers;
// without snap the measurement is free between any two map points.
function rulerPoint(worldPoint, { snapToGrid = false, cellSize = 48 } = {}) {
  const value = validPoint(worldPoint);
  if (!value || !(cellSize > 0) || !snapToGrid) return value;
  return {
    x: (Math.floor(value.x / cellSize) + 0.5) * cellSize,
    y: (Math.floor(value.y / cellSize) + 0.5) * cellSize,
  };
}

function formatNumber(value) {
  return value.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

function formatDistance(distance, { unitLabel = 'm', showSquares = false } = {}) {
  if (!distance) return '';
  const cellLabel = Math.abs(distance.cells - 1) < 1e-9 ? 'célula' : 'células';
  const parts = [`${formatNumber(distance.cells)} ${cellLabel}`];
  if (showSquares && Math.abs(distance.squares - distance.cells) > 1e-9) {
    parts.push(`${formatNumber(distance.squares)} casas`);
  }
  if (distance.units > 0) parts.push(`${formatNumber(distance.units)} ${unitLabel || 'm'}`);
  return parts.join(' · ');
}

const api = { formatDistance, measure, rulerPoint };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttRuler = api;
})(globalThis);
