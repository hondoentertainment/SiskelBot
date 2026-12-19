/**
 * Workspace migration: full export/import for moving a workspace between installs.
 *
 * GET  /api/v1/workspace-migration/:id/export
 * POST /api/v1/workspace-migration/:id/import
 * POST /api/v1/workspace-migration/validate
 * POST /api/v1/workspace-migration/diff
 */
import {
  exportWorkspace,
  importWorkspace,
  validateBundle,
  diffWorkspaces,
} from "../lib/workspace-migration.js";
import { callerAuth, requireWorkspaceRead, requireWorkspaceWrite } from "../lib/require-caller.js";

export function mountWorkspaceMigrationRoutes(app, deps) {
  const {
    apiRoute,
    apiError,
    logRequest,
    sanitizeWorkspace,
    storageRateLimiter,
    requireScope,
  } = deps;

  const limiter = storageRateLimiter || ((_req, _res, next) => next());
  const auth = callerAuth(deps);
  const log = logRequest || ((_req, _res, next) => next());
  const readScope = typeof requireScope === "function" ? requireScope("read") : (_req, _res, next) => next();
  const writeScope = typeof requireScope === "function" ? requireScope("write") : (_req, _res, next) => next();

  apiRoute("get", "/workspace-migration/:id/export", limiter, ...auth, readScope, log, async (req, res) => {
    try {
      const workspaceId = sanitizeWorkspace(req.params.id);
      if (!(await requireWorkspaceRead(req, res, apiError, workspaceId))) return;
      const bundle = await exportWorkspace(workspaceId, {
        userId: req.userId || "anonymous",
        includeConversations: req.query?.conversations !== "0",
        includeKnowledge: req.query?.knowledge !== "0",
        includeMemories: req.query?.memories !== "0",
        includeWebhooks: req.query?.webhooks !== "0",
      });
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Content-Disposition", `attachment; filename="workspace-${workspaceId}-migration.json"`);
      res.send(JSON.stringify(bundle, null, 2));
    } catch (err) {
      return apiError(res, 500, "INTERNAL_ERROR", err.message);
    }
  });

  apiRoute("post", "/workspace-migration/:id/import", limiter, ...auth, writeScope, log, async (req, res) => {
    try {
      const workspaceId = sanitizeWorkspace(req.params.id);
      if (!(await requireWorkspaceWrite(req, res, apiError, workspaceId))) return;
      const bundle = req.body?.bundle || req.body;
      const strategy = ["overwrite", "merge", "skip"].includes(req.body?.strategy)
        ? req.body.strategy
        : "merge";
      const result = await importWorkspace(bundle, req.userId || "anonymous", {
        targetWorkspaceId: workspaceId,
        strategy,
      });
      if (!result.ok) {
        return apiError(res, 400, "INVALID_INPUT", result.error || "Import failed");
      }
      res.json({ ok: true, workspaceId, strategy, stats: result.stats });
    } catch (err) {
      return apiError(res, 500, "INTERNAL_ERROR", err.message);
    }
  });

  apiRoute("post", "/workspace-migration/validate", limiter, ...auth, readScope, async (req, res) => {
    try {
      const bundle = req.body?.bundle || req.body;
      const result = validateBundle(bundle);
      res.status(result.valid ? 200 : 400).json(result);
    } catch (err) {
      return apiError(res, 400, "INVALID_INPUT", err.message || "Invalid bundle");
    }
  });

  apiRoute("post", "/workspace-migration/diff", limiter, ...auth, readScope, async (req, res) => {
    try {
      const left = req.body?.left;
      const right = req.body?.right;
      if (!left || !right) {
        return apiError(res, 400, "INVALID_INPUT", "left and right bundles are required");
      }
      res.json(diffWorkspaces(left, right));
    } catch (err) {
      return apiError(res, 400, "INVALID_INPUT", err.message || "Invalid bundle");
    }
  });
}
