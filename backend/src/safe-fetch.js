"use strict";
/**
 * Outbound HTTP for URLs that come from request parameters (site titles,
 * favicons, fetched icons). Zero dependencies.
 *
 * A plain `dns.lookup()` check followed by `fetch()` is not an SSRF guard:
 * the name can resolve differently for the real connection (DNS rebinding)
 * and `redirect: "follow"` walks to hosts nobody checked. Here the address
 * is validated inside the socket's own lookup, so the connection can only go
 * to an address that passed; redirects are followed manually and every hop
 * is validated the same way; IP-literal hosts (which skip DNS entirely) are
 * checked up front. The body is capped while streaming, so an oversized or
 * endless response is dropped instead of buffered.
 */
const http = require("node:http");
const https = require("node:https");
const dns = require("node:dns");
const net = require("node:net");
const zlib = require("node:zlib");

const DEFAULT_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36";

function v4Private(p) {
  if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
  if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // 100.64/10 CGNAT
  if (p[0] === 169 && p[1] === 254) return true; // link-local, cloud metadata
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
  if (p[0] === 192 && p[1] === 168) return true;
  if (p[0] === 192 && p[1] === 0 && (p[2] === 0 || p[2] === 2)) return true; // IETF / TEST-NET-1
  if (p[0] === 192 && p[1] === 88 && p[2] === 99) return true; // 6to4 relay
  if (p[0] === 198 && (p[1] === 18 || p[1] === 19)) return true; // benchmarking
  if (p[0] === 198 && p[1] === 51 && p[2] === 100) return true; // TEST-NET-2
  if (p[0] === 203 && p[1] === 0 && p[2] === 113) return true; // TEST-NET-3
  if (p[0] >= 224) return true; // multicast + reserved + broadcast
  return false;
}
function parseV4(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.some((x) => x > 255) ? null : p;
}
/** Expand an IPv6 literal to 8 hextets, or null when it is not one. */
function parseV6(input) {
  let s = String(input).toLowerCase().replace(/^\[|\]$/g, "");
  const zone = s.indexOf("%");
  if (zone !== -1) s = s.slice(0, zone);
  if (!s.includes(":")) return null;
  let tail = null;
  const lastColon = s.lastIndexOf(":");
  if (s.slice(lastColon + 1).includes(".")) {
    tail = parseV4(s.slice(lastColon + 1));
    if (!tail) return null;
    s = s.slice(0, lastColon + 1) + "0:0";
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 && head.length !== 8) return null;
  if (head.length + rest.length > 8) return null;
  const mid = halves.length === 2 ? new Array(8 - head.length - rest.length).fill("0") : [];
  const out = [];
  for (const h of head.concat(mid, rest)) {
    if (!/^[0-9a-f]{1,4}$/.test(h)) return null;
    out.push(parseInt(h, 16));
  }
  if (out.length !== 8) return null;
  if (tail) { out[6] = (tail[0] << 8) | tail[1]; out[7] = (tail[2] << 8) | tail[3]; }
  return out;
}
function embeddedV4(h) {
  return [h[6] >> 8, h[6] & 0xff, h[7] >> 8, h[7] & 0xff];
}
/** True for every address that is not a routable public unicast address. */
function isPrivateIp(addr) {
  if (!addr || typeof addr !== "string") return true;
  const v4 = parseV4(addr);
  if (v4) return v4Private(v4);
  const h = parseV6(addr);
  if (!h) return true; // not an address at all: refuse
  const zeroPrefix = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
  if (zeroPrefix && h[5] === 0 && h[6] === 0 && h[7] <= 1) return true; // :: and ::1
  if (zeroPrefix && (h[5] === 0xffff || h[5] === 0)) return v4Private(embeddedV4(h)); // v4-mapped / compatible
  if (h[0] === 0x64 && h[1] === 0xff9b) return v4Private(embeddedV4(h)); // NAT64
  if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((h[0] & 0xff00) === 0xff00) return true; // multicast
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // documentation
  if (h[0] === 0x2002) return v4Private([h[1] >> 8, h[1] & 0xff, h[2] >> 8, h[2] & 0xff]); // 6to4
  return false;
}

