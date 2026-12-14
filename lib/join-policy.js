(function expose(root) {
'use strict';

const MAX_JOIN_WAIT_MS = 90_000;
const INITIAL_ACK_TIMEOUT_MS = 30_000;
const CONNECTED_EXTENSION_MS = 15_000;
const DISCONNECTED_RETRY_MS = 1_000;
const PENDING_RETRY_MS = 500;

// How long to wait before the next entry attempt. `null` means stop.
// A slow ACK while the socket is still connected extends the wait instead of
// immediately resending the full entry.
function retryDelay({
  errorCode = null, socketConnected = false, elapsedMs = 0, maxMs = MAX_JOIN_WAIT_MS,
} = {}) {
  const remaining = maxMs - elapsedMs;
  if (remaining <= 0) return null;
  if (errorCode === 'PENDING') return Math.min(PENDING_RETRY_MS, remaining);
  if (errorCode === 'ACK_TIMEOUT') {
    return Math.min(socketConnected ? CONNECTED_EXTENSION_MS : DISCONNECTED_RETRY_MS, remaining);
  }
  if (errorCode === 'SESSION_ALREADY_ACTIVE') return Math.min(DISCONNECTED_RETRY_MS, remaining);
  return null;
}

const api = { INITIAL_ACK_TIMEOUT_MS, MAX_JOIN_WAIT_MS, retryDelay };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttJoinPolicy = api;
})(globalThis);
