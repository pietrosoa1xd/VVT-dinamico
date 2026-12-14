'use strict';

// Counts failed entry attempts per key inside a sliding window. Successful
// entries never call fail(), so they do not consume the budget of other
// players sharing the same IP.
function createJoinFailureLimiter({
  maxFailures = 20, windowMs = 60_000, now = Date.now, maxEntries = 1024,
} = {}) {
  const records = new Map();

  function prune(timestamp) {
    for (const [key, record] of records) {
      if (timestamp - record.start >= windowMs) records.delete(key);
    }
  }

  return {
    blocked(key) {
      const timestamp = now();
      const record = records.get(key);
      if (!record) return false;
      if (timestamp - record.start >= windowMs) {
        records.delete(key);
        return false;
      }
      return record.count >= maxFailures;
    },
    fail(key) {
      const timestamp = now();
      let record = records.get(key);
      if (!record || timestamp - record.start >= windowMs) {
        record = { start: timestamp, count: 0 };
        records.set(key, record);
      }
      record.count += 1;
      if (records.size > maxEntries) prune(timestamp);
      return record.count;
    },
    prune() {
      prune(now());
    },
    size() {
      return records.size;
    },
  };
}

module.exports = { createJoinFailureLimiter };
