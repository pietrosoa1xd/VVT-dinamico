(function expose(root) {
'use strict';

// CELL_SIZE is the world coordinate unit: token positions, token footprints,
// walls, fog cells and collisions are all expressed in these cells. It is not
// a rendering preference and never changes at runtime.
const CELL_SIZE = 48;
// The visual grid spacing only controls where the grid lines are drawn.
const MIN_GRID_SPACING = 8;
const MAX_GRID_SPACING = 256;
// A token may cover many cells; the cap is the world capacity, not a creature
// size rule. 50 cells is a quarter of the 201-cell map side.
const MIN_TOKEN_SIZE = 0.5;
const MAX_TOKEN_SIZE = 50;
const TOKEN_SIZE_STEP = 0.25;
const MAX_CELL = 200;
const GRID_SIDE = MAX_CELL + 1;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3.5;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function positive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

// The world keeps the historical 201 x 201 cell capacity so saved campaigns,
// the fog bitmap and server coordinates stay valid. The visible map, however,
// is the rectangle occupied by the background image.
function fullMapSize() {
  return { width: GRID_SIDE, height: GRID_SIDE };
}

// Fits the image inside the world capacity, preserving its exact aspect ratio.
// The long side spans GRID_SIDE cells and the short side follows the image.
function mapSizeForImage(imageWidth, imageHeight, maxSide = GRID_SIDE) {
  if (!positive(imageWidth) || !positive(imageHeight) || !positive(maxSide)) return fullMapSize();
  const scale = maxSide / Math.max(imageWidth, imageHeight);
  return { width: imageWidth * scale, height: imageHeight * scale };
}

function mapWorldSize(mapSize = fullMapSize(), cellSize = CELL_SIZE) {
  return { width: mapSize.width * cellSize, height: mapSize.height * cellSize };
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

function zoomAt(camera, point, factor, limits = {}) {
  const minZoom = limits.minZoom ?? MIN_ZOOM;
  const maxZoom = limits.maxZoom ?? MAX_ZOOM;
  const worldPoint = screenToWorld(point, camera);
  const zoom = clamp(camera.zoom * factor, minZoom, maxZoom);
  // At a limit, keep the camera untouched instead of letting the repeated
  // round-trip through world coordinates drift over many wheel events.
  if (zoom === camera.zoom) return { ...camera };
  return {
    x: point.x - worldPoint.x * zoom,
    y: point.y - worldPoint.y * zoom,
    zoom,
  };
}

// Zoom that shows the whole map in the viewport. It is the camera minimum:
// zooming out further would only add empty space around the map.
function fitZoomForViewport(mapSize, viewport, cellSize = CELL_SIZE) {
  if (!positive(viewport?.width) || !positive(viewport?.height)) return MIN_ZOOM;
  const world = mapWorldSize(mapSize, cellSize);
  return Math.min(viewport.width / world.width, viewport.height / world.height);
}

function cameraLimits(mapSize, viewport, cellSize = CELL_SIZE) {
  const fit = fitZoomForViewport(mapSize, viewport, cellSize);
  if (!positive(fit)) return { minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM };
  return { minZoom: Math.min(fit, MAX_ZOOM), maxZoom: MAX_ZOOM };
}

function centerMapInViewport(mapSize, viewport, zoom, cellSize = CELL_SIZE) {
  const world = mapWorldSize(mapSize, cellSize);
  return {
    zoom,
    x: (viewport.width - world.width * zoom) / 2,
    y: (viewport.height - world.height * zoom) / 2,
  };
}

function cellPoint(point, snapToGrid = false, tokenSize = 1) {
  // The token footprint has side `tokenSize` and is centered on x + 0.5, so
  // half of it must stay inside the 201-cell world.
  const halfSize = tokenSize / 2;
  const min = Math.round(Math.max(0, halfSize - 0.5) * 100) / 100;
  const max = Math.round(Math.min(MAX_CELL, MAX_CELL + 0.5 - halfSize) * 100) / 100;
  const lower = snapToGrid ? Math.ceil(min) : Math.ceil(min * 100) / 100;
  const upper = snapToGrid ? Math.floor(max) : Math.floor(max * 100) / 100;
  const clampCell = (value) => clamp(snapToGrid ? Math.round(value) : Math.round(value * 100) / 100, lower, upper);
  return { x: clampCell(point.x), y: clampCell(point.y) };
}

// Grid line indices (inclusive) intersecting the viewport, clipped to the map.
// The map size is in world coordinate cells; `spacing` is the visual distance
// between drawn lines. Lines are `index * spacing`, never accumulated.
function visibleGridRange(camera, viewport, mapSize = fullMapSize(), spacing = CELL_SIZE) {
  const world = mapWorldSize(mapSize, CELL_SIZE);
  const lastColumn = Math.max(0, Math.floor(world.width / spacing));
  const lastRow = Math.max(0, Math.floor(world.height / spacing));
  const worldLeft = -camera.x / camera.zoom;
  const worldTop = -camera.y / camera.zoom;
  const worldRight = (viewport.width - camera.x) / camera.zoom;
  const worldBottom = (viewport.height - camera.y) / camera.zoom;
  const clampIndex = (value, max) => clamp(value, 0, max);
  return {
    left: clampIndex(Math.floor(worldLeft / spacing), lastColumn),
    top: clampIndex(Math.floor(worldTop / spacing), lastRow),
    right: clampIndex(Math.ceil(worldRight / spacing), lastColumn),
    bottom: clampIndex(Math.ceil(worldBottom / spacing), lastRow),
  };
}

function visibleCellRange(camera, viewport, cellSize = CELL_SIZE) {
  return visibleGridRange(camera, viewport, fullMapSize(), cellSize);
}

const api = {
  CELL_SIZE, GRID_SIDE, MAX_CELL, MAX_GRID_SPACING, MAX_TOKEN_SIZE, MAX_ZOOM,
  MIN_GRID_SPACING, MIN_TOKEN_SIZE, MIN_ZOOM, TOKEN_SIZE_STEP,
  cameraLimits, cellPoint, centerMapInViewport, fitZoomForViewport, fullMapSize,
  mapSizeForImage, mapWorldSize, panBy, screenToWorld, visibleCellRange,
  visibleGridRange, worldToScreen, zoomAt,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttBoardCamera = api;
})(globalThis);
