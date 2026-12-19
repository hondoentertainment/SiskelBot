import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mountWorkspaceMigrationRoutes } from "../routes/workspace-migration.js";
import * as storage from "../lib/storage.js";

const tempDir = mkdtempSync(join(tmpdir(), "siskelbot-migrate-route-"));
process.env.STORAGE_PATH = tempDir;

test.after(() => {
  try {
    rmSync(tempDir, { recursive: true });
  } catch (_) {}
});

function makeApp(userId = "anonymous") {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  mountWorkspaceMigrationRoutes(app, {
    apiRoute: (method, path, ...handlers) => app[method](`/api/v1${path}`, ...handlers),
    apiError: (res, status, code, message) => res.status(status).json({ error: message, code }),
    logRequest: (_req, _res, next) => next(),
    sanitizeWorkspace: (value) => storage.sanitizeWorkspace(value),
    userAuth: (req, _res, next) => {
      req.userId = userId;
      next();
    },
  });
  return app;
}

test("migration export and import round-trip a conversation", async () => {
  const source = await storage.createWorkspace("anonymous", "Migrate source");
  const target = await storage.createWorkspace("anonymous", "Migrate target");
  await storage.add("conversations", {
    id: "conv-migrate-1",
    title: "Portable chat",
    messages: [{ role: "user", content: "hello" }],
  }, source.id, false, "anonymous");

  const app = makeApp();
  const exported = await request(app).get(`/api/v1/workspace-migration/${source.id}/export`);
  assert.equal(exported.status, 200);
  const bundle = JSON.parse(exported.text);
  assert.equal(bundle.version, "2.0");
  assert.ok(bundle.conversations.some((item) => item.id === "conv-migrate-1"));

  const valid = await request(app).post("/api/v1/workspace-migration/validate").send({ bundle });
  assert.equal(valid.status, 200);
  assert.equal(valid.body.valid, true);

  const imported = await request(app)
    .post(`/api/v1/workspace-migration/${target.id}/import`)
    .send({ bundle, strategy: "merge" });
  assert.equal(imported.status, 200);
  assert.equal(imported.body.ok, true);
  assert.ok(imported.body.stats.conversations >= 1);

  const listed = await storage.list("conversations", target.id, "anonymous");
  assert.ok(listed.some((item) => item.id === "conv-migrate-1"));
});

test("migration validate rejects malformed collection items", async () => {
  const app = makeApp();
  const res = await request(app).post("/api/v1/workspace-migration/validate").send({
    bundle: {
      version: "2.0",
      exportedAt: new Date().toISOString(),
      workspace: { id: "default" },
      conversations: [null],
    },
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.valid, false);
});

test("read-only API keys cannot import a workspace bundle", async () => {
  const app = express();
  app.use(express.json());
  mountWorkspaceMigrationRoutes(app, {
    apiRoute: (method, path, ...handlers) => app[method](`/api/v1${path}`, ...handlers),
    apiError: (res, status, code, message) => res.status(status).json({ error: message, code }),
    logRequest: (_req, _res, next) => next(),
    sanitizeWorkspace: (value) => storage.sanitizeWorkspace(value),
    userAuth: (req, _res, next) => {
      req.userId = "anonymous";
      req.apiKeyScopes = ["read"];
      next();
    },
    requireScope: (scope) => (req, res, next) => {
      if ((req.apiKeyScopes || []).includes(scope)) return next();
      return res.status(403).json({ error: "Insufficient permissions", code: "SCOPE_REQUIRED" });
    },
  });
  const denied = await request(app)
    .post("/api/v1/workspace-migration/default/import")
    .send({ bundle: { version: "2.0", exportedAt: "x", workspace: { id: "default" } }, strategy: "overwrite" });
  assert.equal(denied.status, 403);
});

test("migration validate rejects a bundle without a version", async () => {
  const app = makeApp();
  const res = await request(app).post("/api/v1/workspace-migration/validate").send({
    bundle: { exportedAt: new Date().toISOString(), workspace: { id: "x" } },
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.valid, false);
});

test("migration import requires a signed-in caller when auth is configured", async () => {
  const prev = process.env.USER_API_KEYS;
  process.env.USER_API_KEYS = "k1:alice";
  const { _resetForTesting } = await import("../lib/auth.js");
  _resetForTesting();

  const app = express();
  app.use(express.json());
  mountWorkspaceMigrationRoutes(app, {
    apiRoute: (method, path, ...handlers) => app[method](`/api/v1${path}`, ...handlers),
    apiError: (res, status, code, message) => res.status(status).json({ error: message, code }),
    logRequest: (_req, _res, next) => next(),
    sanitizeWorkspace: (value) => storage.sanitizeWorkspace(value),
    userAuth: (req, res, next) => {
      if (req.headers.authorization === "Bearer k1") {
        req.userId = "alice";
        req.apiKeyId = "k1";
        return next();
      }
      return res.status(401).json({ error: "Authentication required", code: "AUTH_REQUIRED" });
    },
  });

  const denied = await request(app).get("/api/v1/workspace-migration/default/export");
  assert.equal(denied.status, 401);

  if (prev === undefined) delete process.env.USER_API_KEYS;
  else process.env.USER_API_KEYS = prev;
  _resetForTesting();
});
