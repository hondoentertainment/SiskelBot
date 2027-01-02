import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import request from "supertest";

const root = mkdtempSync(join(tmpdir(), "knowledge-access-"));
process.env.NODE_ENV = "test";
process.env.VERCEL = "1";
process.env.STORAGE_PATH = root;
process.env.KNOWLEDGE_DATA_DIR = join(root, "knowledge");
process.env.API_KEY = "deployment-key";
process.env.USER_API_KEYS = "alice-key:alice,bob-key:bob,carol-key:carol";

const { default: app } = await import("../server.js");
const { registerWorkspaceMembers } = await import("../lib/teams.js");
const { runTool } = await import("../lib/agent-tools.js");

test.after(() => rmSync(root, { recursive: true, force: true }));

const as = (key) => ({ "x-user-api-key": key });
const add = (key, title, text, workspace = "default") =>
  request(app).post("/api/v1/knowledge/index").set(as(key)).send({ title, text, workspace });
const titles = async (headers, workspace = "default") => {
  const res = await request(app).get("/api/v1/knowledge/list").query({ workspace }).set(headers);
  assert.equal(res.status, 200);
  return res.body.items.map((i) => i.title);
};

test("document routes refuse callers without credentials", async () => {
  const calls = [
    request(app).get("/api/v1/knowledge/list"),
    request(app).get("/api/v1/knowledge/search").query({ q: "x" }),
    request(app).get("/api/v1/knowledge/status"),
    request(app).get("/api/v1/knowledge/graph/stats"),
    request(app).get("/api/v1/documents/some-id/versions"),
    request(app).get("/api/v1/context"),
    request(app).post("/api/v1/knowledge/index").send({ text: "x" }),
    request(app).delete("/api/v1/knowledge").query({ title: "x" }),
    request(app).post("/mcp").send({ jsonrpc: "2.0", id: 1, method: "resources/list" }),
  ];
  for (const res of await Promise.all(calls)) assert.equal(res.status, 401, res.req.path);
});

test("each user only sees their own documents", async () => {
  assert.equal((await add("alice-key", "Alice notes", "The vault code is on the blue card.")).status, 201);
  assert.equal((await add("bob-key", "Bob notes", "Buy milk.")).status, 201);
  assert.deepEqual(await titles(as("alice-key")), ["Alice notes"]);
  assert.deepEqual(await titles(as("bob-key")), ["Bob notes"]);
  assert.deepEqual(await titles({ "x-api-key": "deployment-key" }), []);

  const query = { q: "Where is the vault code?", snippetLength: 900, perDoc: 3 };
  const mine = await request(app).get("/api/v1/knowledge/search").query(query).set(as("alice-key"));
  const theirs = await request(app).get("/api/v1/knowledge/search").query(query).set(as("bob-key"));
  assert.equal(mine.body.snippets.length, 1);
  assert.deepEqual(theirs.body.snippets, []);
});

test("answers are checked, and documents opened, only within the caller's own store", async () => {
  const check = (key) => request(app).post("/api/v1/knowledge/check-answer").set(as(key)).send({ answer: "The vault code is on the blue card." });
  const mine = await check("alice-key");
  assert.equal(mine.status, 200);
  assert.equal(mine.body.claims[0].status, "supported");
  const { id } = mine.body.claims[0].source;
  const theirs = await check("bob-key");
  assert.equal(theirs.body.claims[0].status, "unsupported");
  assert.equal((await request(app).get(`/api/v1/knowledge/documents/${id}`).set(as("alice-key"))).body.title, "Alice notes");
  assert.equal((await request(app).get(`/api/v1/knowledge/documents/${id}`).set(as("bob-key"))).status, 404);
  assert.equal((await request(app).get(`/api/v1/knowledge/documents/${id}`)).status, 401);
  assert.equal((await request(app).post("/api/v1/knowledge/check-answer").set(as("alice-key")).send({})).status, 400);
});

test("one user cannot delete another user's document", async () => {
  await request(app).delete("/api/v1/knowledge").query({ title: "Alice notes" }).set(as("bob-key"));
  assert.deepEqual(await titles(as("alice-key")), ["Alice notes"]);
});

test("team members share documents and outsiders do not", async () => {
  await registerWorkspaceMembers("team-1", "alice", [{ userId: "bob", role: "member" }]);
  await add("alice-key", "Team plan", "Launch on Friday.", "team-1");
  assert.deepEqual(await titles(as("bob-key"), "team-1"), ["Team plan"]);
  assert.deepEqual(await titles(as("carol-key"), "team-1"), []);
});

test("agent tools read the same store as the signed-in user", async () => {
  const result = await runTool("search_context", { query: "vault code" }, { workspace: "default", workspaceUserId: "alice" });
  assert.match(result.content, /blue card/);
  const other = await runTool("search_context", { query: "vault code" }, { workspace: "default", workspaceUserId: "bob" });
  assert.doesNotMatch(other.content, /blue card/);
});

test("v2 conversations created by a user are listed for that user only", async () => {
  const create = await request(app).post("/api/v2/conversations").set({ Authorization: "Bearer alice-key" }).send({ title: "Mine", messages: [] });
  assert.equal(create.status, 201);
  const titles = async (user) =>
    (await request(app).get("/api/v2/conversations").set({ Authorization: `Bearer ${user}-key` })).body.items.map((c) => c.title);
  assert.deepEqual(await titles("alice"), ["Mine"]);
  assert.deepEqual(await titles("bob"), []);
});

test("v2 documents created by a user are listed for that user", async () => {
  const headers = { Authorization: "Bearer alice-key" };
  const created = await request(app).post("/api/v2/documents").set(headers).send({ title: "V2 note", content: "Hello" });
  assert.equal(created.status, 201);
  const listed = await request(app).get("/api/v2/documents").set(headers);
  assert.ok(listed.body.items.some((d) => d.title === "V2 note"));
});

test("extract reads HTML by extension and reports a damaged PDF clearly", async () => {
  const html = await request(app).post("/api/v1/documents/extract").set(as("alice-key")).attach("file", Buffer.from("<h1>Hours</h1><p>Open at nine</p>"), "hours.html");
  assert.equal(html.status, 200);
  assert.match(html.body.text, /Open at nine/);
  const bad = await request(app).post("/api/v1/documents/extract").set(as("alice-key")).attach("file", Buffer.from("%PDF-1.4 nope"), "bad.pdf");
  assert.equal(bad.status, 422);
  assert.equal(bad.body.code, "EXTRACT_FAILED");
});
