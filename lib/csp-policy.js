/**
 * Content Security Policy defaults.
 * On unless DISABLE_CSP=1 or ENABLE_CSP=0. Production enforces; other
 * environments stay report-only unless CSP_ENFORCE=1.
 */

export function isCspEnabled(env = process.env) {
  if (env.DISABLE_SECURITY_HEADERS === "1") return false;
  if (env.DISABLE_CSP === "1") return false;
  if (env.ENABLE_CSP === "0") return false;
  return true;
}

export function isCspReportOnly(env = process.env, isProduction = env.NODE_ENV === "production") {
  if (env.CSP_REPORT_ONLY === "1") return true;
  if (env.CSP_ENFORCE === "0") return true;
  if (isProduction) return env.CSP_ENFORCE === "0";
  return env.CSP_ENFORCE !== "1";
}

export function buildCspDirectives() {
  return {
    "default-src": ["'self'"],
    "script-src": ["'self'", "https://cdn.jsdelivr.net", "https://esm.sh", "'unsafe-inline'"],
    "style-src": ["'self'", "https://cdn.jsdelivr.net", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "connect-src": ["'self'", "https://api.openai.com", "wss:", "ws:", "blob:"],
    "font-src": ["'self'", "https://cdn.jsdelivr.net", "https:"],
    "media-src": ["'self'", "blob:", "data:"],
    "worker-src": ["'self'", "blob:"],
    "frame-ancestors": ["'self'"],
    "base-uri": ["'self'"],
    "object-src": ["'none'"],
  };
}

export function buildCspHelmetOptions(env = process.env, isProduction = env.NODE_ENV === "production") {
  if (!isCspEnabled(env)) return false;
  return {
    reportOnly: isCspReportOnly(env, isProduction),
    directives: buildCspDirectives(),
  };
}
