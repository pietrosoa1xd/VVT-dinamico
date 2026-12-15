(function expose(root) {
'use strict';

// Timeline helpers for animated token images. Frames are decoded by the
// renderer with Chromium's ImageDecoder; these helpers only map elapsed time to
// a frame and decide whether a decoded animation fits the memory budget.
function timelineFromDurations(durations = [], fallbackMs = 100) {
  const safe = durations.map((duration) => (
    Number.isFinite(duration) && duration > 0 ? duration : fallbackMs
  ));
  const starts = [];
  let totalMs = 0;
  for (const duration of safe) {
    starts.push(totalMs);
    totalMs += duration;
  }
  return { durations: safe, starts, totalMs };
}

function frameIndexAt(timeline, elapsedMs) {
  if (!timeline || !Array.isArray(timeline.starts) || !timeline.starts.length || !(timeline.totalMs > 0)) return 0;
  const elapsed = Number.isFinite(elapsedMs) ? elapsedMs : 0;
  const position = ((elapsed % timeline.totalMs) + timeline.totalMs) % timeline.totalMs;
  let low = 0;
  let high = timeline.starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (timeline.starts[middle] <= position) low = middle;
    else high = middle - 1;
  }
  return low;
}

function framesFitBudget({ width, height, frameCount, maxBytes, maxFrames }) {
  if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > maxFrames) return false;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return false;
  return width * height * 4 * frameCount <= maxBytes;
}

const api = { frameIndexAt, framesFitBudget, timelineFromDurations };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttGifAnimation = api;
})(globalThis);
