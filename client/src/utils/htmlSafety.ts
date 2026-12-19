// UIX-01 (Batch 8): helpers for documents that are assembled as HTML strings and written into a
// hidden export frame (invoice print / share / PDF).
//
// Every dynamic value that reaches such a document must pass through escapeHtml() (text and
// attribute values) or one of the validators below (image sources, base64 payloads). The frame is
// then sandboxed without script permission and the document carries a script-free CSP, so a value
// that slips through still cannot run code.

/** Escape text for an HTML text node or a double/single quoted attribute value. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;")
    .replaceAll("`", "&#096;");
}

const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_RELATIVE = /^\/(?!\/)[^\s"'<>`\\]*$/;

/**
 * Return an image URL that is safe to place in an <img src>, already escaped for an attribute, or ""
 * when the value is not an https URL, a same-origin absolute path or a base64 raster/SVG data URL.
 * javascript:, vbscript:, data:text/html, protocol-relative and credentialed URLs are all rejected.
 */
export function safeImageSrc(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (SAFE_DATA_IMAGE.test(raw)) return escapeHtml(raw);
  if (SAFE_RELATIVE.test(raw)) return escapeHtml(raw);
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.username || url.password) return "";
    if (/[\s"'<>`\\]/.test(raw)) return "";
    return escapeHtml(url.href);
  } catch {
    return "";
  }
}

/** Base64 payload for an embedded font. Anything else becomes an empty string. */
export function safeBase64(value: unknown): string {
  const raw = String(value ?? "");
  return /^[A-Za-z0-9+/=]*$/.test(raw) ? raw : "";
}

/**
 * Script-free Content-Security-Policy for an exported document: no scripts, no frames, no forms, no
 * network except images; fonts and styles are inline/data only.
 */
export const EXPORT_DOCUMENT_CSP =
  "default-src 'none'; img-src 'self' data: https: blob:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/**
 * Sandbox a hidden export frame. The parent still reads the frame document (allow-same-origin) and
 * prints it (allow-modals), but nothing inside the frame can run script.
 */
export function hardenExportFrame(frame: HTMLIFrameElement): HTMLIFrameElement {
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  return frame;
}
