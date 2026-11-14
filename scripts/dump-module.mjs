#!/usr/bin/env node
// dump-module.mjs <moduleId> — print one webpack module's code from clean/14.js
import fs from "node:fs";
import * as parser from "@babel/parser";
import _traverse from "@babel/traverse";
import _generate from "@babel/generator";

const traverse = _traverse.default || _traverse;
const generate = _generate.default || _generate;
const file = process.argv[2] || "/home/hatch/workspace/infinity-pro-tab/clean/14.js";
const wantId = Number(process.argv[3]);
const code = fs.readFileSync(file, "utf8");
const ast = parser.parse(code, { sourceType: "script" });

let modules = [];
traverse(ast, {
  CallExpression(path) {
    const callee = path.node.callee;
    if (callee.type === "MemberExpression" && callee.property.name === "push") {
      const args = path.node.arguments;
      if (args.length === 1 && args[0].type === "ArrayExpression" && args[0].elements.length === 2) {
        const mods = args[0].elements[1];
        if (mods.type === "CallExpression") {
          const arr = mods.arguments[0];
          if (arr && arr.type === "ArrayExpression") {
            arr.elements.forEach((el, idx) => {
              if (el && el.type === "FunctionExpression") modules.push({ idx, node: el });
            });
          }
        }
      }
    }
  },
});
const base = 106;
const found = modules.find((m) => base + m.idx === wantId);
if (!found) { console.error(`module ${wantId} not found (${modules.length} modules)`); process.exit(1); }
console.log(generate(found.node, {}).code);
