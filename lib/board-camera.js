(function expose(root) {
'use strict';

const CELL_SIZE = 48;
const MAX_CELL = 200;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3.5;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function worldToScreen(point, camera) {
  return { x: point.x * camera.zoom + camera.x, y: point.y * camera.zoom + camera.y };
}

function screenToWorld(point, camera) {
  return { x: (point.x - camera.x) / camera.zoom, y: (point.y - camera.y) / camera.zoom };
}

function panBy(camera, dx, dy) {
  return { ...camera, x: camera.x + dx, y: camera.y + dy };
}

function zoomAt(camera, point, factor) {
  const worldPoint = screenToWorld(point, camera);
  const zoom = clamp(camera.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  return {
    x: point.x - worldPoint.x * zoom,
    y: point.y - worldPoint.y * zoom,
    zoom,
  };
}

function cellPoint(point, snapToGrid = false, tokenSize = 1) {
  const radiusInCells = 0.38 * tokenSize;
  const min = Math.round(Math.max(0, radiusInCells - 0.5) * 100) / 100;
  const max = Math.round(Math.min(MAX_CELL, MAX_CELL + 0.5 - radiusInCells) * 100) / 100;
  const lower = snapToGrid ? Math.ceil(min) : Math.ceil(min * 100) / 100;
  const upper = snapToGrid ? Math.floor(max) : Math.floor(max * 100) / 100;
  const clampCell = (value) => clamp(snapToGrid ? Math.round(value) : Math.round(value * 100) / 100, lower, upper);
  return { x: clampCell(point.x), y: clampCell(point.y) };
}

function visibleCellRange(camera, viewport, cellSize = CELL_SIZE) {
  const left = Math.max(0, Math.floor((-camera.x / camera.zoom) / cellSize));
  const top = Math.max(0, Math.floor((-camera.y / camera.zoom) / cellSize));
  const right = Math.min(MAX_CELL + 1, Math.ceil(((viewport.width - camera.x) / camera.zoom) / cellSize));
  const bottom = Math.min(MAX_CELL + 1, Math.ceil(((viewport.height - camera.y) / camera.zoom) / cellSize));
  return { left, top, right, bottom };
}

const api = { CELL_SIZE, MAX_CELL, MIN_ZOOM, MAX_ZOOM, cellPoint, panBy, screenToWorld, visibleCellRange, worldToScreen, zoomAt };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttBoardCamera = api;
})(globalThis);
