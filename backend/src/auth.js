"use strict";
/** JWT (HS256, hand-rolled, no dependencies) + Bearer auth helper. */
const crypto = require("crypto");
const { b64url } = require("./http");
const { cfg } = require("./config");
const { getJwtSecret, createRefreshToken, rotateRefreshToken, revokeRefreshTokens } = require("./db");

function signJwt(uid, ttlSec) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({
    uid, iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + ttlSec,
  }));
  const sig = b64url(crypto.createHmac("sha256", getJwtSecret()).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${sig}`;
}
function verifyJwt(token) {
  try {
    const [h, p, s] = token.split(".");
    if (!h || !p || !s) return null;
    const expect = b64url(crypto.createHmac("sha256", getJwtSecret()).update(`${h}.${p}`).digest());
    if (s !== expect) return null;
    const payload = JSON.parse(Buffer.from(p.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    if (payload.exp && payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch (e) { return null; }
}
function issueTokens(uid) {
  const token = signJwt(uid, cfg.jwtExpiresDays * 24 * 3600);
  // Opaque, hashed-at-rest refresh token. Rotation happens in
  // /v2/refresh_token; a used/revoked token can never be replayed.
  const refreshToken = createRefreshToken(uid, cfg.jwtExpiresDays * 24 * 3600);
  return { token, refreshToken };
}
/** Returns the uid from Authorization/i-token Bearer, or null. */
function authUid(req) {
  const h = req.headers["authorization"] || req.headers["i-token"] || "";
  const m = /^Bearer\s+(.+)$/.exec(h);
  if (!m) return null;
  const payload = verifyJwt(m[1]);
  return payload ? payload.uid : null;
}

/* ---- upload tokens (HMAC-signed, scoped to a key prefix) ------------- */
/* Token shape: base64url(JSON {p: prefix, e: expSeconds}).base64url(HMAC).
 * The OSS upload host verifies the signature, the expiry, and that the
 * uploaded key starts with the token's prefix — so a token minted for one
 * prefix cannot be used to write anywhere else. */
function signUploadToken(prefix, ttlSec) {
  const payload = b64url(JSON.stringify({ p: prefix, e: Math.floor(Date.now() / 1000) + ttlSec }));
  const sig = b64url(crypto.createHmac("sha256", getJwtSecret()).update(payload).digest());
  return `${payload}.${sig}`;
}
function verifyUploadToken(token) {
  try {
    const [payload, sig] = String(token || "").split(".");
    if (!payload || !sig) return null;
    const expect = b64url(crypto.createHmac("sha256", getJwtSecret()).update(payload).digest());
    const a = Buffer.from(sig), b = Buffer.from(expect);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const o = JSON.parse(Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    if (!o.p || !o.e || o.e * 1000 < Date.now()) return null;
    return { prefix: o.p, exp: o.e };
  } catch (e) { return null; }
}

/* Signed read tokens for private /files/sync/... backups. The client fetches
 * these URLs without an Authorization header (img/download paths), so the
 * URL itself must carry an HMAC bound to the exact object key. */
function signFileToken(key, ttlSec) {
  return signUploadToken(`files/${key}`, ttlSec);
}
function verifyFileToken(key, token) {
  const v = verifyUploadToken(token);
  return !!v && v.prefix === `files/${key}`;
}

module.exports = { signJwt, verifyJwt, issueTokens, rotateRefreshToken, revokeRefreshTokens, authUid, signUploadToken, verifyUploadToken, signFileToken, verifyFileToken };
