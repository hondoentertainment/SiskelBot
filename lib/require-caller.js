/**
 * Require a signed-in caller when auth is configured.
 * Local installs with no API keys and no OAuth stay anonymous.
 */
import { isAuthConfigured } from "./auth.js";
import { getWorkspaceAgentAccess, canEditWorkspaceAgentSettings } from "./workspace-agent-settings.js";

export function requireSignedInCaller(req, res, next) {
  if (!isAuthConfigured()) return next();
  if (req.session?.userId) return next();
  if (req.authenticatedViaDeploymentKey) return next();
  if (req.apiKeyId) return next();
  if (req.userId && req.userId !== "anonymous") return next();
  return res.status(401).json({
    error: "Authentication required",
    code: "AUTH_REQUIRED",
    hint: "Sign in, or send Authorization: Bearer <key> or x-user-api-key.",
  });
}

export function callerAuth(deps = {}) {
  const auth = deps.chatAuth || deps.userAuth || ((req, _res, next) => {
    req.userId = req.userId || "anonymous";
    next();
  });
  return [auth, requireSignedInCaller];
}

export async function requireWorkspaceRead(req, res, apiError, workspaceId) {
  const gate = await getWorkspaceAgentAccess(req.userId || "anonymous", workspaceId);
  if (!gate.allowed) {
    apiError(res, 403, "FORBIDDEN", "Workspace not found or access denied");
    return false;
  }
  return true;
}

export async function requireWorkspaceWrite(req, res, apiError, workspaceId) {
  const gate = await getWorkspaceAgentAccess(req.userId || "anonymous", workspaceId);
  if (!gate.allowed || !canEditWorkspaceAgentSettings(gate.role)) {
    apiError(res, 403, "FORBIDDEN", "Workspace editor role required");
    return false;
  }
  return true;
}
