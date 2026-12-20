import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import { mountMcpRoutes } from "../routes/mcp.js";

function buildApp() {
  const app = express();
  app.use(express.json());
  mountMcpRoutes(app, {
    apiKeyAuth: (_req, _res, next) => next(),
    requireScope: () => (_req, _res, next) => next(),
    logRequest: (_req, _res, next) => next(),
    apiError: (res, status, code, message, hint) => res.status(status).json({ error: message, code, hint }),
    backendFetch: async () => ({ json: async () => ({}) }),
    buildProxyConfig: () => ({ baseUrl: "http://127.0.0.1", path: "/v1/chat/completions", headers: {} }),
    BACKEND: "ollama",
    MODEL_PRESETS: { ollama: ["llama3.2"] },
    rateLimit: () => (_req, _res, next) => next(),
  });
  return app;
}

test("POST /mcp initialize returns capabilities", async () => {
  const res = await request(buildApp())
    .post("/mcp")
    .send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "grokbot", version: "1.0" } },
    });
  assert.equal(res.status, 200);
  assert.equal(res.body.result.serverInfo.name, "siskelbot");
});

test("POST /mcp notifications/initialized returns 202", async () => {
  const res = await request(buildApp())
    .post("/mcp")
    .send({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
  assert.equal(res.status, 202);
});

test("GET /mcp returns 405 so Streamable HTTP clients fall back to POST", async () => {
  const res = await request(buildApp()).get("/mcp");
  assert.equal(res.status, 405);
  assert.equal(res.headers.allow, "POST");
});
