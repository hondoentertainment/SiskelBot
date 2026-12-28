import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { FetchEventStream } from "../client/src/event-stream.js";
import { RealtimeClient } from "../client/src/realtime/client.js";

test("FetchEventStream sends the key, parses split frames and resumes", async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push([req.headers["x-api-key"], req.headers["last-event-id"]]);
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write("id: 7\nevent: tool.call\nda");
    setTimeout(() => res.end('ta: {"a":1}\n\n: ping\n\n'), 20);
  });
  await new Promise((r) => server.listen(0, r));
  const stream = new FetchEventStream(`http://127.0.0.1:${server.address().port}/`, { "x-api-key": "k" }, { retryMs: 5 });
  const got = [];
  await new Promise((resolve) => stream.addEventListener("tool.call", (ev) => { got.push(ev.data); if (got.length === 2) resolve(); }));
  stream.close();
  server.closeAllConnections();
  server.close();
  assert.deepEqual(got, ['{"a":1}', '{"a":1}']);
  assert.deepEqual(seen.slice(0, 2), [["k", undefined], ["k", "7"]]);
});

test("RealtimeClient asks for a fresh URL before connecting", async () => {
  const urls = [];
  class FakeSocket { constructor(url) { urls.push(url); } addEventListener() {} close() {} }
  const client = new RealtimeClient({ url: "/ws/realtime", getUrl: async () => "/ws/realtime?token=t1", wsCtor: FakeSocket });
  client.connect();
  client.connect();
  await new Promise((r) => setImmediate(r));
  client.close();
  assert.deepEqual(urls, ["/ws/realtime?token=t1"]);
});

function loadWrapper({ session = {}, local = {} }) {
  const calls = [];
  const store = (data) => ({ getItem: (k) => data[k] ?? null });
  const window = {
    location: { href: "https://app.test/app", origin: "https://app.test" },
    sessionStorage: store(session),
    localStorage: store(local),
    fetch: async (url, init) => { calls.push(Object.fromEntries(new Headers(init?.headers))); },
  };
  new Function("window", readFileSync(new URL("../client/js/api-key-fetch.js", import.meta.url), "utf8"))(window);
  return { window, calls };
}

test("saved key is added only to our own API and never replaces other credentials", async () => {
  const { window, calls } = loadWrapper({ session: { "siskelbot-api-key": "k" } });
  await window.fetch("/api/recipes");
  await window.fetch("/api/v2/recipes");
  await window.fetch("/api/recipes", { headers: { Authorization: "Bearer other" } });
  await window.fetch("https://elsewhere.test/api/recipes");
  await window.fetch("//elsewhere.test/api/recipes");
  await window.fetch("/health");
  assert.deepEqual(calls, [{ "x-api-key": "k" }, { authorization: "Bearer k" }, { authorization: "Bearer other" }, {}, {}, {}]);
});

test("a user key wins over the deployment key", async () => {
  const { window, calls } = loadWrapper({ session: { "siskelbot-user-api-key": "u" }, local: { siskelbot_api_key: "k" } });
  await window.fetch("/api/recipes", { method: "POST", headers: { "Content-Type": "application/json" } });
  assert.deepEqual(calls, [{ "content-type": "application/json", "x-user-api-key": "u" }]);
});