function blocked(message) {
  const e = new Error(message);
  e.code = "EBLOCKED";
  return e;
}
/** dns.lookup replacement that only ever yields public addresses. */
function guardedLookup(hostname, options, callback) {
  if (typeof options === "function") { callback = options; options = {}; }
  const opts = Object.assign({}, typeof options === "number" ? { family: options } : options, { all: true });
  dns.lookup(hostname, opts, (err, addrs) => {
    if (err) return callback(err);
    const list = (Array.isArray(addrs) ? addrs : [{ address: addrs, family: net.isIP(String(addrs)) }])
      .filter((a) => a && a.address);
    if (!list.length) return callback(blocked(`no address for ${hostname}`));
    if (list.some((a) => isPrivateIp(a.address))) {
      return callback(blocked(`refusing non-public address for ${hostname}`));
    }
    if (options && options.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}
/** Validate a URL before any network activity. Returns the URL or throws. */
function checkUrl(raw) {
  let u;
  try { u = raw instanceof URL ? raw : new URL(String(raw)); } catch (e) { throw blocked("invalid url"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw blocked(`unsupported protocol ${u.protocol}`);
  if (u.username || u.password) throw blocked("credentials in url are not allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host) throw blocked("empty host");
  // IP literals never go through DNS, so the lookup guard would not see them.
  if (net.isIP(host) && isPrivateIp(host)) throw blocked(`refusing non-public address ${host}`);
  return u;
}

function decoderFor(encoding) {
  const e = String(encoding || "").trim().toLowerCase();
  if (e === "gzip" || e === "x-gzip") return zlib.createGunzip();
  if (e === "deflate") return zlib.createInflate();
  if (e === "br") return zlib.createBrotliDecompress();
  return null;
}

function requestOnce(u, opts) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http;
    let settled = false;
    let timer = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const req = mod.request(u, {
      method: "GET",
      agent: false,
      lookup: guardedLookup,
      headers: Object.assign({
        "user-agent": DEFAULT_UA,
        accept: "*/*",
        "accept-encoding": "gzip, deflate, br",
      }, opts.headers || {}),
    }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return finish(resolve, { redirect: res.headers.location, status });
      }
      if (Number(res.headers["content-length"] || 0) > opts.maxBytes) {
        req.destroy();
        return finish(reject, new Error("response too large"));
      }
      const decoder = decoderFor(res.headers["content-encoding"]);
      const stream = decoder ? res.pipe(decoder) : res;
      const chunks = [];
      let size = 0;
      stream.on("data", (c) => {
        size += c.length;
        if (size > opts.maxBytes) {
          req.destroy();
          return finish(reject, new Error("response too large"));
        }
        chunks.push(c);
      });
      stream.on("end", () => finish(resolve, { status, headers: res.headers, body: Buffer.concat(chunks) }));
      stream.on("error", (e) => { req.destroy(); finish(reject, e); });
      res.on("error", (e) => finish(reject, e));
    });
    timer = setTimeout(() => {
      req.destroy();
      finish(reject, new Error("request timed out"));
    }, opts.timeoutMs);
    req.on("error", (e) => finish(reject, e));
    req.end();
  });
}

/**
 * GET `url` if, and only if, every hop resolves to public addresses.
 * Resolves {status, ok, headers, body, url}; rejects on blocked targets,
 * timeouts, oversized bodies and redirect loops. `timeoutMs` bounds the
 * whole exchange including redirects.
 */
async function safeFetch(url, options) {
  const o = options || {};
  const opts = {
    timeoutMs: Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : 5000,
    maxBytes: Number(o.maxBytes) > 0 ? Number(o.maxBytes) : 1024 * 1024,
    headers: o.headers || {},
  };
  const maxRedirects = Number.isInteger(o.maxRedirects) ? o.maxRedirects : 4;
  const deadline = Date.now() + opts.timeoutMs;
  let current = checkUrl(url);
  for (let hop = 0; ; hop++) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error("request timed out");
    const r = await requestOnce(current, Object.assign({}, opts, { timeoutMs: left }));
    if (r.redirect === undefined) {
      return {
        status: r.status,
        ok: r.status >= 200 && r.status < 300,
        headers: r.headers,
        body: r.body,
        url: current.toString(),
      };
    }
    if (hop >= maxRedirects) throw new Error("too many redirects");
    let next;
    try { next = new URL(r.redirect, current); } catch (e) { throw blocked("invalid redirect target"); }
    current = checkUrl(next);
  }
}

/** Advisory pre-check (true when the name resolves only to public addresses).
 * Not sufficient on its own; safeFetch re-validates at connection time. */
async function hostIsPublic(hostname) {
  const host = String(hostname || "").replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (net.isIP(host)) return !isPrivateIp(host);
  try {
    const addrs = await dns.promises.lookup(host, { all: true });
    return !!addrs && addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  } catch (e) { return false; }
}

module.exports = { safeFetch, checkUrl, isPrivateIp, hostIsPublic, guardedLookup, parseV6 };
