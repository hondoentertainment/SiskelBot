/**
 * Resolve a view stylesheet URL for both source modules and hashed dist chunks.
 * Bundled views live under /dist/chunks/, where a sibling .css file is not emitted.
 */
export function viewStylesheetHref(metaUrl, filename) {
  try {
    const url = new URL(metaUrl, "http://localhost");
    if (url.pathname.includes("/dist/")) {
      return `/src/views/${filename}`;
    }
  } catch {
    /* fall through to a sibling URL */
  }
  return new URL(`./${filename}`, metaUrl).href;
}
