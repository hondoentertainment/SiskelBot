import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sw = readFileSync(resolve(root, "client/sw.js"), "utf8");

test("service worker does not cache API or chat completion GETs", () => {
  assert.match(sw, /path\.startsWith\("\/api\/"\)/);
  assert.match(sw, /path\.startsWith\("\/v1\/"\)/);
  assert.match(sw, /isLiveDataRequest/);
  assert.match(sw, /siskelbot-v3/);
});

test("service worker uses network-first for navigations", () => {
  assert.match(sw, /request\.mode === "navigate"/);
});
