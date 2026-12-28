import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const client = (path) => fileURLToPath(new URL(`../client/${path}`, import.meta.url));

for (const page of ["index.html", "shared.html"]) {
  test(`${page} loads every script from this server and each file exists`, () => {
    const html = readFileSync(client(page), "utf8");
    const sources = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(sources.some((s) => s.includes("marked")) && sources.some((s) => s.includes("purify")));
    for (const src of sources) {
      assert.ok(src.startsWith("/"), `${src} is not served locally`);
      assert.ok(existsSync(client(src.slice(1))), `${src} is missing`);
    }
  });
}

test("scripts that use export are loaded as modules", () => {
  const html = readFileSync(client("index.html"), "utf8");
  for (const [tag, src] of html.matchAll(/<script[^>]*\ssrc="\/([^"]+)"[^>]*>/g)) {
    if (/^export /m.test(readFileSync(client(src), "utf8"))) assert.match(tag, /type="module"/, src);
  }
});

test("shared conversations are sanitized before display", () => {
  assert.match(readFileSync(client("shared.html"), "utf8"), /DOMPurify\.sanitize\(marked\.parse\(/);
});
