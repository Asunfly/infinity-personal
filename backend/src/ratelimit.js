"use strict";
/**
 * Tiny in-process sliding-window limiter for the auth endpoints.
 *
 * This is a single-node private service, so an in-memory map is enough; the
 * counters reset when the process restarts and are not shared across
 * instances. Keys are "<scope>:<remote address>".
 */
const buckets = new Map();

function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now >= b.reset) {
    b = { count: 0, reset: now + windowMs };
    buckets.set(key, b);
  }
  b.count += 1;
  if (b.count > limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((b.reset - now) / 1000)) };
  }
  return { ok: true, retryAfter: 0 };
}

const timer = setInterval(() => {
  const now = Date.now();
  for (const [key, b] of buckets) {
    if (now >= b.reset) buckets.delete(key);
  }
}, 60 * 1000);
if (timer.unref) timer.unref();

module.exports = { rateLimit };
