import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { tokenize, splitPassages, rankPassages } from "../lib/passage-ranking.js";
import { indexDocument, search } from "../lib/knowledge-store.js";

const dataDir = mkdtempSync(join(tmpdir(), "passages-"));
test.after(() => rmSync(dataDir, { recursive: true, force: true }));

const filler = Array.from({ length: 80 }, (_, i) => `Paragraph ${i} covers the history of the building and its tenants.`).join("\n\n");
const handbook = `${filler}\n\nThe parking garage closes at 9pm on weekdays and 6pm on weekends.\n\n${filler}`;

test("tokenize drops stopwords and matches word forms", () => {
  assert.deepEqual(tokenize("When does the garage close?"), tokenize("garage closes"));
  assert.deepEqual(tokenize("the of and"), []);
});

test("splitPassages respects the limit and keeps every word", () => {
  const text = `Short one.\n\n${"word ".repeat(500)}\n\n${"x".repeat(950)}`;
  const parts = splitPassages(text, 300);
  assert.ok(parts.every((p) => p.length <= 300));
  assert.equal(parts.join("").replace(/\s/g, ""), text.replace(/\s/g, ""));
});

test("rankPassages puts the answering document first and caps passages per document", () => {
  const docs = [
    { id: "a", title: "Travel", content: "Flights are booked by the office.\n\nHotels near the garage are cheap." },
    { id: "b", title: "Parking guide", content: "The garage closes at 9pm." },
  ];
  const hits = rankPassages(docs, "When does the garage close?", { passageChars: 300, perDoc: 1, limit: 5 });
  assert.equal(hits[0].id, "b");
  assert.equal(new Set(hits.map((h) => h.id)).size, hits.length);
  assert.deepEqual(rankPassages(docs, "zebra", { passageChars: 300, perDoc: 1, limit: 5 }), []);
});

test("search answers a plain question from deep inside a long document", async () => {
  await indexDocument({ text: handbook, title: "Handbook", workspace: "ask", dataDir });
  await indexDocument({ text: "Lunch is served at noon.", title: "Lunch", workspace: "ask", dataDir });
  const { snippets } = await search({ query: "When does the garage close?", workspace: "ask", dataDir, snippetLength: 900, perDoc: 3 });
  assert.equal(snippets[0].title, "Handbook");
  assert.match(snippets[0].snippet, /closes at 9pm/);
  assert.ok(snippets.every((s) => s.snippet.length <= 900));
  assert.ok(!snippets.some((s) => s.title === "Lunch"));
});

test("search keeps partial-word matches", async () => {
  const { snippets } = await search({ query: "garag", workspace: "ask", dataDir, perDoc: 3 });
  assert.equal(snippets[0].title, "Handbook");
});

test("search results are not shared between data directories", async () => {
  const other = join(dataDir, "other");
  const { snippets } = await search({ query: "When does the garage close?", workspace: "ask", dataDir: other, snippetLength: 900, perDoc: 3 });
  assert.deepEqual(snippets, []);
});
