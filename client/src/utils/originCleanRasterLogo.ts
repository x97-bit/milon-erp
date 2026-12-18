const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_RASTER_BYTES = 2 * 1024 * 1024;
const MAX_RASTER_PIXELS = 4_000_000;

const ALLOWED_RASTER_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
]);

export type OriginCleanRasterLogo =
  | { kind: "image"; dataUrl: string }
  | { kind: "unavailable" };

export type OriginCleanRasterLogoOptions = {
  timeoutMs?: number;
  maxBytes?: number;
  maxPixels?: number;
};

function normalizedMimeType(value: string | null | undefined): string {
  return (value ?? "").split(";", 1)[0].trim().toLowerCase();
}

function isAllowedRasterMimeType(value: string | null | undefined): value is string {
  return ALLOWED_RASTER_MIME_TYPES.has(normalizedMimeType(value));
}

function isInlineRasterDataUrl(value: string): boolean {
  return /^data:(?:image\/(?:png|jpeg|webp|gif|avif))(?:;[^,]*)?;base64,[a-z0-9+/=\s]+$/i.test(value);
}

function inlineRasterMimeType(value: string): string {
  return normalizedMimeType(value.slice("data:".length, value.indexOf(",")));
}

function inlineRasterBlob(value: string, mimeType: string, maxBytes: number): Blob {
  // The grammar check above allows whitespace in base64; remove it before both
  // bounding and decoding, so the declared size cannot be bypassed with padding.
  const payload = value.slice(value.indexOf(",") + 1).replaceAll(/\s/g, "");
  if (Math.ceil(payload.length * 0.75) > maxBytes) {
    throw new Error("Raster logo exceeds the byte limit");
  }
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  if (bytes.byteLength > maxBytes) {
    throw new Error("Raster logo exceeds the byte limit");
  }
  return new Blob([bytes.buffer], { type: mimeType });
}

function unavailable(): OriginCleanRasterLogo {
  return { kind: "unavailable" };
}

function readFileAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Unable to encode raster logo"));
    reader.onload = () => typeof reader.result === "string"
      ? resolve(reader.result)
      : reject(new Error("Raster logo did not encode to a string"));
    reader.readAsDataURL(blob);
  });
}

async function readBoundedBlob(response: Response, mimeType: string, maxBytes: number): Promise<Blob> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    const declaredLength = Number(contentLength);
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0 || declaredLength > maxBytes) {
      throw new Error("Raster logo exceeds the byte limit");
    }
  }

  if (!response.body) {
    const blob = await response.blob();
    if (blob.size > maxBytes) throw new Error("Raster logo exceeds the byte limit");
    return new Blob([blob], { type: mimeType });
  }

  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      byteLength += value.byteLength;
      if (byteLength > maxBytes) {
        await reader.cancel("Raster logo exceeds the byte limit");
        throw new Error("Raster logo exceeds the byte limit");
      }
      // Copy into an ArrayBuffer owned by this accumulator. This avoids retaining a
      // transport buffer and is accepted as a BlobPart in every supported TS lib.
      const copy = new Uint8Array(value.byteLength);
      copy.set(value);
      chunks.push(copy.buffer);
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks, { type: mimeType });
}

async function assertRasterSignature(blob: Blob, mimeType: string): Promise<void> {
  const bytes = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  const startsWith = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  const asciiAt = (offset: number, text: string) => [...text].every((character, index) => bytes[offset + index] === character.charCodeAt(0));
  const isPng = startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  const isJpeg = startsWith(0xff, 0xd8, 0xff);
  const isGif = asciiAt(0, "GIF87a") || asciiAt(0, "GIF89a");
  const isWebp = asciiAt(0, "RIFF") && asciiAt(8, "WEBP");
  // ISO BMFF: the first box is ftyp and image/avif uses an avif/avis major or compatible brand.
  const isAvif = asciiAt(4, "ftyp") && (asciiAt(8, "avif") || asciiAt(8, "avis") || asciiAt(16, "avif") || asciiAt(16, "avis"));
  const valid = (mimeType === "image/png" && isPng)
    || (mimeType === "image/jpeg" && isJpeg)
    || (mimeType === "image/gif" && isGif)
    || (mimeType === "image/webp" && isWebp)
    || (mimeType === "image/avif" && isAvif);
  if (!valid) throw new Error("Raster logo signature does not match its MIME type");
}

