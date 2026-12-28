/**
 * GET /api/v1/csrf — issue or return the CSRF token for cookie sessions.
 */
export function mountCsrfRoutes(app, deps) {
  const { apiRoute } = deps;
  apiRoute("get", "/csrf", (req, res) => {
    res.json({ token: req.csrfToken || null });
  });
}
