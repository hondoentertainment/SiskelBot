/**
 * Keeps each signed-in user's documents separate.
 * Anonymous and deployment-key callers use the base directory; everyone else gets
 * their own. Members of a team workspace share the owner's directory.
 */
import { join } from "node:path";
import { createHash } from "node:crypto";
import { canAccessWorkspace } from "./teams.js";
import { isAuthConfigured } from "./auth.js";

const DEFAULT_DATA_DIR = join(process.cwd(), "data", "knowledge");

/**
 * Data directory for a storage user (already resolved to the team owner, if any).
 * @param {string} [storageUserId]
 */
export function knowledgeDirForStorageUser(storageUserId) {
  const base = process.env.KNOWLEDGE_DATA_DIR || DEFAULT_DATA_DIR;
  if (!storageUserId || storageUserId === "anonymous") return base;
  const id = String(storageUserId);
  const readable = id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
  const digest = createHash("sha256").update(id).digest("hex").slice(0, 12);
  return join(base, "users", `${readable}-${digest}`);
}

/**
 * Data directory for a caller in a workspace. Only members reach a team's documents.
 * @param {string} [userId]
 * @param {string} workspace
 */
export async function resolveKnowledgeDir(userId, workspace) {
  if (!userId || userId === "anonymous") return knowledgeDirForStorageUser();
  const access = await canAccessWorkspace(workspace, userId);
  return knowledgeDirForStorageUser(access.allowed ? access.ownerId : userId);
}

/**
 * Auth for document routes: like chat auth, but when sign-in is configured an
 * anonymous caller is refused, because the anonymous store is shared.
 */
export function createKnowledgeAuth({ chatAuth, apiError }) {
  return (req, res, next) =>
    chatAuth(req, res, (err) => {
      if (err) return next(err);
      const anonymous = !req.userId || req.userId === "anonymous";
      if (anonymous && !req.authenticatedViaDeploymentKey && isAuthConfigured()) {
        return apiError(res, 401, "AUTH_REQUIRED", "Sign in to use documents", "Sign in, or add an API key in Settings.");
      }
      next();
    });
}