function decodeRaster(dataUrl: string, maxPixels: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const rejectInvalid = () => reject(new Error("Raster logo could not be decoded"));
    image.onload = () => {
      const pixels = image.naturalWidth * image.naturalHeight;
      if (!Number.isSafeInteger(pixels) || image.naturalWidth < 1 || image.naturalHeight < 1 || pixels > maxPixels) {
        rejectInvalid();
        return;
      }
      if (typeof image.decode === "function") {
        image.decode().then(() => resolve(), rejectInvalid);
      } else {
        resolve();
      }
    };
    image.onerror = rejectInvalid;
    image.decoding = "async";
    // This is a data URL created from a CORS-readable blob, never an external image URL.
    image.src = dataUrl;
  });
}

function timed<T>(promise: Promise<T>, timeoutMs: number, controller: AbortController): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      controller.abort();
      reject(new Error("Raster logo preparation timed out"));
    }, timeoutMs);
    promise.then(
      (value) => { window.clearTimeout(timeout); resolve(value); },
      (error) => { window.clearTimeout(timeout); reject(error); },
    );
  });
}

/**
 * Make a canvas-safe logo source for a document capture.
 *
 * The caller may supply only a same-origin URL (the production brand asset), or an
 * already inline raster data URL. A same-origin endpoint may redirect, but `mode:
 * "cors"` still requires browser CORS approval before the final response body can
 * be read. No credentials, server proxy, opaque response, SVG, or canvas conversion
 * is used. Any rejected fetch, redirect/CORS failure, invalid MIME, oversized asset,
 * or decode failure returns the explicit unavailable state so the report can render
 * text branding instead of putting an unsafe image in the capture DOM.
 */
export async function prepareOriginCleanRasterLogo(
  source: string,
  options: OriginCleanRasterLogoOptions = {},
): Promise<OriginCleanRasterLogo> {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof FileReader === "undefined") {
    return unavailable();
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_RASTER_BYTES;
  const maxPixels = options.maxPixels ?? MAX_RASTER_PIXELS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isSafeInteger(maxPixels) || maxPixels < 1) {
    return unavailable();
  }

  const value = source.trim();
  if (!value) return unavailable();

  try {
    if (isInlineRasterDataUrl(value)) {
      const mimeType = inlineRasterMimeType(value);
      if (!isAllowedRasterMimeType(mimeType)) return unavailable();
      // A raster-looking MIME declaration is not sufficient: reject SVG/text or a
      // different raster format before it can enter the capture document as data URL.
      const blob = inlineRasterBlob(value, mimeType, maxBytes);
      await assertRasterSignature(blob, mimeType);
      const controller = new AbortController();
      await timed(decodeRaster(value, maxPixels), timeoutMs, controller);
      return { kind: "image", dataUrl: value };
    }

    const sourceUrl = new URL(value, window.location.href);
    // This helper is intentionally not a general browser or server-side URL fetcher.
    // Only the known same-origin brand path is eligible to start a network request.
    if (sourceUrl.origin !== window.location.origin || !/^https?:$/.test(sourceUrl.protocol)) {
      return unavailable();
    }

    const controller = new AbortController();
    const prepared = timed((async () => {
      // `cors` and `omit` are deliberate: final redirect targets must grant browser
      // read access, and no session cookie/credential can be sent to them.
      const response = await fetch(sourceUrl.toString(), {
        mode: "cors",
        credentials: "omit",
        redirect: "follow",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
      if (!response.ok || response.type === "opaque" || response.type === "opaqueredirect") {
        throw new Error("Raster logo response is not readable");
      }
      const mimeType = normalizedMimeType(response.headers.get("content-type"));
      if (!isAllowedRasterMimeType(mimeType)) {
        throw new Error("Raster logo MIME type is not allowed");
      }
      const blob = await readBoundedBlob(response, mimeType, maxBytes);
      await assertRasterSignature(blob, mimeType);
      const dataUrl = await readFileAsDataUrl(blob);
      await decodeRaster(dataUrl, maxPixels);
      return dataUrl;
    })(), timeoutMs, controller);

    return { kind: "image", dataUrl: await prepared };
  } catch {
    return unavailable();
  }
}

export const originCleanRasterLogoLimits = {
  maxBytes: MAX_RASTER_BYTES,
  maxPixels: MAX_RASTER_PIXELS,
  timeoutMs: DEFAULT_TIMEOUT_MS,
} as const;
