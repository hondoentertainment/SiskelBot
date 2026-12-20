(function () {
  function readCookie(name) {
    const parts = String(document.cookie || "").split(";");
    for (const part of parts) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      if (part.slice(0, idx).trim() !== name) continue;
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
    return "";
  }

  function sameOrigin(url) {
    try {
      return new URL(url, window.location.href).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  const originalFetch = window.fetch.bind(window);
  window.fetch = function csrfFetch(input, init) {
    const opts = init ? { ...init } : {};
    const method = String(opts.method || (input && input.method) || "GET").toUpperCase();
    const url = typeof input === "string" ? input : input && input.url;
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS" && sameOrigin(url || window.location.href)) {
      const headers = new Headers(opts.headers || (input && input.headers) || {});
      if (!headers.has("X-CSRF-Token")) {
        const token = readCookie("siskel_csrf");
        if (token) headers.set("X-CSRF-Token", token);
      }
      opts.headers = headers;
      if (!opts.credentials) opts.credentials = "same-origin";
    }
    return originalFetch(input, opts);
  };
})();
