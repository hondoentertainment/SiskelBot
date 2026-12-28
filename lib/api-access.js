/**
 * When API_KEY is set, every /api route needs a valid credential unless it is
 * listed here. New routes are therefore private by default.
 */
import { resolveKeyInfo } from "./auth.js";

/** Routes meant for the public, or that check their own secret, token or signature. */
const OPEN_ROUTES = [
  // Admin routes check ADMIN_API_KEY themselves and also accept it as a query param for SSE.
  { path: /^\/admin(\/|$)/ },
  { path: /^\/auth\/webauthn\/authenticate\/(options|verify)$/, methods: ["POST"] },
  { path: /^\/auth\/service\/introspect$/, methods: ["GET"] },
  { path: /^\/developer(\/|$)/ },
  { path: /^\/(backup\/)?cron$/ },
  // Links the owner chose to share; the path carries the token.
  { path: /^\/(shared|trace-share|replay)\/[^/]+(\/events)?$/, methods: ["GET"] },
  { path: /^\/dashboards\/shared\/[^/]+(\/data)?$/, methods: ["GET"] },
  // Third-party callbacks, which check their own signature, secret or state.
  { path: /^\/billing\/webhook$/, methods: ["POST"] },
  { path: /^\/(github-workflow\/webhook|issue-pickup\/github)$/, methods: ["POST"] },
  { path: /^\/alertmanager\/webhook$/, methods: ["POST"] },
  { path: /^\/integrations\/slack\/(events|interactions)$/, methods: ["POST"] },
  { path: /^\/integrations\/discord\/interactions$/, methods: ["POST"] },
  { path: /^\/integrations\/msteams\/messages$/, methods: ["POST"] },
  { path: /^\/google\/workspace\/callback$/, methods: ["GET"] },
  // Public pages.
  { path: /^\/status(\/enums|\/incidents(\/[^/]+)?)?$/, methods: ["GET"] },
  { path: /^\/billing\/plans$/, methods: ["GET"] },
  { path: /^\/marketplace(\/[^/]+)?$/, methods: ["GET"] },
  { path: /^\/embed\/config$/, methods: ["GET"] },
  { path: /^\/push\/vapid-key$/, methods: ["GET"] },
];

/** Path under /api with the version removed, e.g. /api/v1/recipes/ -> /recipes. */
function routePath(path) {
  return path.toLowerCase().replace(/^\/v1(?=\/|$)/, "").replace(/\/+$/, "") || "/";
}

/**
 * @param {string} method
 * @param {string} path Path relative to the /api mount.
 */
export function isOpenApiRoute(method, path) {
  const target = routePath(path);
  const verb = method === "HEAD" ? "GET" : method;
  return OPEN_ROUTES.some((r) => r.path.test(target) && (!r.methods || r.methods.includes(verb)));
}

function presentedKeys(req) {
  const auth = req.headers.authorization;
  return [
    auth?.startsWith("Bearer ") ? auth.slice(7) : null,
    req.headers["x-api-key"],
    req.headers["x-user-api-key"],
    req.headers["x-admin-api-key"],
    req.headers["x-backup-admin-key"],
  ]
    .map((k) => (typeof k === "string" ? k.trim() : ""))
    .filter(Boolean);
}

/**
 * @param {{ API_KEY?: string, API_KEY_PREVIOUS?: string | null }} keys
 * @returns {(req: object) => boolean} Whether the caller is signed in or sent a key this server knows.
 */
export function createCallerCheck({ API_KEY, API_KEY_PREVIOUS }) {
  return (req) => {
    if (req.session?.userId) return true;
    const known = [
      API_KEY,
      API_KEY_PREVIOUS,
      process.env.ADMIN_API_KEY,
      process.env.ADMIN_API_KEY_PREVIOUS,
      process.env.BACKUP_ADMIN_KEY,
    ]
      .map((k) => k?.trim())
      .filter(Boolean);
    return presentedKeys(req).some((key) => known.includes(key) || Boolean(resolveKeyInfo(key)));
  };
}

/** Middleware for app.use("/api", ...). Does nothing when API_KEY is not set. */
export function createApiAccessGate({ API_KEY, API_KEY_PREVIOUS, apiError }) {
  const isKnownCaller = createCallerCheck({ API_KEY, API_KEY_PREVIOUS });
  return (req, res, next) => {
    if (!API_KEY || req.method === "OPTIONS") return next();
    if (isOpenApiRoute(req.method, req.path) || isKnownCaller(req)) return next();
    return apiError(
      res,
      401,
      "AUTH_REQUIRED",
      "Unauthorized",
      "Sign in, or send Authorization: Bearer <key>, x-api-key, or x-user-api-key.",
    );
  };
}
