#!/usr/bin/env node
/**
 * Operator tool: the key that marks this server's extension package.
 *
 * Signed-out users can use a local image as an icon only from the extension
 * this server hands out (/extension/download): the package carries a key,
 * and the server asks for it before it stores an image without an account
 * (see src/anon-upload.js). This script shows the state of that key or
 * replaces it:
 *
 *   node scripts/extension-key.mjs            # mode, limits, what is stored
 *   node scripts/extension-key.mjs --rotate   # issue a new key
 *
 * Docker:
 *   docker compose exec -u node infinity-personal node scripts/extension-key.mjs --rotate
 *
 * After --rotate, packages downloaded earlier are no longer accepted for
 * signed-out uploads: people download the extension again and reload it.
 * Signed-in uploads and everything else keep working. The running server
 * picks the new key up by itself. The key is never printed.
 */
"use strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { cfg } = require("../src/config");
const anon = require("../src/anon-upload");

const argv = process.argv.slice(2);
const usage = "usage: node scripts/extension-key.mjs [--rotate]";
if (argv.length > 1 || (argv[0] && argv[0] !== "--rotate")) {
  console.error(usage);
  process.exit(1);
}
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;

if (argv[0] === "--rotate") {
  if (cfg.extensionKey) {
    console.error("the key is pinned by EXTENSION_KEY (environment or config.json); change it there and restart the server");
    process.exit(1);
  }
  const before = anon.extensionKeyId();
  anon.rotateExtensionKey();
  console.log(`extension key replaced (${before} -> ${anon.extensionKeyId()})`);
  console.log("packages downloaded before this no longer upload signed out; download the extension again and reload it");
  process.exit(0);
}

const used = anon.poolUsage();
const max = anon.poolLimits();
console.log(`icon images without an account: ${anon.describe()}`);
console.log(`extension key: ${cfg.extensionKey ? "pinned by EXTENSION_KEY" : "generated, kept in the database"} (id ${anon.extensionKeyId()})`);
console.log(`stored without an account: ${mb(used.bytes)} of ${mb(max.bytes)}, ${used.files} of ${max.files} files`);
