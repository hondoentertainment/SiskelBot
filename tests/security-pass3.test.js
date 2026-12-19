import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import { csrfProtection, CSRF_COOKIE } from "../lib/csrf.js";
import { buildCspHelmetOptions, isCspEnabled, isCspReportOnly } from "../lib/csp-policy.js";
import { requireSignedInCaller } from "../lib/require-caller.js";
import { mountVoiceRoutes } from "../routes/voice.js";
import { mountAnnotationRoutes } from "../routes/annotations.js";
import { mountCostBudgetRoutes } from "../routes/cost-budget.js";
import { mountLongMissionRoutes } from "../routes/long-missions.js";
import mountVoiceCloningRoutes from "../routes/voice-cloning.js";
import { _resetForTesting } from "../lib/auth.js";

function apiError(res, status, code, message) {
  return res.status(status).json({ error: message, code });
}

function mountApi(app) {
  return (method, path, ...handlers) => app[method](`/api/v1${path}`, ...handlers);
}

test("CSP is on by default and enforced in production", () => {
  assert.equal(isCspEnabled({}), true);
  assert.equal(isCspEnabled({ DISABLE_CSP: "1" }), false);
  assert.equal(isCspEnabled({ ENABLE_CSP: "0" }), false);
  assert.equal(isCspReportOnly({}, true), false);
  assert.equal(isCspReportOnly({}, false), true);
  assert.equal(isCspReportOnly({ CSP_ENFORCE: "1" }, false), false);
  const prod = buildCspHelmetOptions({}, true);
  assert.equal(prod.reportOnly, false);
  assert.ok(prod.directives["default-src"].includes("'self'"));
  assert.equal(prod.directives["script-src"].some((src) => src === "https://esm.sh"), true);
  assert.equal(buildCspHelmetOptions({ DISABLE_CSP: "1" }, true), false);
});

test("requireSignedInCaller allows anonymous only when auth is off", () => {
  const prevKeys = process.env.USER_API_KEYS;
  const prevGithub = process.env.GITHUB_CLIENT_ID;
  const prevSecret = process.env.GITHUB_CLIENT_SECRET;
  delete process.env.USER_API_KEYS;
  delete process.env.GITHUB_CLIENT_ID;
  delete process.env.GITHUB_CLIENT_SECRET;
  _resetForTesting();
  let called = false;
  requireSignedInCaller({ userId: "anonymous" }, {}, () => {
    called = true;
  });
  assert.equal(called, true);

  process.env.GITHUB_CLIENT_ID = "id";
  process.env.GITHUB_CLIENT_SECRET = "secret";
  _resetForTesting();
  let status = 0;
  const res = {
    status(code) {
      status = code;
      return this;
    },
    json() {
      return this;
    },
  };
  requireSignedInCaller({ userId: "anonymous" }, res, () => {
    throw new Error("should not continue");
  });
  assert.equal(status, 401);

  if (prevKeys === undefined) delete process.env.USER_API_KEYS;
  else process.env.USER_API_KEYS = prevKeys;
  if (prevGithub === undefined) delete process.env.GITHUB_CLIENT_ID;
  else process.env.GITHUB_CLIENT_ID = prevGithub;
  if (prevSecret === undefined) delete process.env.GITHUB_CLIENT_SECRET;
  else process.env.GITHUB_CLIENT_SECRET = prevSecret;
  _resetForTesting();
});

