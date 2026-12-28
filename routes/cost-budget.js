/**
 * Per-workspace cost budgets.
 * GET /api/v1/cost-budget          — current spend + cap for a workspace
 * PUT /api/v1/cost-budget          — set/clear the workspace cap (admin)
 */
import { getBudgetStatus, setBudget } from "../lib/cost-budget.js";
import { callerAuth, requireWorkspaceRead } from "../lib/require-caller.js";
import { sanitizeWorkspace } from "../lib/storage.js";

export function mountCostBudgetRoutes(app, deps) {
  const { apiRoute, apiError, storageRateLimiter, adminAuth } = deps;
  const limiter = storageRateLimiter || ((req, res, next) => next());
  const admin = adminAuth || ((req, res, next) => next());
  const auth = callerAuth(deps);

  function workspaceOf(req) {
    return sanitizeWorkspace(req.headers["x-workspace-id"] || req.query?.workspace || req.body?.workspaceId || "default");
  }

  apiRoute("get", "/cost-budget", limiter, ...auth, async (req, res) => {
    try {
      const workspace = workspaceOf(req);
      if (!(await requireWorkspaceRead(req, res, apiError, workspace))) return;
      const status = await getBudgetStatus(workspace);
      res.json({ ok: true, budget: status });
    } catch (err) {
      return apiError(res, 500, "INTERNAL_ERROR", err.message);
    }
  });

  apiRoute("put", "/cost-budget", limiter, admin, async (req, res) => {
    try {
      const body = req.body || {};
      if (!("budgetUsd" in body)) {
        return apiError(res, 400, "INVALID_INPUT", "budgetUsd is required (number, or null to clear)");
      }
      const status = await setBudget(workspaceOf(req), body.budgetUsd === null ? null : body.budgetUsd);
      res.json({ ok: true, budget: status });
    } catch (err) {
      if (err.message.includes("non-negative")) {
        return apiError(res, 400, "INVALID_INPUT", err.message);
      }
      return apiError(res, 500, "INTERNAL_ERROR", err.message);
    }
  });
}
