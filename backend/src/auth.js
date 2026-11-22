"use strict";
/** JWT (HS256, hand-rolled, no dependencies) + Bearer auth helper. */
const crypto = require("crypto");
const { b64url } = require("./http");
const { cfg } = require("./config");
const { getJwtSecret, createRefreshToken, rotateRefreshToken, revokeRefreshTokens, getTokenEpoch } = require("./db");

function hmac(data) {
  return b64url(crypto.createHmac("sha256", getJwtSecret()).update(data).digest());
}
function sameString(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
/* `ep` is the user's token epoch at issue time. The epoch is bumped when the
 * password changes, which invalidates every earlier access token without a
 * server-side session table (see authUid). */
function signJwt(uid, ttlSec, epoch) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({
    uid, iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + ttlSec,
    ep: Number(epoch) || 0,
  }));
  return `${header}.${payload}.${hmac(`${header}.${payload}`)}`;
}
function verifyJwt(token) {
  try {
    const parts = String(token).split(".");
    if (parts.length !== 3) return null;
    const [h, p, s] = parts;
    if (!h || !p || !s) return null;
    if (!sameString(s, hmac(`${h}.${p}`))) return null;
    const payload = JSON.parse(Buffer.from(p.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    if (!payload || typeof payload !== "object" || typeof payload.uid !== "string") return null;
    // Every token this service issues carries exp; one without it is not ours.
    if (typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch (e) { return null; }
}
function issueTokens(uid) {
  const token = signJwt(uid, cfg.jwtExpiresDays * 24 * 3600, getTokenEpoch(uid) || 0);
  // Opaque, hashed-at-rest refresh token, exchanged for a new pair in
  // /v2/refresh_token (see rotateRefreshToken in db.js for the rules).
  const refreshToken = createRefreshToken(uid, cfg.refreshExpiresDays * 24 * 3600);
  return { token, refreshToken };
}
/** Returns the uid from Authorization/i-token Bearer, or null. */
function authUid(req) {
  const h = req.headers["authorization"] || req.headers["i-token"] || "";
  const m = /^Bearer\s+(.+)$/.exec(h);
  if (!m) return null;
  const payload = verifyJwt(m[1]);
  if (!payload) return null;
  // Tokens from before the last password change carry a stale epoch.
  const epoch = getTokenEpoch(payload.uid);
  if (epoch !== null && (Number(payload.ep) || 0) !== epoch) return null;
  return payload.uid;
}

/* ---- scoped tokens (HMAC-signed, bound to a key prefix and a purpose) -- */
/* Token shape: base64url(JSON {p: prefix, e: expSeconds, k: kind}).base64url(HMAC).
 * `kind` separates the three uses of this signer — "upload" (write a key
 * under the prefix), "file" (read one private backup object) and "mock"
 * (mock OAuth proof). Without it a read token for files/sync/... would also
 * verify as an upload token, since all three share one signing key.
 * The upload host verifies signature, expiry, kind, and that the uploaded
 * key lies under the token's prefix. */
function signUploadToken(prefix, ttlSec, kind) {
  const payload = b64url(JSON.stringify({
    p: prefix, e: Math.floor(Date.now() / 1000) + ttlSec, k: kind || "upload",
  }));
  return `${payload}.${hmac(payload)}`;
}
function verifyUploadToken(token, kind) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    if (!payload || !sig) return null;
    if (!sameString(sig, hmac(payload))) return null;
    const o = JSON.parse(Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    if (!o || typeof o.p !== "string" || !o.p || typeof o.e !== "number" || o.e * 1000 < Date.now()) return null;
    if (o.k !== (kind || "upload")) return null;
    return { prefix: o.p, exp: o.e };
  } catch (e) { return null; }
}
/** True when `key` is something a token for `prefix` may address: the exact
 * object for a file-shaped prefix, anything below it for a directory. */
function prefixAllows(prefix, key) {
  if (typeof prefix !== "string" || typeof key !== "string" || !prefix || !key) return false;
  return prefix.endsWith("/") ? key.startsWith(prefix) && key.length > prefix.length : key === prefix;
}

/* ---- password storage -------------------------------------------------
 * The clients send MD5(password) as the password value (the extension has
 * always done that; the web registration page matches it). We store a
 * scrypt hash of that value, so a database leak does not expose the
 * client-side digest directly. Legacy rows written before this change hold
 * the raw client value; a successful login transparently upgrades them.
 */
const SCRYPT_N = 16384, SCRYPT_R = 8, SCRYPT_P = 1, SCRYPT_KEYLEN = 32;
function hashPassword(value) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(value), salt, SCRYPT_KEYLEN,
    { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }).toString("hex");
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${hash}`;
}
function verifyPassword(stored, provided) {
  try {
    if (!stored) return { ok: false, rehash: null };
    if (String(stored).startsWith("scrypt$")) {
      const parts = String(stored).split("$");
      if (parts.length !== 6) return { ok: false, rehash: null };
      const [, n, r, p, salt, hash] = parts;
      const expected = Buffer.from(hash, "hex");
      const actual = crypto.scryptSync(String(provided), salt, expected.length,
        { N: Number(n), r: Number(r), p: Number(p) });
      if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
        return { ok: false, rehash: null };
      }
      return { ok: true, rehash: null };
    }
    const a = Buffer.from(String(stored));
    const b = Buffer.from(String(provided));
    const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
    return ok ? { ok: true, rehash: hashPassword(provided) } : { ok: false, rehash: null };
  } catch (e) {
    return { ok: false, rehash: null };
  }
}

/* Signed read tokens for private /files/sync/... backups. The client fetches
 * these URLs without an Authorization header (img/download paths), so the
 * URL itself must carry an HMAC bound to the exact object key. */
function signFileToken(key, ttlSec) {
  return signUploadToken(`files/${key}`, ttlSec, "file");
}
function verifyFileToken(key, token) {
  const v = verifyUploadToken(token, "file");
  return !!v && v.prefix === `files/${key}`;
}

/* One-time verification codes are stored as an HMAC bound to the target and
 * purpose, so a database copy does not reveal a usable code. */
function hashVerifyCode(target, purpose, code) {
  return hmac(`verify-code\n${purpose}\n${target}\n${code}`);
}

module.exports = {
  signJwt, verifyJwt, issueTokens, rotateRefreshToken, revokeRefreshTokens, authUid,
  signUploadToken, verifyUploadToken, prefixAllows, signFileToken, verifyFileToken,
  hashPassword, verifyPassword, hashVerifyCode, sameString,
};
