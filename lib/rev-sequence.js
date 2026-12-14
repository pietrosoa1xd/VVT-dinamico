(function expose(root) {
'use strict';

// Monotonic revision handling shared by snapshots and movement deltas.
// A delta is applied only when it is exactly the next revision; stale ones are
// dropped and gaps trigger a full synchronization.
function classify(rev, lastRev) {
  if (!Number.isInteger(rev)) return 'ignore';
  if (!Number.isInteger(lastRev)) return 'apply';
  if (rev <= lastRev) return 'ignore';
  if (rev === lastRev + 1) return 'apply';
  return 'gap';
}

function acceptSnapshot(rev, lastRev) {
  if (!Number.isInteger(rev) || !Number.isInteger(lastRev)) return true;
  return rev >= lastRev;
}

function buffer(bufferMap, delta, limit = 200) {
  if (!delta || !Number.isInteger(delta.rev) || bufferMap.size >= limit) return false;
  bufferMap.set(delta.rev, delta);
  return true;
}

// Applies buffered deltas in revision order, stopping at the first gap.
function drain(bufferMap, lastRev, apply) {
  let rev = lastRev;
  for (const key of [...bufferMap.keys()].sort((a, b) => a - b)) {
    const delta = bufferMap.get(key);
    if (key <= rev) {
      bufferMap.delete(key);
      continue;
    }
    if (key !== rev + 1) break;
    apply(delta);
    rev = key;
    bufferMap.delete(key);
  }
  return rev;
}

const api = { acceptSnapshot, buffer, classify, drain };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttRevSequence = api;
})(globalThis);
