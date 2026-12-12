(function expose(root) {
'use strict';

const MAX_WALLS = 500;
const MIN_THICKNESS = 0.05;
const MAX_THICKNESS = 2;
const MAX_COORD = 201;
const WALL_KINDS = ['parede', 'porta'];
const MIN_LENGTH = 0.1;
const DOOR_DURATION = 260;
const MIN_DOOR_ANGLE = 30;
const MAX_DOOR_ANGLE = 180;

function coord(value, label = 'Coordenada') {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_COORD) {
    throw new Error(`${label} inválida.`);
  }
  return Math.round(value * 100) / 100;
}

function validateWall(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Parede inválida.');
  const kind = input.kind === undefined ? 'parede' : input.kind;
  if (!WALL_KINDS.includes(kind)) throw new Error('Tipo de parede inválido.');
  const x1 = coord(input.x1);
  const y1 = coord(input.y1);
  const x2 = coord(input.x2);
  const y2 = coord(input.y2);
  if (Math.hypot(x2 - x1, y2 - y1) < MIN_LENGTH) throw new Error('A parede precisa ter comprimento.');
  const thickness = input.thickness === undefined ? 0.15 : input.thickness;
  if (typeof thickness !== 'number' || !Number.isFinite(thickness)
    || thickness < MIN_THICKNESS || thickness > MAX_THICKNESS) {
    throw new Error(`Espessura da parede deve ficar entre ${MIN_THICKNESS} e ${MAX_THICKNESS} células.`);
  }
  const door = kind === 'porta';
  const openAngle = door ? (input.openAngle === undefined ? 90 : input.openAngle) : 90;
  if (door && (!Number.isFinite(openAngle) || openAngle < MIN_DOOR_ANGLE || openAngle > MAX_DOOR_ANGLE)) {
    throw new Error(`Ângulo da porta deve ficar entre ${MIN_DOOR_ANGLE} e ${MAX_DOOR_ANGLE} graus.`);
  }
  return {
    kind,
    x1,
    y1,
    x2,
    y2,
    thickness: Math.round(thickness * 100) / 100,
    open: door ? input.open === true : false,
    hinge: door && input.hinge === 'end' ? 'end' : 'start',
    openDirection: door && input.openDirection === -1 ? -1 : 1,
    openAngle: door ? Math.round(openAngle) : 90,
    autoOpen: door ? input.autoOpen === true : false,
  };
}

function wallBlocks(wall) {
  return Boolean(wall) && (wall.kind !== 'porta' || wall.open !== true);
}

// 0 = fully closed, 1 = fully open. Uses the server timestamp when available;
// clients that animate locally can call doorLeaf() with their own angle.
function doorProgress(door, now = Date.now()) {
  const target = door?.open === true ? 1 : 0;
  if (!door || !Number.isFinite(door.openedAt)) return target;
  const t = Math.max(0, Math.min(1, (now - door.openedAt) / DOOR_DURATION));
  const eased = t * t * (3 - 2 * t);
  return door.open ? eased : 1 - eased;
}

function doorBaseAngle(door) {
  const hinge = door.hinge === 'end' ? { x: door.x2, y: door.y2 } : { x: door.x1, y: door.y1 };
  const free = door.hinge === 'end' ? { x: door.x1, y: door.y1 } : { x: door.x2, y: door.y2 };
  return { hinge, free, length: Math.hypot(free.x - hinge.x, free.y - hinge.y), base: Math.atan2(free.y - hinge.y, free.x - hinge.x) };
}

function doorLeafAngle(door, angleDegrees) {
  const geometry = doorBaseAngle(door);
  return geometry.base + (door.openDirection === -1 ? -1 : 1) * (angleDegrees || 0) * Math.PI / 180;
}

function doorLeaf(door, angleDegrees) {
  const geometry = doorBaseAngle(door);
  if (geometry.length < 1e-9) return null;
  const angle = doorLeafAngle(door, angleDegrees);
  return {
    kind: 'porta',
    open: false,
    hinge: door.hinge,
    thickness: door.thickness,
    x1: geometry.hinge.x,
    y1: geometry.hinge.y,
    x2: geometry.hinge.x + Math.cos(angle) * geometry.length,
    y2: geometry.hinge.y + Math.sin(angle) * geometry.length,
  };
}

// Physical segments that block movement right now. A closed door lies across
// its doorway; an open one has rotated around its hinge.
function blockingSegments(wall, now = Date.now(), angleOverride) {
  if (!wall) return [];
  if (wall.kind !== 'porta') return [wall];
  const angle = angleOverride === undefined ? wall.openAngle * doorProgress(wall, now) : angleOverride;
  const leaf = doorLeaf(wall, angle);
  return leaf ? [leaf] : [];
}

function orientation(a, b, c) {
  const value = (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
  if (Math.abs(value) < 1e-12) return 0;
  return value > 0 ? 1 : 2;
}

function onSegment(a, b, c) {
  return b.x <= Math.max(a.x, c.x) + 1e-12 && b.x >= Math.min(a.x, c.x) - 1e-12
    && b.y <= Math.max(a.y, c.y) + 1e-12 && b.y >= Math.min(a.y, c.y) - 1e-12;
}

function segmentsIntersect(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a, c, b)) return true;
  if (o2 === 0 && onSegment(a, d, b)) return true;
  if (o3 === 0 && onSegment(c, a, d)) return true;
  if (o4 === 0 && onSegment(c, b, d)) return true;
  return false;
}

