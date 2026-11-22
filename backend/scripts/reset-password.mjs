#!/usr/bin/env node
/**
 * Operator tool: set a new password for an account (or list the accounts).
 *
 * This deployment has no mail/SMS channel, so "forgot my password" is an
 * operator action. Either read the one-time code the find-password page
 * writes to the server log, or run this script next to the database:
 *
 *   node scripts/reset-password.mjs --list
 *   node scripts/reset-password.mjs <email> [new-password]
 *
 * Docker:
 *   docker compose exec -u node infinity-personal node scripts/reset-password.mjs <email>
 *   (-u node: run as the server's user, so nothing in the data directory
 *   ends up owned by root)
 *
 * Without a password argument a random one is generated and printed once.
 * Every existing session of the account is signed out.
 */
"use strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { db, findUserByEmail, saveUser, revokeRefreshTokens, bumpTokenEpoch } = require("../src/db");
const { hashPassword } = require("../src/auth");

const argv = process.argv.slice(2);
if (argv[0] === "--list") {
  const rows = db.prepare("SELECT email, phone_number, name, created_at FROM users ORDER BY created_at").all();
  for (const r of rows) {
    console.log(`${r.email || "(no email)"}\t${r.phone_number || "-"}\t${r.name || ""}\t${new Date(r.created_at).toISOString()}`);
  }
  console.log(`${rows.length} account(s)`);
  process.exit(0);
}
const email = argv[0];
if (!email || email.startsWith("-")) {
  console.error("usage: node scripts/reset-password.mjs --list | <email> [new-password]");
  process.exit(1);
}
const user = findUserByEmail(email);
if (!user) {
  console.error(`no account with e-mail ${email} (use --list to see the accounts)`);
  process.exit(1);
}
const generated = !argv[1];
const password = argv[1] || crypto.randomBytes(9).toString("base64url");
if (password.length < 6) {
  console.error("password must be at least 6 characters");
  process.exit(1);
}
// The clients send MD5(password) as the password value; the server stores a
// scrypt hash of that digest (see src/auth.js).
user.password = hashPassword(crypto.createHash("md5").update(password).digest("hex"));
saveUser(user);
revokeRefreshTokens(user.uid);
bumpTokenEpoch(user.uid);
console.log(`password updated for ${user.email}; all existing sessions were signed out`);
if (generated) console.log(`new password: ${password}`);
