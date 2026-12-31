#!/usr/bin/env node
/**
 * rename-5js.mjs — make the extension's config module (chunk 5, module 0)
 * readable by renaming its minified locals to meaningful names.
 *
 * Why only this file, and only locals:
 * - The locals of module 0 (o, a, u, l, m, h, I, k, ...) live in ONE
 *   function scope in this file, so Babel's scope.rename() can rename
 *   them safely: every reference in the file is updated, nothing else is.
 * - The EXPORT KEYS (the single letters in e.d(t,"a",...) and every
 *   `.a` / `.y` property access in other chunks) are the cross-file
 *   interface. Renaming those would mean renaming every access site in
 *   every chunk, and the same one-letter property names are used by
 *   unrelated objects — an automated rename there is not safe. The keys
 *   stay as they are; their meanings are documented in
 *   docs/reference/client-config.md.
 * - Only names whose meaning is verified from the value or usage are
 *   renamed. The remaining build-target flags (s, f, d, g, c, i, y, w,
 *   v, P, q) are left alone rather than guessed.
 *
 * Usage: node rename-5js.mjs <path-to-rebuild/5.js>
 * Exits non-zero if any expected binding is missing (upstream changed).
 */
import fs from "node:fs";
import * as parser from "@babel/parser";
import _traverse from "@babel/traverse";
import _generate from "@babel/generator";

const traverse = _traverse.default || _traverse;
const generate = _generate.default || _generate;

const RENAME = new Map([
  ["o", "isNoWindow"],        // "object" != typeof window (worker/SW context)
  ["a", "isProduction"],      // gates production URLs vs test690 URLs
  ["u", "isWebBuild"],        // web build (location.origin, "web" version)
  ["l", "edition"],           // "pro"
  ["m", "browserName"],       // "chrome"
  ["h", "extensionVersion"],  // project version
  ["p", "buildId"],           // "1783058950124"
  ["b", "isMac"],             // navigator.platform has "Mac"
  ["I", "apiBaseV2"],         // https://api.inftab.com/v2 (or test690)
  ["k", "apiBase"],           // https://api.inftab.com (or test690)
  ["x", "iconCdnBase"],       // https://infinityicon.infinitynewtab.com/assets
  ["C", "tutorialCdnHost"],   // jiaocheng.inftab.com (or qzeuoq1yf... cloud CDN)
  ["L", "privacyUrl"],        // https://privacy.inftab.com/privacy
  ["S", "legacyApiBase"],     // https://infinity-api.infinitynewtab.com (V1)
  ["z", "siteOrigin"],        // https://inftab.com (or test / location.origin)
  ["j", "weatherApiBase"],    // https://weatheroffer.com/api/extfans
  ["A", "gmailUrl"],          // https://mail.google.com
  ["M", "baiduSuggestUrl"],   // https://suggestion.baidu.com
  ["T", "googleUrl"],         // https://google.com
  ["U", "supportedLocales"],  // ["cs","da","de",...,"zh-CN","zh-TW"]
  ["B", "formatLocale"],      // fn: "zh_CN" -> "zh-CN" style normalizer
  ["N", "resolveLocale"],     // fn: locale string -> supported locale or fallback
  ["O", "environment"],       // {lang, extVersion, extId, platform, ...} getters
  ["$", "detectBrowser"],     // fn: UA sniffing -> {broswer, version}
  ["_", "hasAbpExtension"],   // !!(chrome?.abp) — 360 browser ABP detection
]);

const file = process.argv[2];
if (!file) { console.error("usage: node rename-5js.mjs <path-to-5.js>"); process.exit(2); }
const code = fs.readFileSync(file, "utf8");
const ast = parser.parse(code, { sourceType: "script" });

let targetScope = null;
traverse(ast, {
  Function(path) {
    // module 0's factory: the function whose body declares the buildId literal
    let found = false;
    path.traverse({
      VariableDeclarator(p) {
        if (p.node.init && p.node.init.type === "StringLiteral" && p.node.init.value === "1783058950124") found = true;
      },
    });
    if (found && !targetScope) targetScope = path.scope;
  },
});
if (!targetScope) { console.error("module 0 factory not found in", file); process.exit(1); }

for (const [oldName, newName] of RENAME) {
  const binding = targetScope.getBinding(oldName);
  if (!binding) { console.error(`binding ${oldName} not found — upstream 5.js changed, aborting`); process.exit(1); }
  targetScope.rename(oldName, newName);
  console.log(`  ${oldName} -> ${newName} (${binding.referencePaths.length} refs)`);
}

const out = generate(ast, { retainLines: true }).code;
fs.writeFileSync(file, out);
console.log(`renamed ${RENAME.size} locals in ${file}`);
