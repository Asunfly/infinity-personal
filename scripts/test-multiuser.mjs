#!/usr/bin/env node
/**
 * Multi-user isolation test for the private backend.
 * Starts its own isolated throwaway backend unless BASE is explicitly set.
 *
 * Covers:
 *  - two independent accounts (register/login)
 *  - sync backups are per-user (list/download cannot cross users)
 *  - signed backup file URLs (unsigned access is 403)
 *  - wallpaper libraries: only the owner can change one; reading its images
 *    takes the library id alone
 *  - refresh tokens rotate and cannot be forged
 *  - user profiles are per-user, return expected fields, omit secrets, and
 *    update_profile returns nested data.user.{name,gender,avatar}
 *
 * Run: node scripts/test-multiuser.mjs
 */
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { existingBackend, startBackend } from "./lib/throwaway.mjs";

const backend = process.env.BASE ? existingBackend(process.env.BASE) : await startBackend();
const BASE = backend.base;
const ts = Date.now();
const A = `multi-a-${ts}@example.com`;
const B = `multi-b-${ts}@example.com`;
const PW = crypto.createHash("md5").update("test1234").digest("hex");

async function json(pathname, options = {}) {
  const r = await fetch(BASE + pathname, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  return r.json();
}
async function register(email) {
  const d = await json("/v2/user/register", {
    method: "POST",
    body: JSON.stringify({ email, password: PW, repeatPassword: PW, code: "123456" }),
  });
  assert.equal(d.code, 0, JSON.stringify(d));
  return d.data;
}
async function authGet(pathname, token) {
  return json(pathname, { headers: { Authorization: `Bearer ${token}` } });
}
async function authPost(pathname, token, body = {}) {
  return json(pathname, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
}
async function makeBackup(user, key, payload) {
  const tok = await authGet(`/v2/sync/token?type=auto&keys=${key}`, user.token);
  assert.equal(tok.code, 0, JSON.stringify(tok));
  const item = tok.data[0];
  assert.equal(item.key, key, "sync/token must return the short fileKey as key");
  const fd = new FormData();
  fd.append("token", item.token);
  fd.append("key", item.url);
  fd.append("file", new Blob([JSON.stringify(payload)], { type: "application/json" }), `${key}.json`);
  const up = await fetch(item.host, { method: "POST", body: fd });
  assert.equal(up.status, 200, `upload ${key} HTTP ${up.status}`);
  const done = await authPost("/v2/sync/done", user.token, {
    type: "auto", websocketkeys: [key], keys: [key], record_time: item.timestamp,
  });
  assert.equal(done.code, 0, JSON.stringify(done));
  return item.timestamp;
}

const created = [];
try {
  // 1) two independent users
  const ua = await register(A); created.push(ua);
  const ub = await register(B); created.push(ub);
  assert.notEqual(ua.user.uid, ub.user.uid);
  console.log("OK users", ua.user.uid, ub.user.uid);

  // 2) profiles are per-user, match client UserStore expectations, omit
  // credentials, and update_profile returns data.user.{name,gender,avatar}
  const pa = await authGet("/v2/user/get_user_profile", ua.token);
  const pb = await authGet("/v2/user/get_user_profile", ub.token);
  assert.equal(pa.code, 0, JSON.stringify(pa));
  assert.equal(pb.code, 0, JSON.stringify(pb));
  assert.equal(pa.data.name, A.split("@")[0]);
  assert.equal(pb.data.name, B.split("@")[0]);
  assert.equal(pa.data.email, A);
  assert.equal(pb.data.email, B);
  assert.equal(pa.data.phone_number, "");
  assert.ok(Array.isArray(pa.data.third_account), "third_account must be an array");
  assert.equal(pa.data.renderAI, false);
  assert.strictEqual(pa.data["auto-backup"], 0);
  assert.strictEqual(pb.data["auto-backup"], 0);
  assert.strictEqual(pa.data["backup-version-v2"], 1);
  assert.strictEqual(pa.data["wp-color-update"], 0);
  assert.equal("secret" in pa.data, false, "get_user_profile must omit secret");
  assert.equal("password" in pa.data, false, "get_user_profile must omit password");

  const newAvatar = `${BASE}/assets/wallpapers/wallpaper-1.jpg`;
  const updA = await authPost(`/v2/user/update_profile/${ua.user.uid}`, ua.token, {
    name: "Alice Renamed", gender: "f", avatar: newAvatar,
  });
  assert.equal(updA.code, 0, JSON.stringify(updA));
  assert.ok(updA.data && updA.data.user, "update_profile must return data.user");
  assert.equal(updA.data.user.name, "Alice Renamed");
  assert.equal(updA.data.user.gender, "f");
  assert.equal(updA.data.user.avatar, newAvatar);
  assert.equal(updA.data.name, "Alice Renamed");
  assert.equal(updA.data.gender, "f");
  assert.equal(updA.data.avatar, newAvatar);
  assert.equal("secret" in updA.data, false, "update_profile must omit secret");
  assert.equal("secret" in updA.data.user, false, "update_profile data.user must omit secret");
  assert.equal("password" in updA.data, false, "update_profile must omit password");
  assert.equal("password" in updA.data.user, false, "update_profile data.user must omit password");

  const paAfter = await authGet("/v2/user/get_user_profile", ua.token);
  const pbAfter = await authGet("/v2/user/get_user_profile", ub.token);
  assert.equal(paAfter.data.name, "Alice Renamed");
  assert.equal(paAfter.data.gender, "f");
  assert.equal(paAfter.data.avatar, newAvatar);
  assert.equal(paAfter.data.email, A);
  assert.equal(pbAfter.data.name, B.split("@")[0]);
  console.log("OK profiles isolated, complete, updated and secret-free");

  // 3) A uploads a backup; B cannot see or download it, and auto-backup count updates per user
  const recA = await makeBackup(ua, "note", { list: [{ title: "A only" }] });
  const listA = await authGet("/v2/sync/list", ua.token);
  const listB = await authGet("/v2/sync/list", ub.token);
  assert.equal(listA.meta.auto.length, 1);
  assert.equal(listB.meta.auto.length, 0);
  const paBacked = await authGet("/v2/user/get_user_profile", ua.token);
  const pbBacked = await authGet("/v2/user/get_user_profile", ub.token);
  assert.strictEqual(paBacked.data["auto-backup"], 1);
  assert.strictEqual(pbBacked.data["auto-backup"], 0);
  const dlB = await authGet(`/v2/sync/download_url?id=${recA}&type=auto&keys=all`, ub.token);
  assert.equal(dlB.code, 4004, JSON.stringify(dlB));
  console.log("OK backup list/download isolated");

  // 4) signed file URL works, unsigned does not
  const dlA = await authGet(`/v2/sync/download_url?id=${recA}&type=auto&keys=all`, ua.token);
  assert.equal(dlA.code, 0);
  const signedUrl = dlA.data[0].url;
  assert.match(signedUrl, /[?&]sig=/);
  const signed = await fetch(signedUrl);
  assert.equal(signed.status, 200);
  const unsigned = await fetch(signedUrl.split("&sig=")[0]);
  assert.equal(unsigned.status, 403);
  console.log("OK signed backup URL (200) / unsigned (403)");

  // 5) wallpaper libraries belong to one account
  const libId = `lib-multi-${ts}`;
  const mk = await authPost("/v2/create_wallpaper_library", ua.token, {
    libraryId: libId, libraryName: "A library", wallpapers: [{ url: `${BASE}/assets/wallpapers/wallpaper-1.jpg`, _id: "wp-a" }],
  });
  assert.equal(mk.code, 0);
  const libsB = await authGet("/v2/get_user_wallpaper_library", ub.token);
  assert.ok(!libsB.data.some((l) => l.libraryId === libId));
  // B can change nothing in A's library, and cannot take its id.
  await authPost("/v2/remove_wallpaper_library", ub.token, { libraryId: libId });
  await authPost("/v2/rename_wallpaper_library", ub.token, { libraryId: libId, libraryName: "B was here" });
  await authPost("/v2/add_images_to_library", ub.token, { libraryId: libId, wallpapers: [{ id: "wp-b", url: `${BASE}/x.jpg` }] });
  await authPost("/v2/remove_wallpaper_library_item", ub.token, { libraryId: libId, libraryItemId: "wp-a" });
  const steal = await authPost("/v2/create_wallpaper_library", ub.token, { libraryId: libId, libraryName: "B's copy", wallpapers: [] });
  assert.equal(steal.code, 6001);
  const libsA = await authGet("/v2/get_user_wallpaper_library", ua.token);
  const mine = libsA.data.find((l) => l.libraryId === libId);
  assert.ok(mine);
  assert.equal(mine.libraryName, "A library");
  assert.deepEqual(mine.wallpapers.map((w) => w._id), ["wp-a"]);
  // Reading a library's images takes its id and nothing else: the client
  // sends no session with that call (nor does the official one), so the
  // random id is what grants the read.
  const anonItems = await (await fetch(`${BASE}/v2/get_user_wallpaper_library_items?libraryId=${libId}`)).json();
  assert.equal(anonItems.code, 0);
  assert.deepEqual(anonItems.data.map((w) => w.id), ["wp-a"]);
  const unknown = await (await fetch(`${BASE}/v2/get_user_wallpaper_library_items?libraryId=${libId}-nope`)).json();
  assert.deepEqual(unknown.data, []);
  await authPost("/v2/remove_wallpaper_library", ua.token, { libraryId: libId });
  console.log("OK wallpaper libraries: only the owner can change one; reading takes the id");

  // 6) refresh rotation. Every open page of a browser holds the same refresh
  // token and they ask together when the access token runs out, so a token
  // exchanged a moment ago is served again for a few seconds (the cut-off
  // is covered by the unit tests); each answer is a new pair for the same
  // account. Forged tokens are never served.
  const r1 = await json("/v2/refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: ua.refreshToken }) });
  assert.equal(r1.code, 0, JSON.stringify(r1));
  assert.notEqual(r1.data.refreshToken, ua.refreshToken);
  const r2 = await json("/v2/refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: ua.refreshToken }) });
  assert.equal(r2.code, 0, JSON.stringify(r2));
  assert.notEqual(r2.data.refreshToken, r1.data.refreshToken);
  const claims = JSON.parse(Buffer.from(r2.data.token.split(".")[1], "base64url").toString("utf8"));
  assert.equal(claims.uid, ua.user.uid);
  assert.equal((await authGet("/v2/user/get_user_profile", r2.data.token)).code, 0);
  const forged = await json("/v2/refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: `rt_${ub.user.uid}_deadbeef` }) });
  assert.equal(forged.code, 3010);
  console.log("OK refresh rotation / forged token rejected");

  // 7) cross-user delete attempt must not delete A
  await authPost(`/v2/user/delete/${ua.user.uid}`, ub.token);
  const stillA = await authGet("/v2/user/get_user_profile", ua.token);
  assert.equal(stillA.code, 0);
  console.log("OK cross-user delete rejected");

  console.log("MULTIUSER OK");
} finally {
  for (const u of created) {
    try { await authPost(`/v2/user/delete/${u.user.uid}`, u.token); } catch (e) {}
  }
  await backend.stop();
}
