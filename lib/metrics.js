'use strict';

const MAX_SAMPLES = 500;

// Small in-memory aggregate for the Master diagnostics panel. It never stores
// event payloads, only counters and bounded duration samples.
function createMetrics({ percentileMinSamples = 20 } = {}) {
  const state = {
    snapshots: { count: 0, bytes: 0, maxBytes: 0, durationMs: 0, last: null },
    deltas: { count: 0, bytes: 0, minBytes: 0, maxBytes: 0, durationMs: 0, tokens: 0, lastRev: null },
    movements: { accepted: 0, rejected: 0, durationMs: 0 },
    syncs: 0,
    gaps: 0,
    transportFailures: 0,
    tunnel: null,
  };
  const deltaSamples = [];
  const movementSamples = [];
  const addSample = (list, value) => {
    list.push(value);
    if (list.length > MAX_SAMPLES) list.shift();
  };
  const percentile = (list, p) => {
    if (list.length < percentileMinSamples) return null;
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  };

  return {
    snapshot(sample = {}) {
      const entry = state.snapshots;
      entry.count += 1;
      const bytes = Number.isFinite(sample.bytes) ? sample.bytes : 0;
      entry.bytes += bytes;
      entry.maxBytes = Math.max(entry.maxBytes, bytes);
      if (Number.isFinite(sample.durationMs)) entry.durationMs += sample.durationMs;
      entry.last = {
        bytes,
        tokens: sample.tokens || 0,
        characters: sample.characters || 0,
        fog: sample.fog === true,
        messages: sample.messages === true,
        at: Date.now(),
      };
    },
    delta(sample = {}) {
      const entry = state.deltas;
      const bytes = Number.isFinite(sample.bytes) ? sample.bytes : 0;
      entry.count += 1;
      entry.bytes += bytes;
      entry.minBytes = entry.count === 1 ? bytes : Math.min(entry.minBytes, bytes);
      entry.maxBytes = Math.max(entry.maxBytes, bytes);
      entry.tokens += sample.tokens || 0;
      if (Number.isFinite(sample.durationMs)) {
        entry.durationMs += sample.durationMs;
        addSample(deltaSamples, sample.durationMs);
      }
      if (Number.isInteger(sample.rev)) entry.lastRev = sample.rev;
    },
    movement(sample = {}) {
      const entry = state.movements;
      if (sample.accepted) entry.accepted += 1;
      else entry.rejected += 1;
      if (Number.isFinite(sample.durationMs)) {
        entry.durationMs += sample.durationMs;
        addSample(movementSamples, sample.durationMs);
      }
    },
    sync() { state.syncs += 1; },
    gap() { state.gaps += 1; },
    transportFailure() { state.transportFailures += 1; },
    tunnel(tunnelState = {}) {
      state.tunnel = {
        provider: tunnelState.provider || null,
        status: tunnelState.status || null,
        lastCheckAt: tunnelState.lastCheckAt || null,
        consecutiveFailures: tunnelState.consecutiveFailures || 0,
        providerChangedAt: tunnelState.providerChangedAt || null,
        urlChangedAt: tunnelState.urlChangedAt || null,
        restartAttempts: tunnelState.restartAttempts || 0,
      };
    },
    summary() {
      const snapshots = state.snapshots;
      const deltas = state.deltas;
      const movements = state.movements;
      return {
        snapshots: {
          ...snapshots,
          avgBytes: snapshots.count ? Math.round(snapshots.bytes / snapshots.count) : 0,
          avgDurationMs: snapshots.count ? Math.round((snapshots.durationMs / snapshots.count) * 100) / 100 : 0,
        },
        deltas: {
          ...deltas,
          avgBytes: deltas.count ? Math.round(deltas.bytes / deltas.count) : 0,
          avgDurationMs: deltas.count ? Math.round((deltas.durationMs / deltas.count) * 100) / 100 : 0,
          p95DurationMs: percentile(deltaSamples, 0.95),
          p99DurationMs: percentile(deltaSamples, 0.99),
        },
        movements: {
          ...movements,
          avgDurationMs: (movements.accepted + movements.rejected)
            ? Math.round((movements.durationMs / (movements.accepted + movements.rejected)) * 100) / 100
            : 0,
          p95DurationMs: percentile(movementSamples, 0.95),
        },
        syncs: state.syncs,
        gaps: state.gaps,
        transportFailures: state.transportFailures,
        tunnel: state.tunnel,
      };
    },
  };
}

module.exports = { createMetrics };
