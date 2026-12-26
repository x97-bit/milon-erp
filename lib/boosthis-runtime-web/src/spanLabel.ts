/** Pure shared call label: no collector, transport, entitlement, UI or IO. */
import { MAX_PART_NAME, normalizeRouteLabel } from "./partName";

/** Extract just the pathname from a URL-ish string (never the scheme/host,
 *  query, or hash), so `spanLabel` never carries an origin or query value. */
function pathOf(url: string): string {
  try {
    // Resolve against a dummy base so relative URLs parse too.
    return new URL(url, "http://x").pathname;
  } catch {
    const q = url.search(/[?#]/);
    return q >= 0 ? url.slice(0, q) : url;
  }
}

/** Build the code-defined `${METHOD} ${normalizedPath}` label, or refuse it. */
export function spanLabel(method: string, url: string): string | null {
  const path = normalizeRouteLabel(pathOf(url));
  if (path === null) return null;
  const label = `${String(method).toUpperCase()} ${path}`;
  return label.length <= MAX_PART_NAME ? label : null;
}

