'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const SENSITIVE_KEY = /(token|senha|password|secret|invite|convite|image|imagem|sdp|candidate|message|mensagem|texto|url|link)/iu;

function redact(value, depth = 0) {
  if (depth > 4) return '[depth]';
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redact(item, depth + 1));
  if (value && typeof value === 'object') {
    const output = {};
    for (const [key, item] of Object.entries(value)) {
      output[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : redact(item, depth + 1);
    }
    return output;
  }
  if (typeof value === 'string' && value.length > 500) return `${value.slice(0, 500)}…`;
  return value;
}

function pseudonymizeIp(ip, salt) {
  return `ip-${crypto.createHash('sha256').update(String(salt)).update(String(ip || 'unknown')).digest('hex').slice(0, 12)}`;
}

// Structured JSONL logger with size rotation, privacy redaction and periodic
// metric aggregation. Every failure is contained: the VTT keeps running.
function createLogger({
  directory,
  maxFileBytes = 5 * 1024 * 1024,
  maxFiles = 5,
  salt = crypto.randomBytes(16).toString('hex'),
  allowFullIp = false,
  flushMs = 10_000,
  now = Date.now,
} = {}) {
  if (!directory) throw new Error('Diretório de logs não informado.');
  const currentFile = path.join(directory, 'vtt.log');
  const rotated = (index) => path.join(directory, `vtt.${index}.log`);
  let closed = false;
  let failure = null;
  let bytes = 0;
  let writing = Promise.resolve();
  const metrics = new Map();
  const ready = fsp.mkdir(directory, { recursive: true })
    .then(() => fsp.stat(currentFile).then((stat) => { bytes = stat.size; }).catch(() => { bytes = 0; }))
    .catch((error) => { failure = error.message; });
  const timer = setInterval(() => { void flushMetrics(); }, flushMs);
  timer.unref?.();

  async function rotate() {
    await fsp.rm(rotated(maxFiles), { force: true });
    for (let index = maxFiles - 1; index >= 1; index -= 1) {
      await fsp.rename(rotated(index), rotated(index + 1)).catch(() => {});
    }
    await fsp.rename(currentFile, rotated(1)).catch(() => {});
    bytes = 0;
  }

  function enqueue(line) {
    if (closed || failure) return Promise.resolve(false);
    writing = writing.then(async () => {
      await ready;
      if (failure) return;
      const data = `${line}\n`;
      const length = Buffer.byteLength(data);
      if (bytes + length > maxFileBytes) await rotate();
      await fsp.appendFile(currentFile, data);
      bytes += length;
    }).catch((error) => { failure = error.message; });
    return writing;
  }

  function log(level, category, event, data = {}) {
    return enqueue(JSON.stringify({
      ts: new Date(now()).toISOString(),
      level,
      category,
      event,
      data: redact(data),
    }));
  }

  function aggregate(bucket, sample = {}) {
    const entry = metrics.get(bucket) || {
      count: 0, bytes: 0, minBytes: Infinity, maxBytes: 0, durationMs: 0, errors: 0,
    };
    entry.count += 1;
    if (Number.isFinite(sample.bytes)) {
      entry.bytes += sample.bytes;
      entry.minBytes = Math.min(entry.minBytes, sample.bytes);
      entry.maxBytes = Math.max(entry.maxBytes, sample.bytes);
    }
    if (Number.isFinite(sample.durationMs)) entry.durationMs += sample.durationMs;
    if (sample.error) entry.errors += 1;
    metrics.set(bucket, entry);
  }

  function flushMetrics() {
    if (!metrics.size) return Promise.resolve();
    const entries = [...metrics.entries()];
    metrics.clear();
    return Promise.all(entries.map(([bucket, entry]) => log('info', 'metrics', bucket, {
      count: entry.count,
      bytes: entry.bytes,
      minBytes: entry.minBytes === Infinity ? 0 : entry.minBytes,
      avgBytes: entry.count ? Math.round(entry.bytes / entry.count) : 0,
      maxBytes: entry.maxBytes,
      avgDurationMs: entry.count ? Math.round((entry.durationMs / entry.count) * 100) / 100 : 0,
      errors: entry.errors,
    })));
  }

  return {
    directory,
    log,
    info: (category, event, data) => log('info', category, event, data),
    warn: (category, event, data) => log('warn', category, event, data),
    error: (category, event, data) => log('error', category, event, data),
    aggregate,
    flushMetrics,
    ip(value) {
      if (allowFullIp) return value;
      return pseudonymizeIp(value, salt);
    },
    state() {
      return { enabled: !closed && !failure, directory, error: failure };
    },
    async close() {
      clearInterval(timer);
      await flushMetrics();
      await writing;
      closed = true;
    },
  };
}

module.exports = { createLogger, pseudonymizeIp, redact };
