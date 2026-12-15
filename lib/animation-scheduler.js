(function expose(root) {
'use strict';

// One centralized frame loop for canvas animations that cannot be expressed
// as CSS animations (animated GIFs drawn into the board canvas). The loop is
// throttled to a target interval and stops as soon as isActive() is false, so
// an idle board costs nothing and each animated token never gets its own loop.
function createAnimationScheduler({
  isActive,
  draw,
  intervalMs = 80,
  now = () => performance.now(),
  requestFrame = (callback) => requestAnimationFrame(callback),
  cancelFrame = (handle) => cancelAnimationFrame(handle),
} = {}) {
  if (typeof isActive !== 'function' || typeof draw !== 'function') {
    throw new Error('Agendador de animação exige isActive e draw.');
  }
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error('Intervalo de animação inválido.');
  let frame = null;
  let lastDrawAt = -Infinity;

  const tick = () => {
    frame = null;
    if (!isActive()) return;
    const timestamp = now();
    if (timestamp - lastDrawAt >= intervalMs) {
      lastDrawAt = timestamp;
      draw();
    }
    frame = requestFrame(tick);
  };

  return {
    get running() {
      return frame !== null;
    },
    // Evaluate the current need: start the single loop or stop it. Safe to
    // call on every board redraw; repeated calls while running are no-ops.
    sync() {
      if (!isActive()) {
        this.stop();
        return;
      }
      if (frame !== null) return;
      // Draw on the first frame after (re)starting instead of waiting a full
      // interval; subsequent frames are throttled.
      lastDrawAt = now() - intervalMs;
      frame = requestFrame(tick);
    },
    stop() {
      if (frame !== null) cancelFrame(frame);
      frame = null;
      lastDrawAt = -Infinity;
    },
  };
}

const api = { createAnimationScheduler };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttAnimationScheduler = api;
})(globalThis);
