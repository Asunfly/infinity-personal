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
function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", () => resolve(Buffer.alloc(0)));
  });
}
function parseBody(req, raw) {
  const ct = (req.headers["content-type"] || "").toLowerCase();
  if (ct.includes("application/json")) {
    try { return JSON.parse(raw.toString("utf8") || "{}"); } catch (e) { return {}; }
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
    const disp = /Content-Disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?/.exec(head);
    if (!disp) continue;
    const typeM = /Content-Type:\s*([^\r\n]+)/.exec(head);
    if (disp[2] !== undefined) {
      out.files.push({ name: disp[1], filename: disp[2], type: (typeM && typeM[1].trim()) || "application/octet-stream", data: body });
    } else {
      out.fields[disp[1]] = body.toString("utf8");
    }
  }
  return out;
}
function safeKey(key) {
  return String(key).replace(/[^a-zA-Z0-9._\-/]/g, "_");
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
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": o.cacheControl || "public, max-age=3600",
    });
    if (o.head) { res.end(); return true; }
    fs.createReadStream(filePath).pipe(res);
    return true;
  }
  if (fallbackPath) return serveFile(res, fallbackPath, null, o);
  return false;
}
/** Join `rel` under `base`, rejecting anything that escapes `base`. */
function safeJoin(base, rel) {
  const root = path.resolve(base);
  const p = path.resolve(root, String(rel).replace(/^\/+/, ""));
  if (p !== root && !p.startsWith(root + path.sep)) return null;
  return p;
}

module.exports = {
  sendJson, envelope, errEnvelope, b64url,
  readBody, parseBody, parseMultipart, safeKey, serveFile, safeJoin, MIME,
};
