"use strict";
/**
 * Tiny in-process fixed-window limiter for the auth and outbound-fetch
 * endpoints.
 *
 * This is a single-node private service, so an in-memory map is enough; the
 * counters reset when the process restarts and are not shared across
 * instances. Keys are "<scope>:<client address>" or "<scope>:<account>".
 */
const buckets = new Map();
const MAX_BUCKETS = 50000;

/** `cost` lets one window budget something other than requests (bytes). */
function rateLimit(key, limit, windowMs, cost) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now >= b.reset) {
    // A flood of distinct keys must not grow the map without bound.
    if (!b && buckets.size >= MAX_BUCKETS) sweep(now);
    b = { count: 0, reset: now + windowMs };
    buckets.set(key, b);
  }
  b.count += cost === undefined ? 1 : Math.max(0, Number(cost) || 0);
  if (b.count > limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((b.reset - now) / 1000)) };
  }
  return { ok: true, retryAfter: 0 };
}
function sweep(now) {
  for (const [key, b] of buckets) {
    if (now >= b.reset) buckets.delete(key);
  }
  // Still full of live windows: drop the oldest insertions.
  if (buckets.size >= MAX_BUCKETS) {
    let n = Math.ceil(MAX_BUCKETS / 10);
    for (const key of buckets.keys()) {
      buckets.delete(key);
      if (--n <= 0) break;
    }
  }
}

const timer = setInterval(() => sweep(Date.now()), 60 * 1000);
if (timer.unref) timer.unref();

module.exports = { rateLimit };
