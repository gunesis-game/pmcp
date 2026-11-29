import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import ts from "typescript";

const root = fileURLToPath(new URL("../src/", import.meta.url));
const files = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith(".ts"))
  .map(entry => resolve(entry.parentPath, entry.name));

test("implementation modules export one class; type-only modules are allowed", () => {
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const values = source.statements.filter(statement =>
      statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) &&
      !ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement));
    if (values.length === 0) {
      assert.ok(source.statements.every(statement =>
        ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) ||
        (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly)),
      `Type-only module contains implementation: ${relative(root, file)}`);
    } else {
      assert.equal(values.length, 1, relative(root, file));
      assert.ok(ts.isClassDeclaration(values[0]), relative(root, file));
    }
    assert.ok(!source.statements.some(ts.isExportDeclaration), "Avoid re-export barrels");
  }
});

test("internal import graph is acyclic", () => {
  const graph = new Map();
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const imports = source.statements
      .filter(ts.isImportDeclaration)
      .map(statement => statement.moduleSpecifier.text)
      .filter(specifier => specifier.startsWith("."))
      .map(specifier => resolve(dirname(file), specifier));
    for (const target of imports) assert.ok(files.includes(target), `Unknown internal import: ${target}`);
    graph.set(file, imports);
  }
  const active = new Set();
  const done = new Set();
  const visit = file => {
    assert.ok(!active.has(file), `Import cycle: ${[...active, file].map(path => relative(root, path)).join(" -> ")}`);
    if (done.has(file)) return;
    active.add(file);
    for (const target of graph.get(file)) visit(target);
    active.delete(file);
    done.add(file);
  };
  for (const file of files) visit(file);
});