test("experimental routes reject unsigned callers when auth is configured", async () => {
  const prev = process.env.USER_API_KEYS;
  process.env.USER_API_KEYS = "k1:alice";
  _resetForTesting();

  const app = express();
  app.use(express.json());
  const apiRoute = mountApi(app);
  const userAuth = (req, res, next) => {
    const key = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7)
      : null;
    if (key === "k1") {
      req.userId = "alice";
      req.apiKeyId = "k1";
      return next();
    }
    return res.status(401).json({ error: "Authentication required", code: "AUTH_REQUIRED" });
  };
  const deps = {
    apiRoute,
    apiError,
    userAuth,
    sanitizeWorkspace: (v) => String(v || "default"),
    logRequest: (_req, _res, next) => next(),
  };
  mountVoiceRoutes(app, deps);
  mountAnnotationRoutes(app, deps);
  mountCostBudgetRoutes(app, deps);
  mountLongMissionRoutes(app, deps);
  mountVoiceCloningRoutes(app, deps);

  const denied = await request(app).post("/api/v1/voice/synthesize").send({ text: "hi" });
  assert.equal(denied.status, 401);
  const annot = await request(app).get("/api/v1/annotations?target=message:abc&workspace=default");
  assert.equal(annot.status, 401);
  const budget = await request(app).get("/api/v1/cost-budget?workspace=default");
  assert.equal(budget.status, 401);
  const missions = await request(app).get("/api/v1/missions?workspace=default");
  assert.equal(missions.status, 401);
  const samples = await request(app).get("/api/v1/voice/samples?userId=bob");
  assert.equal(samples.status, 401);

  const allowed = await request(app)
    .get("/api/v1/cost-budget?workspace=default")
    .set("Authorization", "Bearer k1");
  assert.equal(allowed.status, 200);

  const deployApp = express();
  deployApp.use(express.json());
  mountCostBudgetRoutes(deployApp, {
    apiRoute: mountApi(deployApp),
    apiError,
    chatAuth: (req, res, next) => {
      if (req.headers.authorization === "Bearer deploy-key") {
        req.authenticatedViaDeploymentKey = true;
        req.apiKeyId = "deployment";
        req.userId = "anonymous";
        return next();
      }
      return res.status(401).json({ error: "Authentication required", code: "AUTH_REQUIRED" });
    },
    sanitizeWorkspace: (v) => String(v || "default"),
  });
  const deployed = await request(deployApp)
    .get("/api/v1/cost-budget?workspace=default")
    .set("Authorization", "Bearer deploy-key");
  assert.equal(deployed.status, 200);

  if (prev === undefined) delete process.env.USER_API_KEYS;
  else process.env.USER_API_KEYS = prev;
  _resetForTesting();
});

test("voice cloning ignores a caller-supplied userId", async () => {
  const app = express();
  app.use(express.json());
  mountVoiceCloningRoutes(app, {
    apiRoute: mountApi(app),
    apiError,
    logRequest: (_req, _res, next) => next(),
    userAuth: (req, _res, next) => {
      req.userId = "alice";
      next();
    },
  });
  const res = await request(app).get("/api/v1/voice/samples?userId=bob");
  assert.equal(res.status, 200);
  assert.equal(res.body.userId, "alice");
});

test("CSRF blocks cookie POSTs from another origin and allows same-origin or bearer", async () => {
  const app = express();
  app.use(express.json());
  app.use(csrfProtection({ isProduction: false, disabled: false }));
  app.post("/mutate", (req, res) => res.json({ ok: true, token: req.csrfToken }));
  app.get("/csrf", (req, res) => res.json({ token: req.csrfToken }));

  const issued = await request(app).get("/csrf");
  assert.equal(issued.status, 200);
  assert.ok(issued.body.token);
  const cookie = issued.headers["set-cookie"];
  assert.ok(String(cookie).includes(CSRF_COOKIE));

  const blocked = await request(app)
    .post("/mutate")
    .set("Cookie", `connect.sid=abc; ${CSRF_COOKIE}=${issued.body.token}`)
    .set("Origin", "https://evil.example");
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, "CSRF_REQUIRED");

  const sameOrigin = await request(app)
    .post("/mutate")
    .set("Host", "app.example")
    .set("Cookie", `connect.sid=abc; ${CSRF_COOKIE}=${issued.body.token}`)
    .set("Origin", "http://app.example");
  assert.equal(sameOrigin.status, 200);

  const tokenOk = await request(app)
    .post("/mutate")
    .set("Cookie", `connect.sid=abc; ${CSRF_COOKIE}=${issued.body.token}`)
    .set("X-CSRF-Token", issued.body.token)
    .set("Origin", "https://evil.example");
  assert.equal(tokenOk.status, 200);

  const bearer = await request(app)
    .post("/mutate")
    .set("Cookie", "connect.sid=abc")
    .set("Authorization", "Bearer k1")
    .set("Origin", "https://evil.example");
  assert.equal(bearer.status, 200);
});

test("the live app sends a CSP header and a CSRF token", async () => {
  process.env.VERCEL = "1";
  const moduleUrl = new URL(`../server.js?test=${Date.now()}${Math.random()}`, import.meta.url);
  const { default: app } = await import(moduleUrl.href);
  const health = await request(app).get("/health/live");
  assert.equal(health.status, 200);
  const csp = health.headers["content-security-policy"] || health.headers["content-security-policy-report-only"];
  assert.ok(csp, "expected a CSP header");
  assert.match(csp, /default-src 'self'/);

  const csrf = await request(app).get("/api/v1/csrf");
  assert.equal(csrf.status, 200);
  assert.ok(csrf.body.token);
});