function pointInPolygon(x, y, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const current = polygon[index];
    const last = polygon[previous];
    if (((current.y > y) !== (last.y > y))
      && (x < (last.x - current.x) * (y - current.y) / (last.y - current.y) + current.x)) {
      inside = !inside;
    }
  }
  return inside;
}

function segmentIntersectsPolygon(start, end, polygon) {
  if (pointInPolygon(start.x, start.y, polygon) || pointInPolygon(end.x, end.y, polygon)) return true;
  for (let index = 0; index < polygon.length; index += 1) {
    if (segmentsIntersect(start, end, polygon[index], polygon[(index + 1) % polygon.length])) return true;
  }
  return false;
}

// The swept square is the Minkowski sum of the movement segment and the token
// square: the two end squares plus the four parallelograms swept by its edges.
function sweepPolygons(from, to, half) {
  const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const corners = (point) => signs.map(([sx, sy]) => ({ x: point.x + sx * half, y: point.y + sy * half }));
  const start = corners(from);
  const end = corners(to);
  const polygons = [start, end];
  for (let index = 0; index < 4; index += 1) {
    polygons.push([start[index], start[(index + 1) % 4], end[(index + 1) % 4], end[index]]);
  }
  return polygons;
}

function validPoint(point) {
  return point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

function tokenPathHitsWall(wall, from, to, tokenSize) {
  if (!wall || !validPoint(from) || !validPoint(to)) return false;
  if (!Number.isFinite(tokenSize) || tokenSize <= 0) throw new Error('Tamanho de token inválido.');
  const half = tokenSize / 2 + (wall.thickness || 0) / 2;
  const start = { x: wall.x1, y: wall.y1 };
  const end = { x: wall.x2, y: wall.y2 };
  for (const polygon of sweepPolygons(from, to, half)) {
    if (segmentIntersectsPolygon(start, end, polygon)) return true;
  }
  return false;
}

function tokenFootprintHitsWall(wall, point, tokenSize) {
  return tokenPathHitsWall(wall, point, point, tokenSize);
}

function segmentIntersectsRect(start, end, rect) {
  const polygon = [
    { x: rect.minX, y: rect.minY }, { x: rect.maxX, y: rect.minY },
    { x: rect.maxX, y: rect.maxY }, { x: rect.minX, y: rect.maxY },
  ];
  return segmentIntersectsPolygon(start, end, polygon);
}

function normalizeRadians(value) {
  const twoPi = Math.PI * 2;
  return ((value % twoPi) + twoPi) % twoPi;
}

// Angular interval subtended by one edge from the hinge (span <= PI).
function edgeAngles(hinge, a, b) {
  const angleA = Math.atan2(a.y - hinge.y, a.x - hinge.x);
  const angleB = Math.atan2(b.y - hinge.y, b.x - hinge.x);
  let delta = angleB - angleA;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return { start: Math.min(angleA, angleA + delta), span: Math.abs(delta) };
}

function intervalOverlapsSweep(edgeStart, span, sweepStart, sweepSize) {
  for (const shift of [-Math.PI * 2, 0, Math.PI * 2]) {
    const a = edgeStart + shift;
    if (a <= sweepStart + sweepSize && a + span >= sweepStart) return true;
  }
  return false;
}

// Continuous swept-sector vs token square: the square is expanded by the leaf
// half thickness, each edge contributes its angular interval from the hinge,
// and the radial reach is bounded by the leaf length.
function sweptLeafHitsSquare({ hinge, length, halfThickness, fromAngle, toAngle, point, size }) {
  let start = normalizeRadians(fromAngle);
  let end = normalizeRadians(toAngle);
  let sweep = end - start;
  if (sweep > Math.PI) sweep -= Math.PI * 2;
  else if (sweep < -Math.PI) sweep += Math.PI * 2;
  const sweepStart = sweep >= 0 ? start : end;
  const sweepSize = Math.abs(sweep);
  const half = size / 2 + halfThickness;
  const minX = point.x - half;
  const maxX = point.x + half;
  const minY = point.y - half;
  const maxY = point.y + half;
  if (hinge.x >= minX && hinge.x <= maxX && hinge.y >= minY && hinge.y <= maxY) return true;
  const closestX = Math.max(minX, Math.min(hinge.x, maxX));
  const closestY = Math.max(minY, Math.min(hinge.y, maxY));
  if (Math.hypot(hinge.x - closestX, hinge.y - closestY) > length + halfThickness) return false;

  const corners = [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
  for (let index = 0; index < 4; index += 1) {
    const a = corners[index];
    const b = corners[(index + 1) % 4];
    if (pointSegmentDistance(hinge, a, b) > length + halfThickness) continue;
    const { start: edgeStart, span } = edgeAngles(hinge, a, b);
    if (intervalOverlapsSweep(edgeStart, span, sweepStart, sweepSize)) return true;
  }
  return false;
}

// Continuous check used before closing a door: the leaf sweeps from its
// current angle back to the closed doorway.
function doorSweepHitsToken(door, now, point, tokenSize) {
  const progress = doorProgress(door, now);
  const geometry = doorBaseAngle(door);
  if (!(geometry.length > 0)) return false;
  return sweptLeafHitsSquare({
    hinge: geometry.hinge,
    length: geometry.length,
    halfThickness: (door.thickness || 0) / 2,
    fromAngle: doorLeafAngle(door, door.openAngle * progress),
    toAngle: doorLeafAngle(door, 0),
    point,
    size: tokenSize,
  });
}

function pointSegmentDistance(point, start, end) {
  if (!validPoint(point) || !validPoint(start) || !validPoint(end)) throw new Error('Ponto inválido.');
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

// Removes the collinear part covered by `cutter`, returning 0, 1 or 2 pieces.
function subtractSegment(segment, cutter) {
  if (!segment || !cutter) throw new Error('Segmento inválido.');
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  const length = Math.hypot(dx, dy);
  if (length < 1e-9) return [segment];
  const ux = dx / length;
  const uy = dy / length;
  const project = (point) => (point.x - segment.x1) * ux + (point.y - segment.y1) * uy;
  const lineDistance = (point) => Math.abs((point.x - segment.x1) * uy - (point.y - segment.y1) * ux);
  if (lineDistance({ x: cutter.x1, y: cutter.y1 }) > 0.3 || lineDistance({ x: cutter.x2, y: cutter.y2 }) > 0.3) {
    return [segment];
  }
  const cutterLength = Math.hypot(cutter.x2 - cutter.x1, cutter.y2 - cutter.y1);
  if (cutterLength < 1e-9) return [segment];
  const parallel = Math.abs(ux * (cutter.y2 - cutter.y1) / cutterLength - uy * (cutter.x2 - cutter.x1) / cutterLength);
  if (parallel > 0.25) return [segment];
  const start = Math.max(0, Math.min(project({ x: cutter.x1, y: cutter.y1 }), project({ x: cutter.x2, y: cutter.y2 })));
  const end = Math.min(length, Math.max(project({ x: cutter.x1, y: cutter.y1 }), project({ x: cutter.x2, y: cutter.y2 })));
  if (end <= start + 1e-9) return [segment];
  const pieces = [];
  if (start > 1e-6) pieces.push({ ...segment, x2: segment.x1 + ux * start, y2: segment.y1 + uy * start });
  if (end < length - 1e-6) pieces.push({ ...segment, x1: segment.x1 + ux * end, y1: segment.y1 + uy * end });
  return pieces;
}

function applyOrtho(from, to) {
  return Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)
    ? { x: to.x, y: from.y }
    : { x: from.x, y: to.y };
}

const api = {
  DOOR_DURATION,
  MAX_COORD,
  MAX_DOOR_ANGLE,
  MAX_THICKNESS,
  MAX_WALLS,
  MIN_DOOR_ANGLE,
  MIN_THICKNESS,
  WALL_KINDS,
  applyOrtho,
  blockingSegments,
  doorLeaf,
  doorProgress,
  doorSweepHitsToken,
  pointInPolygon,
  pointSegmentDistance,
  segmentIntersectsPolygon,
  segmentIntersectsRect,
  segmentsIntersect,
  subtractSegment,
  tokenFootprintHitsWall,
  tokenPathHitsWall,
  validateWall,
  wallBlocks,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttWalls = api;
})(globalThis);
