import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { resolve, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerHooks } from "node:module";
import { test } from "node:test";

const root = fileURLToPath(new URL("../src/", import.meta.url));
const files = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith(".ts"))
  .map(entry => resolve(entry.parentPath, entry.name));
const urls = new Set(files.map(file => pathToFileURL(file).href));

test("implementation modules export one class; runtime import graph is acyclic", async () => {
  const graph = new Map([...urls].map(url => [url, new Set()]));
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context);
      if (graph.has(context.parentURL) && urls.has(result.url)) {
        graph.get(context.parentURL).add(result.url);
      }
      return result;
    }
  });
  try {
    for (const url of urls) {
      const module = await import(url);
      const exports = Object.values(module);
      if (exports.length === 0) continue;
      assert.equal(exports.length, 1, url);
      assert.equal(typeof exports[0], "function", url);
      assert.match(Function.prototype.toString.call(exports[0]), /^class\s/, url);
    }
  } finally {
    hooks.deregister();
  }
  const active = new Set();
  const done = new Set();
  const visit = url => {
    assert.ok(!active.has(url), `Import cycle: ${[...active, url].map(item => relative(root, fileURLToPath(item))).join(" -> ")}`);
    if (done.has(url)) return;
    active.add(url);
    for (const target of graph.get(url)) visit(target);
    active.delete(url);
    done.add(url);
  };
  for (const url of urls) visit(url);
});
