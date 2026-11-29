import assert from "node:assert/strict";
import { test } from "node:test";
import { CollectionReader } from "../src/markdown/CollectionReader.ts";
import { ReplacementGuard } from "../src/write/ReplacementGuard.ts";

const reader = new CollectionReader();
const guard = new ReplacementGuard();
const current = { name: "authentication", revision: "r8", sections: [
  { name: "google-login", revision: "r3" },
  { name: "github-login", revision: "r4" },
] };
const section = "\n\n## Section: google-login@r3\n\nGoogle";
const full = section + "\n\n## Section: github-login@r4\n\nGitHub";
const partial = reader.read("# Collection: authentication@r8\nSelection: all" + section);
const pin = "authentication#section/github-login@r4";

test("complete unchanged composition passes", () => {
  assert.doesNotThrow(() => guard.validate(reader.read("# Collection: authentication@r8\nSelection: all" + full), current));
});

test("missing or partial Selection never authorizes replacement", () => {
  for (const selection of ["", "\nSelection: section/google-login"]) {
    assert.throws(() => guard.validate(reader.read("# Collection: authentication@r8" + selection + section), current, [pin]), /Selection: all/);
  }
});

test("relabelling partial read all cannot delete without explicit pins", () => {
  assert.throws(() => guard.validate(partial, current), /exactly match/);
  assert.doesNotThrow(() => guard.validate(partial, current, [pin]));
});

test("rejects stale pins, duplicates, overlap and stale collection revision", () => {
  for (const remove of [[pin, pin], ["authentication#section/github-login@r2"], [pin, "authentication#section/google-login@r3"]]) {
    assert.throws(() => guard.validate(partial, current, remove), /exactly match/);
  }
  assert.throws(() => guard.validate(partial, { ...current, revision: "r9" }, [pin]), /current collection revision/);
});
