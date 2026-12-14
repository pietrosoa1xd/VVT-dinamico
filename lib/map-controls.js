(function expose(root) {
'use strict';

const cameraTools = typeof module !== 'undefined' && module.exports
  ? require('./board-camera')
  : root.VttBoardCamera;
const TOKEN_MIN_SIZE = cameraTools?.MIN_TOKEN_SIZE ?? 0.5;
const TOKEN_MAX_SIZE = cameraTools?.MAX_TOKEN_SIZE ?? 50;
const TOKEN_SIZE_STEP = cameraTools?.TOKEN_SIZE_STEP ?? 0.25;
const GRID_MIN_SIZE = cameraTools?.MIN_GRID_SPACING ?? 8;
const GRID_MAX_SIZE = cameraTools?.MAX_GRID_SPACING ?? 256;
const GRID_SIZE_STEP = 4;

function normalizeTokenSize(value) {
  return Math.round(value * 4) / 4;
}

function nextTokenSize(current, direction) {
  const base = Number.isFinite(current) ? current : 1;
  const delta = direction < 0 ? -TOKEN_SIZE_STEP : TOKEN_SIZE_STEP;
  return Math.max(TOKEN_MIN_SIZE, Math.min(TOKEN_MAX_SIZE, normalizeTokenSize(base + delta)));
}

function nextGridSize(current, direction, {
  min = GRID_MIN_SIZE, max = GRID_MAX_SIZE, step = GRID_SIZE_STEP,
} = {}) {
  const base = Number.isFinite(current) ? current : 48;
  const delta = direction < 0 ? -step : step;
  return Math.max(min, Math.min(max, Math.round(base + delta)));
}

// Trackpad pinch is delivered as a wheel event with ctrlKey set even though
// the Ctrl key is not physically held. Keeping the two signals separate lets
// pinch keep zooming while a real Ctrl+wheel edits grid/token.
function isPinchWheel({ ctrlKey = false, modifierHeld = false } = {}) {
  return ctrlKey && !modifierHeld;
}

// The lantern cone limits what a player sees, but it must never make the
// token being moved (or the player's own token) lose its own interaction.
function ignoresLanternCone({ tokenId, selectedTokenId = null, tokenOwnerId = null, memberId = null } = {}) {
  return tokenId === selectedTokenId || (tokenOwnerId !== null && tokenOwnerId === memberId);
}

// One wheel event has exactly one target: the selected token under the
// cursor, the grid over the map, or the camera. Plain wheel keeps the
// historical rotate-selected-token behavior and otherwise zooms.
function wheelAction({
  ctrlKey = false, canEditGrid = false, tokenTarget = false, tokenSelected = false, tokenEditable = false,
} = {}) {
  if (ctrlKey && tokenTarget && tokenSelected && tokenEditable) return 'token';
  if (ctrlKey && canEditGrid) return 'grid';
  if (!ctrlKey && tokenSelected && tokenEditable) return 'rotate';
  return 'zoom';
}

const api = {
  GRID_MAX_SIZE, GRID_MIN_SIZE, GRID_SIZE_STEP, TOKEN_MAX_SIZE, TOKEN_MIN_SIZE, TOKEN_SIZE_STEP,
  ignoresLanternCone, isPinchWheel, nextGridSize, nextTokenSize, normalizeTokenSize, wheelAction,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttMapControls = api;
})(globalThis);
