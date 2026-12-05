import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerHooks } from "node:module";
import { test } from "node:test";

const root = fileURLToPath(new URL("../../src/", import.meta.url));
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

test("all entry point, source and test relative imports resolve, including erased type imports",()=>{
  const project=fileURLToPath(new URL("../../",import.meta.url));
  const sources=[resolve(project,"pmcp.ts"),resolve(project,"worker.ts")];
  for(const directory of ["src","tests"]){
    for(const entry of readdirSync(resolve(project,directory),{recursive:true,withFileTypes:true})){
      if(entry.isFile()&&/\.(?:ts|mjs)$/.test(entry.name))sources.push(resolve(entry.parentPath,entry.name));
    }
  }
  for(const file of sources){
      const source=readFileSync(file,"utf8");
      // Repository convention: literal ESM specifiers, explicit extensions.
      // This is an existence check, not a TypeScript parser or type checker.
      const imports=source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.{1,2}\/[^"'\r\n]+)["']/g);
      for(const [,specifier] of imports){
        const target=fileURLToPath(new URL(specifier,pathToFileURL(file)));
        assert.ok(statSync(target,{throwIfNoEntry:false})?.isFile(),relative(project,file)+" imports missing "+specifier);
      }
  }
});
