(function expose(root) {
'use strict';

// Hysteresis for the microphone activity indicator: a short spike must not
// start it and a short pause must not stop it. Pending changes are replaced
// (effectively cancelled) as soon as the signal changes back.
function createVoiceActivity({ startMs = 150, stopMs = 500, threshold = 0.035 } = {}) {
  let speaking = false;
  let pending = null;

  return {
    get speaking() {
      return speaking;
    },
    update(energy, micEnabled, timestamp = Date.now()) {
      const active = Boolean(micEnabled) && Number.isFinite(energy) && energy > threshold;
      if (active === speaking) {
        pending = null;
        return null;
      }
      if (!pending || pending.value !== active) pending = { value: active, since: timestamp };
      if (timestamp - pending.since < (active ? startMs : stopMs)) return null;
      speaking = active;
      pending = null;
      return speaking;
    },
    reset() {
      speaking = false;
      pending = null;
    },
  };
}

const api = { createVoiceActivity };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttVoiceActivity = api;
})(globalThis);
