import path from "node:path";
import type { ServerResponse } from "node:http";

// Keep document launches fresh while allowing inexpensive ETag/304 reuse.
// Hashed /assets files remain on their separate immutable, one-year policy.
export const PUBLIC_HTML_CACHE_CONTROL = "no-cache, max-age=0, must-revalidate";

export function setPublicStaticHeaders(
  res: ServerResponse,
  filePath: string
): void {
  if (path.extname(filePath).toLowerCase() === ".html") {
    res.setHeader("Cache-Control", PUBLIC_HTML_CACHE_CONTROL);
  }
}
