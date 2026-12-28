import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import request from "supertest";

const root = mkdtempSync(join(tmpdir(), "chat-json-"));
let respond;
const backend = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => respond(res));
});
await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));

process.env.NODE_ENV = "test";
process.env.VERCEL = "1";
process.env.STORAGE_PATH = root;
process.env.BACKEND = "ollama";
process.env.OLLAMA_URL = `http://127.0.0.1:${backend.address().port}`;
const { default: app } = await import("../server.js");

test.after(() => {
  backend.close();
  rmSync(root, { recursive: true, force: true });
});

const stream = (...events) => (res) => {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const e of events) res.write(`data: ${JSON.stringify(e)}\n\n`);
  res.end("data: [DONE]\n\n");
};
const ask = (body) =>
  request(app).post("/v1/chat/completions").send({ model: "m", messages: [{ role: "user", content: "hi" }], ...body });
const delta = (d, extra = {}) => ({ id: "c1", choices: [{ index: 0, delta: d, ...extra }] });

test("stream: false returns one JSON completion", async () => {
  respond = stream(delta({ content: "Héllo " }), delta({ content: "there" }, { finish_reason: "stop" }), {
    choices: [],
    usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
  });
  const res = await ask({ stream: false });
  assert.equal(res.status, 200);
  assert.match(res.headers["content-type"], /application\/json/);
  assert.equal(res.body.object, "chat.completion");
  assert.deepEqual(res.body.choices[0], { index: 0, message: { role: "assistant", content: "Héllo there" }, finish_reason: "stop" });
  assert.equal(res.body.usage.total_tokens, 3);
});

test("agent mode also honors stream: false", async () => {
  respond = (res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Agent says hi" }, finish_reason: "stop" }] }));
  };
  const res = await ask({ stream: false, agentMode: true });
  assert.match(res.headers["content-type"], /application\/json/);
  assert.equal(res.body.choices[0].message.content, "Agent says hi");
});

test("backend errors keep their status with stream: false", async () => {
  respond = (res) => {
    res.statusCode = 400;
    res.end("bad model");
  };
  const res = await ask({ stream: false });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, "BACKEND_ERROR");
});

for (const error of [{ message: "out of memory", type: "server_error" }, "out of memory"]) {
  test(`a ${typeof error} error partway through a stream is not a success`, async () => {
    respond = stream(delta({ content: "Half an ans" }), { error });
    const res = await ask({ stream: false });
    assert.equal(res.status, 502);
    assert.match(res.headers["content-type"], /application\/json/);
    assert.deepEqual(res.body, { error: "out of memory", code: "BACKEND_ERROR" });
  });
}

test("streaming stays the default", async () => {
  respond = stream(delta({ content: "Hi" }));
  const res = await ask({});
  assert.match(res.headers["content-type"], /text\/event-stream/);
  assert.match(res.text, /\[DONE\]/);
});
