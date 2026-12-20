/**
 * CSRF protection for cookie-authenticated browser sessions.
 * Bearer / API-key callers skip the check. Same-origin Origin or Referer
 * is accepted so existing SPA pages keep working without a token rewrite.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";

export const CSRF_COOKIE = "siskel_csrf";
export const CSRF_HEADER = "x-csrf-token";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function readCookie(req, name) {
  const raw = String(req.headers?.cookie || "");
  if (!raw) return "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      return part.slice(idx + 1).trim();
    }
  }
  return "";
}

function tokensEqual(a, b) {
  const left = Buffer.from(String(a || ""), "utf8");
  const right = Buffer.from(String(b || ""), "utf8");
  if (left.length === 0 || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function hasApiCredential(req) {
  const auth = String(req.headers?.authorization || "");
  if (auth.toLowerCase().startsWith("bearer ") && auth.slice(7).trim()) return true;
  if (String(req.headers?.["x-user-api-key"] || "").trim()) return true;
  if (String(req.headers?.["x-api-key"] || "").trim()) return true;
  if (String(req.headers?.["x-admin-api-key"] || "").trim()) return true;
  return false;
}

function hasSessionCookie(req) {
  return Boolean(readCookie(req, "connect.sid") || req.session?.userId);
}

function requestHost(req) {
  return String(req.headers?.["x-forwarded-host"] || req.headers?.host || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
}

function originHost(value) {
  if (!value) return "";
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return "";
  }
}

export function isSameOriginRequest(req) {
  const host = requestHost(req);
  if (!host) return false;
  const origin = originHost(req.headers?.origin);
  if (origin) return origin === host;
  const referer = originHost(req.headers?.referer);
  if (referer) return referer === host;
  return false;
}

export function isCsrfExemptPath(url = "") {
  const path = String(url).split("?")[0];
  return (
    path.includes("/billing/webhook") ||
    path.includes("/integrations/slack/") ||
    path.includes("/integrations/discord/") ||
    path.includes("/webhooks/") ||
    path === "/health" ||
    path.startsWith("/health/")
  );
}

export function issueCsrfToken() {
  return randomBytes(32).toString("hex");
}

export function csrfProtection(options = {}) {
  const isProduction = Boolean(options.isProduction);
  const disabled = options.disabled ?? process.env.DISABLE_CSRF === "1";

  return function csrfMiddleware(req, res, next) {
    if (disabled) return next();

    let token = readCookie(req, CSRF_COOKIE);
    if (!token) {
      token = issueCsrfToken();
      res.cookie(CSRF_COOKIE, token, {
        httpOnly: false,
        sameSite: "lax",
        secure: isProduction,
        path: "/",
      });
    }
    req.csrfToken = token;

    if (!MUTATING.has(String(req.method || "").toUpperCase())) return next();
    if (isCsrfExemptPath(req.originalUrl || req.url || "")) return next();
    if (hasApiCredential(req)) return next();
    if (!hasSessionCookie(req)) return next();

    const headerToken = req.get?.(CSRF_HEADER) || req.headers?.[CSRF_HEADER];
    if (tokensEqual(headerToken, token)) return next();
    if (isSameOriginRequest(req)) return next();

    return res.status(403).json({
      error: "CSRF check failed",
      code: "CSRF_REQUIRED",
      hint: "Send X-CSRF-Token from GET /api/v1/csrf, or call from the same origin.",
    });
  };
}
