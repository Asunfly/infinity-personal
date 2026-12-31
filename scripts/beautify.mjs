#!/usr/bin/env node
/**
 * beautify.mjs — rebuild/ -> clean/
 *
 * Turns the patched, minified extension (rebuild/) into the clean, readable
 * source tree (clean/) by parsing every first-party .js file with Babel and
 * re-printing it formatted. Semantics are preserved by construction (Babel
 * parse -> generate); the result is verified in Chromium (0 console errors,
 * full register/login/sync UI flow) after every run.
 *
 * What this does and does not do:
 * - DOES: restore formatting (indentation, line breaks, spacing), so the
 *   code reads like normal source. Keeps filenames, chunk structure and the
 *   webpack runtime exactly as-is, so the extension loads and runs the same
 *   way — full 1:1 parity by construction.
 * - DOES NOT rename identifiers (except the ones patch.py already renamed,
 *   e.g. 5.js config locals — those survive as plain identifiers in the
 *   AST). Semantic renaming is a separate, per-module step (see
 *   rename-5js.mjs); export keys and shared property names stay as they
 *   are for the reasons in docs/reference/client-config.md.
 * - DOES NOT touch vendor/*.js (third-party libs), HTML, CSS, JSON, images.
 * - Files that fail to parse are copied byte-for-byte and listed, so a
 *   parser edge case never silently drops a file.
 *
 * Usage: node beautify.mjs [rebuild-dir] [clean-dir]
 * Defaults: <project>/rebuild -> <project>/clean
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as parser from "@babel/parser";
import _generate from "@babel/generator";

const generate = _generate.default || _generate;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(__dirname, "..");
const SRC = process.argv[2] || path.join(PROJECT, "rebuild");
const DST = process.argv[3] || path.join(PROJECT, "clean");

const SKIP_DIRS = new Set(["vendor"]); // third-party libs, leave minified

let beautified = 0, copied = 0, failed = [];
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const src = path.join(dir, ent.name);
    const rel = path.relative(SRC, src);
    const dst = path.join(DST, rel);
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) {
        fs.cpSync(src, dst, { recursive: true });
        copied += fs.readdirSync(src, { recursive: true }).length;
        continue;
      }
      fs.mkdirSync(dst, { recursive: true });
      walk(src);
      continue;
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (!ent.name.endsWith(".js")) { fs.copyFileSync(src, dst); copied++; continue; }
    const code = fs.readFileSync(src, "utf8");
    try {
      const ast = parser.parse(code, { sourceType: "script", allowReturnOutsideFunction: true });
      const out = generate(ast, { retainLines: false }).code;
      fs.writeFileSync(dst, out + "\n");
      beautified++;
    } catch (e) {
      fs.copyFileSync(src, dst);
      failed.push(`${rel}: ${e.message.split("\n")[0]}`);
      copied++;
    }
  }
}

fs.rmSync(DST, { recursive: true, force: true });
fs.mkdirSync(DST, { recursive: true });
walk(SRC);
console.log(`beautified: ${beautified} js files`);
console.log(`copied as-is: ${copied} files`);
if (failed.length) { console.log(`parse failures (copied as-is):`); for (const f of failed) console.log("  " + f); }
console.log(`clean tree: ${DST}`);
