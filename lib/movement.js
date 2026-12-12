(function expose(root, wallTools) {
'use strict';

function pointAt(from, to, t) {
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

function overlapsToken(point, size, other) {
  const half = (size + (other.size || 1)) / 2;
  return Math.abs(point.x - other.x) < half && Math.abs(point.y - other.y) < half;
}

function pathHitsToken(from, to, size, other) {
  // A hair smaller than the physical square: grazing an edge while sliding is
  // allowed, but any real penetration is still detected.
  const half = Math.max(0.01, (size + (other.size || 1)) / 2 - 1e-3);
  const rect = {
    minX: other.x - half, minY: other.y - half, maxX: other.x + half, maxY: other.y + half,
  };
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length < 1e-9) return false;
  // Start a hair after `from`: touching an edge is allowed, and moving away
  // from a contact must not count as a collision.
  const start = pointAt(from, to, Math.min(0.5, 1e-4 / length));
  return wallTools.segmentIntersectsRect(start, to, rect);
}

function createTravelCheck({ size, collision = true, walls = [], tokens = [], selfId = null, now = Date.now(), doorAngleFor = null, allowEscape = true }) {
  if (!Number.isFinite(size) || size <= 0) throw new Error('Tamanho de token inválido.');
  return function canTravel(from, to) {
    for (const wall of walls) {
      if (!wall) continue;
      const angle = wall.kind === 'porta' && doorAngleFor ? doorAngleFor(wall) : undefined;
      for (const segment of wallTools.blockingSegments(wall, now, angle)) {
        // A token already inside a wall may move out instead of getting stuck.
        if (allowEscape && wallTools.tokenFootprintHitsWall(segment, from, size)) continue;
        if (wallTools.tokenPathHitsWall(segment, from, to, size)) return false;
      }
    }
    if (collision) {
      for (const other of tokens) {
        if (!other || other.id === selfId) continue;
        // Legacy saves may contain overlapping tokens; they can still separate.
        if (allowEscape && overlapsToken(from, size, other)) continue;
        if (overlapsToken(to, size, other)) return false;
        if (pathHitsToken(from, to, size, other)) return false;
      }
    }
    return true;
  };
}

// Largest t along from -> to that is still valid. Validity is monotonic for
// convex obstacles (squares and wall segments) after a valid start.
function maxTravel(from, to, canTravel) {
  if (canTravel(from, to)) return to;
  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < 14; iteration += 1) {
    const mid = (low + high) / 2;
    if (canTravel(from, pointAt(from, to, mid))) low = mid;
    else high = mid;
  }
  // Back off a hair so coordinate rounding on the server never turns the
  // contact point into an intersection.
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const margin = distance > 0 ? 0.01 / distance : 0;
  return pointAt(from, to, Math.max(0, low - margin));
}

// Slides along obstacles: the dominant axis is attempted first, then the
// remaining axis from the contact position.
function resolveMove({ from, desired, canTravel, snap = false }) {
  if (!from || !desired) throw new Error('Movimento inválido.');
  if (canTravel(from, desired)) return { x: desired.x, y: desired.y, blocked: false };
  if (snap) {
    for (const candidate of [{ x: desired.x, y: from.y }, { x: from.x, y: desired.y }]) {
      if (candidate.x === from.x && candidate.y === from.y) continue;
      if (canTravel(from, candidate)) return { x: candidate.x, y: candidate.y, blocked: true };
    }
    return { x: from.x, y: from.y, blocked: true };
  }
  let position = { x: from.x, y: from.y };
  const delta = { x: desired.x - from.x, y: desired.y - from.y };
  const order = Math.abs(delta.x) >= Math.abs(delta.y) ? ['x', 'y'] : ['y', 'x'];
  for (const axis of order) {
    const target = { x: position.x, y: position.y, [axis]: desired[axis] };
    if (target[axis] === position[axis]) continue;
    position = maxTravel(position, target, canTravel);
  }
  return { x: position.x, y: position.y, blocked: true };
}

// First token touched along the path, as { tokenId, t }. Already-overlapped
// tokens are ignored so legacy stacks can separate.
function firstTokenContact({ from, to, size, tokens = [], selfId = null }) {
  let best = null;
  for (const other of tokens) {
    if (!other || other.id === selfId) continue;
    if (overlapsToken(from, size, other)) continue;
    if (!pathHitsToken(from, to, size, other) && !overlapsToken(to, size, other)) continue;
    let low = 0;
    let high = 1;
    for (let iteration = 0; iteration < 14; iteration += 1) {
      const mid = (low + high) / 2;
      const point = pointAt(from, to, mid);
      if (overlapsToken(point, size, other) || pathHitsToken(from, point, size, other)) high = mid;
      else low = mid;
    }
    if (!best || low < best.t) best = { tokenId: other.id, t: low };
  }
  return best;
}

// Momentum transfer: a heavy mover pushes harder, a heavy target resists.
function pushDistance({ speed, moverMass = 1, targetMass = 1, restitution = 0.85, maxPush = 4 }) {
  if (!Number.isFinite(speed) || speed <= 0) return 0;
  const momentum = speed * Math.max(0.1, moverMass);
  const raw = momentum / Math.max(0.1, targetMass) * restitution;
  return Math.min(maxPush, Math.round(raw * 100) / 100);
}

const api = { createTravelCheck, firstTokenContact, maxTravel, overlapsToken, pathHitsToken, pointAt, pushDistance, resolveMove };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttMovement = api;
})(globalThis, typeof require === 'function' ? require('./walls') : globalThis.VttWalls);
