#!/usr/bin/env node
// probe-14b.mjs — component inventory of clean/14.js:
// for each webpack module: exports, class bindings (decl + let x = class),
// custom-element tag registrations via decorator `X = H([Object(..)("tag")], X)`
// or window.customElements.define("tag", X)
import fs from "node:fs";
import * as parser from "@babel/parser";
import _traverse from "@babel/traverse";

const traverse = _traverse.default || _traverse;
const file = process.argv[2] || "/home/hatch/workspace/infinity-pro-tab/clean/14.js";
const code = fs.readFileSync(file, "utf8");
const ast = parser.parse(code, { sourceType: "script" });

let modules = [];
let base = 106;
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

function findTagInCall(n) {
  // Object(x)("tag") or x("tag") — returns tag string or null
  if (n.type !== "CallExpression") return null;
  for (const a of n.arguments) {
    if (a.type === "StringLiteral" && a.value.includes("-")) return a.value;
  }
  return null;
}

for (const { idx, node } of modules) {
  const id = base + idx;
  const exports = [];
  const classBindings = [];
  const regs = [];
  const walk = (n) => {
    if (!n || typeof n !== "object") return;
    if (n.type === "CallExpression") {
      if (n.callee.type === "MemberExpression" && n.callee.property.name === "d"
        && n.arguments[1]?.type === "StringLiteral") exports.push(n.arguments[1].value);
      // window.customElements.define("tag", X)
      if (n.callee.type === "MemberExpression" && n.callee.property.name === "define"
        && n.callee.object?.type === "MemberExpression" && n.callee.object.property.name === "customElements"
        && n.arguments[0]?.type === "StringLiteral") {
        regs.push(`${n.arguments[0].value} <- ${n.arguments[1]?.type === "Identifier" ? n.arguments[1].name : "?"}`);
      }
      // X = H([Object(..)("tag")], X)  decorator application
      if (n.callee.type === "Identifier" && n.arguments.length === 2
        && n.arguments[0]?.type === "ArrayExpression" && n.arguments[1]?.type === "Identifier") {
        for (const el of n.arguments[0].elements) {
          const tag = el ? findTagInCall(el) : null;
          if (tag) regs.push(`${tag} <- ${n.arguments[1].name} (decorator)`);
        }
      }
    }
    if (n.type === "ClassDeclaration" && n.id) classBindings.push(`${n.id.name} (decl)`);
    if (n.type === "VariableDeclarator" && n.id?.type === "Identifier" && n.init?.type === "ClassExpression") {
      classBindings.push(`${n.id.name} (let=class)`);
    }
    for (const k of Object.keys(n)) {
      const v = n[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object" && v.type) walk(v);
    }
  };
  walk(node);
  if (exports.length || classBindings.length || regs.length) {
    console.log(`mod ${id}: exports=[${exports.join(",")}] classes=[${classBindings.join(", ")}] tags=[${regs.join(" | ")}]`);
  }
}
console.log(`total modules: ${modules.length}`);
