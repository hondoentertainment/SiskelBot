/**
 * Adds the key saved in Settings to same-origin /api requests that carry no
 * credentials of their own. Load before any script that calls the API.
 */
(function () {
  if (typeof window === 'undefined' || !window.fetch || window.SiskelApiKey) return;

  function read(store, name) {
    try { return (window[store].getItem(name) || '').trim(); } catch (_) { return ''; }
  }

  function authHeadersFor(url) {
    const target = new URL(url, window.location.href);
    if (target.origin !== window.location.origin || !target.pathname.startsWith('/api/')) return {};
    const userKey = read('sessionStorage', 'siskelbot-user-api-key');
    if (userKey) return { 'x-user-api-key': userKey };
    const key = read('sessionStorage', 'siskelbot-api-key') || read('localStorage', 'siskelbot_api_key');
    if (!key) return {};
    return target.pathname.startsWith('/api/v2/') ? { authorization: 'Bearer ' + key } : { 'x-api-key': key };
  }

  const CREDENTIAL_HEADERS = ['authorization', 'x-api-key', 'x-user-api-key', 'x-admin-api-key', 'x-backup-admin-key'];
  const originalFetch = window.fetch;

  window.fetch = function (input, init) {
    const request = typeof Request !== 'undefined' && input instanceof Request ? input : null;
    let extra = {};
    try { extra = authHeadersFor(request ? request.url : String(input)); } catch (_) { /* leave the call as it is */ }
    if (Object.keys(extra).length === 0) return originalFetch.call(this, input, init);
    const headers = new Headers((init && init.headers) || (request ? request.headers : undefined));
    if (CREDENTIAL_HEADERS.some((h) => headers.has(h))) return originalFetch.call(this, input, init);
    for (const [name, value] of Object.entries(extra)) headers.set(name, value);
    return originalFetch.call(this, input, { ...init, headers });
  };

  window.SiskelApiKey = { headersFor: authHeadersFor };
})();
