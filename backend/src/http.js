"use strict";
/** Small HTTP helpers shared by the route modules. No dependencies. */
const fs = require("fs");
const path = require("path");

function sendJson(res, status, obj, origin) {
  const body = JSON.stringify(obj);
  // Echo the caller's Origin (the extension pages send withCredentials on
  // some calls, and a credentialed response with "*" is blocked by the
  // browser). Fall back to "*" for non-browser callers like curl.
  const allowOrigin = origin || "*";
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  });
  res.end(body);
}
function envelope(data, meta) {
  const o = { code: 0, message: "ok", data };
  if (meta !== undefined) o.meta = meta;
  return o;
}
function errEnvelope(code, message) {
  return { code, message, data: null };
}
function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
/**
 * Read the request body, refusing anything larger than `maxBytes`.
 * Rejects with an Error carrying statusCode 413 so the caller can answer and
 * drop the connection instead of buffering an arbitrarily large upload.
 */
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const limit = Number(maxBytes) > 0 ? Number(maxBytes) : 0;
    const tooLarge = () => {
      const e = new Error("request body too large");
      e.statusCode = 413;
      return e;
    };
    if (limit && Number(req.headers["content-length"] || 0) > limit) return reject(tooLarge());
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on("data", (c) => {
      if (settled) return;
      size += c.length;
      if (limit && size > limit) {
        settled = true;
        return reject(tooLarge());
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on("error", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.alloc(0));
    });
  });
}
function parseBody(req, raw) {
  const ct = (req.headers["content-type"] || "").toLowerCase();
  if (ct.includes("application/json")) {
    try {
      const o = JSON.parse(raw.toString("utf8") || "{}");
      // Handlers destructure the body; a JSON null/number would throw.
      return o && typeof o === "object" ? o : {};
    } catch (e) { return {}; }
  }
  if (ct.includes("application/x-www-form-urlencoded")) {
    const o = {};
    for (const [k, v] of new URLSearchParams(raw.toString("utf8"))) o[k] = v;
    return o;
  }
  return {};
}
/** Minimal multipart/form-data parser: {fields, files:[{name, filename, type, data}]} */
function parseMultipart(req, raw) {
  const ct = req.headers["content-type"] || "";
  const m = /boundary=(?:"([^"]+)"|([^;]+))/.exec(ct);
  const out = { fields: {}, files: [] };
  if (!m) return out;
  const boundary = Buffer.from("--" + (m[1] || m[2]).trim());
  const parts = [];
  let start = 0;
  while (true) {
    const idx = raw.indexOf(boundary, start);
    if (idx === -1) break;
    parts.push(idx);
    start = idx + boundary.length;
    if (raw[start] === 45 && raw[start + 1] === 45) break;
  }
  for (let i = 0; i + 1 < parts.length; i++) {
    let seg = raw.slice(parts[i] + boundary.length, parts[i + 1]);
    if (seg[0] === 13 && seg[1] === 10) seg = seg.slice(2);
    if (seg[seg.length - 2] === 13 && seg[seg.length - 1] === 10) seg = seg.slice(0, -2);
    const headEnd = seg.indexOf(Buffer.from("\r\n\r\n"));
    if (headEnd === -1) continue;
    const head = seg.slice(0, headEnd).toString("utf8");
    const body = seg.slice(headEnd + 4);
    const disp = /Content-Disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?/i.exec(head);
    if (!disp) continue;
    const typeM = /Content-Type:\s*([^\r\n]+)/i.exec(head);
    if (disp[2] !== undefined) {
      out.files.push({ name: disp[1], filename: disp[2], type: (typeM && typeM[1].trim()) || "application/octet-stream", data: body });
    } else {
      out.fields[disp[1]] = body.toString("utf8");
    }
  }
  return out;
}
/** Replace every character outside the storage alphabet. NOT a path guard:
 * "." and "/" survive, so always resolve the result through safeJoin(). */
function safeKey(key) {
  return String(key).replace(/[^a-zA-Z0-9._\-/]/g, "_");
}
/**
 * Canonical form of a client-supplied storage key, or null when the key
 * could address anything outside its own directory. Segments are sanitized
 * to the storage alphabet; empty, "." / ".." and dot-leading segments,
 * backslashes, NULs and absolute paths are refused outright rather than
 * rewritten, so a traversal attempt never turns into a "valid" key.
 */
function normalizeKey(key) {
  if (typeof key !== "string" || !key || key.length > 512) return null;
  if (key.includes("\0") || key.includes("\\")) return null;
  const out = [];
  for (const raw of key.split("/")) {
    if (!raw || raw === "." || raw === ".." || raw.startsWith(".")) return null;
    const seg = raw.replace(/[^a-zA-Z0-9._\-]/g, "_");
    if (seg.length > 200) return null;
    out.push(seg);
  }
  if (!out.length || out.length > 12) return null;
  return out.join("/");
}
/** One safe path segment taken from an untrusted file name (basename only). */
function safeSegment(name, fallback) {
  const base = String(name == null ? "" : name).split(/[\\/]/).pop() || "";
  const seg = base.replace(/[^a-zA-Z0-9._\-]/g, "_").replace(/^\.+/, "").slice(0, 120);
  return seg || fallback || "file";
}
const MIME = {
  ".js": "text/javascript", ".json": "application/json", ".html": "text/html",
  ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp",
  ".gif": "image/gif", ".ico": "image/x-icon", ".txt": "text/plain",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
  ".map": "application/json", ".wasm": "application/wasm",
};
function serveFile(res, filePath, fallbackPath, opts) {
  const o = opts || {};
  if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, Object.assign({
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": o.cacheControl || "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    }, o.headers || {}));
    if (o.head) { res.end(); return true; }
    fs.createReadStream(filePath).pipe(res);
    return true;
  }
  if (fallbackPath) return serveFile(res, fallbackPath, null, o);
  return false;
}
/** Join `rel` under `base`, rejecting anything that escapes `base`. */
function safeJoin(base, rel) {
  const s = String(rel);
  if (s.includes("\0")) return null;
  const root = path.resolve(base);
  const p = path.resolve(root, s.replace(/^\/+/, ""));
  if (p !== root && !p.startsWith(root + path.sep)) return null;
  return p;
}
/** decodeURIComponent that reports malformed input as null instead of throwing. */
function safeDecode(s) {
  try { return decodeURIComponent(s); } catch (e) { return null; }
}

/* Headers for bytes that originate outside this repository (uploads, icons
 * fetched from arbitrary sites). The declared type is always one we sniffed;
 * nosniff plus a sandboxing CSP keeps an SVG or a mislabelled document from
 * running script in this origin when someone opens the URL directly. */
const UNTRUSTED_CONTENT_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
};

module.exports = {
  sendJson, envelope, errEnvelope, b64url,
  readBody, parseBody, parseMultipart, safeKey, normalizeKey, safeSegment,
  serveFile, safeJoin, safeDecode, MIME, UNTRUSTED_CONTENT_HEADERS,
};
