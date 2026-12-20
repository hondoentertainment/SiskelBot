import test from "node:test";
import assert from "node:assert/strict";
import { createAuthMiddleware } from "../lib/server-auth-middleware.js";

function apiError(res, status, code, message, hint) {
  res.statusCode = status;
  res.body = { error: message, code, hint };
  return res.body;
}

function createRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
  };
}

function createChatAuth({ apiKey = "secret-key", userAuth } = {}) {
  return createAuthMiddleware({
    API_KEY: apiKey,
    API_KEY_PREVIOUS: null,
    API_KEY_SCOPES: ["read", "write"],
    apiError,
    userAuth: userAuth || ((req, _res, next) => {
      req.userId = req.session?.userId || "anonymous";
      next();
    }),
    isAuthConfigured: () => true,
    isQuotaAdmin: () => false,
  }).chatAuth;
}

test("chatAuth allows a signed-in session when API_KEY is set", async () => {
  const chatAuth = createChatAuth();
  const req = { headers: {}, session: { userId: "user-1" } };
  const res = createRes();
  let called = false;
  await new Promise((resolve, reject) => {
    chatAuth(req, res, () => {
      called = true;
      resolve();
    });
    if (res.statusCode === 401) reject(new Error("session was rejected"));
  });
  assert.equal(called, true);
  assert.equal(req.userId, "user-1");
  assert.equal(res.statusCode, 200);
});

test("chatAuth still rejects anonymous chat when API_KEY is set", () => {
  const chatAuth = createChatAuth();
  const req = { headers: {}, session: {} };
  const res = createRes();
  let called = false;
  chatAuth(req, res, () => {
    called = true;
  });
  assert.equal(called, false);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, "AUTH_REQUIRED");
});

test("chatAuth still accepts the deployment API key", () => {
  const chatAuth = createChatAuth();
  const req = { headers: { authorization: "Bearer secret-key" }, session: {} };
  const res = createRes();
  let called = false;
  chatAuth(req, res, () => {
    called = true;
  });
  assert.equal(called, true);
  assert.equal(req.authenticatedViaDeploymentKey, true);
  assert.equal(req.userId, "anonymous");
});
