"use strict";
/** JWT (HS256, hand-rolled, no dependencies) + Bearer auth helper. */
const crypto = require("crypto");
const { b64url } = require("./http");
const { cfg } = require("./config");
const { getJwtSecret } = require("./db");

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
  const refreshToken = `rt_${uid}_${crypto.randomBytes(12).toString("hex")}`;
  return { token, refreshToken };
}
function uidFromRefresh(rt) {
  const m = /^rt_([^_]+)_/.exec(rt || "");
  return m ? m[1] : null;
}
/** Returns the uid from Authorization/i-token Bearer, or null. */
function authUid(req) {
  const h = req.headers["authorization"] || req.headers["i-token"] || "";
  const m = /^Bearer\s+(.+)$/.exec(h);
  if (!m) return null;
  const payload = verifyJwt(m[1]);
  return payload ? payload.uid : null;
}

module.exports = { signJwt, verifyJwt, issueTokens, uidFromRefresh, authUid };
