import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { createApiAccessGate, isOpenApiRoute } from "../lib/api-access.js";
import { createAuthMiddleware } from "../lib/server-auth-middleware.js";
import { mountRealtimeWs } from "../routes/realtime-ws.js";

const dataDir = mkdtempSync(join(tmpdir(), "api-access-"));
process.env.NODE_ENV = "test";
process.env.VERCEL = "1";
process.env.BACKEND = "ollama";
process.env.STORAGE_PATH = dataDir;
process.env.KNOWLEDGE_DATA_DIR = join(dataDir, "knowledge");
process.env.STORAGE_RATE_LIMIT_MAX = "100000";
process.env.API_KEY = "deployment-key";
process.env.ADMIN_API_KEY = "admin-key";
for (const name of ["USER_API_KEYS", "BACKUP_ADMIN_KEY", "CRON_SECRET", "GITHUB_CLIENT_ID", "GOOGLE_CLIENT_ID"]) delete process.env[name];

const { default: app } = await import("../server.js");
test.after(() => rmSync(dataDir, { recursive: true, force: true }));

function everyApiRoute() {
  const found = [];
  const add = (method, path) => {
    if (typeof path === "string" && path.startsWith("/api/")) found.push([method, path.replace(/:[a-zA-Z]+(\([^)]*\))?\??/g, "x")]);
  };
  for (const layer of app._router.stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) for (const path of [].concat(layer.route.path)) add(method, path);
  }
  return found;
}

test("no API route outside the open list answers without a valid key", async () => {
  const routes = everyApiRoute();
  assert.ok(routes.length > 500, `expected the full route table, got ${routes.length}`);
  const server = app.listen(0);
  try {
    const answered = [];
    for (const [method, path] of routes) {
      if (isOpenApiRoute(method.toUpperCase(), path.replace(/^\/api/, ""))) continue;
      const res = await request(server)[method](path).set("x-api-key", "made-up");
      if (res.status !== 401) answered.push(`${res.status} ${method} ${path}`);
    }
    assert.deepEqual(answered, []);
  } finally {
    server.close();
  }
});

test("saved data opens with the deployment key in either header", async () => {
  for (const path of ["/api/v1/conversations", "/api/conversations", "/api/v1/recipes", "/api/v1/schedules", "/api/v1/knowledge/list"]) {
    assert.equal((await request(app).get(path)).status, 401, path);
    assert.equal((await request(app).get(path).set("Authorization", "Bearer made-up")).status, 401, path);
    assert.equal((await request(app).get(path).set("x-api-key", "deployment-key")).status, 200, path);
    assert.equal((await request(app).get(path).set("Authorization", "Bearer deployment-key")).status, 200, path);
  }
});

test("a made-up key cannot use chat", async () => {
  for (const header of [["x-api-key", "made-up"], ["Authorization", "Bearer made-up"], ["x-user-api-key", "made-up"]]) {
    const res = await request(app).post("/v1/chat/completions").set(...header).send({ messages: [{ role: "user", content: "hi" }] });
    assert.equal(res.status, 401);
  }
});

test("public routes and callbacks stay reachable without a key", async () => {
  for (const path of ["/health", "/config", "/api/v1/billing/plans", "/api/v1/marketplace", "/api/v1/embed/config", "/api/cron"]) {
    assert.equal((await request(app).get(path)).status, 200, path);
  }
  assert.equal((await request(app).get("/api/v1/shared/unknown")).status, 404);
  assert.equal((await request(app).post("/api/v1/integrations/slack/events").send({})).status, 200);
  assert.notEqual((await request(app).post("/api/v1/billing/webhook").send({})).status, 401);
});

test("the admin key still reaches admin routes", async () => {
  assert.equal((await request(app).get("/api/v1/backup").set("Authorization", "Bearer admin-key")).status, 200);
  assert.equal((await request(app).get("/api/v1/backup").set("x-api-key", "made-up")).status, 401);
});

function call(middleware, req) {
  return new Promise((resolve) => {
    const res = { setHeader() {}, status(code) { return { json: () => resolve(code) }; } };
    const apiError = (_res, status) => resolve(status);
    middleware(apiError)({ method: "GET", path: "/v1/conversations", headers: {}, ...req }, res, () => resolve("next"));
  });
}

test("a signed-in session passes and an install with no API_KEY stays open", async () => {
  const gate = (API_KEY) => (apiError) => createApiAccessGate({ API_KEY, apiError });
  assert.equal(await call(gate("k"), { session: { userId: "ana" } }), "next");
  assert.equal(await call(gate("k"), {}), 401);
  assert.equal(await call(gate("k"), { method: "OPTIONS" }), "next");
  assert.equal(await call(gate(undefined), {}), "next");
});

test("open list ignores case and trailing slashes but not extra segments", () => {
  assert.equal(isOpenApiRoute("GET", "/v1/Marketplace/"), true);
  assert.equal(isOpenApiRoute("HEAD", "/status"), true);
  assert.equal(isOpenApiRoute("GET", "/v1/status/incidents/inc_1"), true);
  assert.equal(isOpenApiRoute("GET", "/status/enums"), true);
  assert.equal(isOpenApiRoute("PUT", "/status/incidents/inc_1"), false);
  assert.equal(isOpenApiRoute("POST", "/v1/alertmanager/webhook"), true);
  assert.equal(isOpenApiRoute("POST", "/v1/issue-pickup/github"), true);
  assert.equal(isOpenApiRoute("GET", "/status/report"), false);
  assert.equal(isOpenApiRoute("POST", "/v1/marketplace/pack"), false);
  assert.equal(isOpenApiRoute("POST", "/v1/auth/webauthn/register/verify"), false);
  assert.equal(isOpenApiRoute("GET", "/administrators"), false);
});

test("developer keys open chat as that developer and nothing else", async () => {
  const { chatAuth } = createAuthMiddleware({
    API_KEY: "k", API_KEY_SCOPES: [], apiError: (res, status) => res.done(status),
    userAuth: () => assert.fail("must not reach userAuth"), isAuthConfigured: () => false, isQuotaAdmin: () => false,
  });
  const run = (path) => new Promise((resolve) => {
    const req = { path, headers: { "x-api-key": "skdev-x" }, developerKeyId: "key1", developerId: "dev-1" };
    chatAuth(req, { done: resolve }, () => resolve(req.userId));
  });
  assert.equal(await run("/v1/chat/completions"), "dev-1");
  assert.equal(await run("/api/v1/knowledge/list"), 401);
});

test("the realtime socket is refused without a token when API_KEY is set", async () => {
  const listeners = {};
  const fakeServer = { on: (name, fn) => { listeners[name] = fn; }, off() {} };
  const handle = mountRealtimeWs(fakeServer, { channels: { get() {}, subscribe() {}, publish() {} } });
  let written = "";
  await listeners.upgrade({ url: "/ws/realtime", headers: { host: "x" } }, { write: (s) => { written += s; }, destroy() {} }, Buffer.alloc(0));
  assert.match(written, /401/);
  handle?.close?.();
});
