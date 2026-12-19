/**
 * Single client path for POST /api/upload-image (store logo, product images, support attachments).
 *
 * The server protects every state-changing /api request with a double-submit CSRF token: the
 * `milon_csrf` cookie value must be echoed in the `x-csrf-token` header. Plain `fetch` calls did
 * not send it, so every upload was rejected with 403. This helper sends it, retries once on 419
 * (cookie just issued, same contract as the tRPC link in main.tsx), and turns failures into
 * readable Arabic messages.
 */

const UPLOAD_ENDPOINT = "/api/upload-image";
const CSRF_COOKIE = "milon_csrf";
const CSRF_HEADER = "x-csrf-token";

/** The server rejects base64 payloads above 5 MiB (and JSON bodies above 5 MB). */
export const MAX_UPLOAD_BASE64_LENGTH = 5 * 1024 * 1024 - 4096;
/** Largest raw file that still fits once base64-encoded (~3.7 MB). */
export const MAX_UPLOAD_FILE_BYTES = Math.floor((MAX_UPLOAD_BASE64_LENGTH / 4) * 3);

export const UPLOAD_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;

export class ImageUploadError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ImageUploadError";
    this.status = status;
  }
}

export interface UploadedImage {
  url: string;
  key?: string;
}

export function readCsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${CSRF_COOKIE}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : "";
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new ImageUploadError("تعذرت قراءة الصورة من جهازك", 0));
    reader.readAsDataURL(blob);
  });
}

function containsArabic(value: string): boolean {
  return /[\u0600-\u06FF]/.test(value);
}

async function readServerMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown; message?: unknown };
    const raw = typeof body?.error === "string" ? body.error : typeof body?.message === "string" ? body.message : "";
    return raw.trim();
  } catch {
    return "";
  }
}

export function uploadErrorMessage(status: number, serverMessage = ""): string {
  if (serverMessage && containsArabic(serverMessage)) return serverMessage;
  if (status === 401 || status === 404) return "انتهت الجلسة، سجّل الدخول مرة أخرى ثم أعد رفع الصورة";
  if (status === 403 || status === 419) return "تعذر التحقق من الطلب، حدّث الصفحة ثم حاول مرة أخرى";
  if (status === 413) return "حجم الصورة كبير جداً، اختر صورة أصغر من 3.5 ميجابايت";
  if (status === 415 || status === 400) return "نوع الصورة غير مدعوم، استخدم PNG أو JPG أو WEBP";
  if (status === 429) return "طلبات كثيرة خلال وقت قصير، انتظر قليلاً ثم حاول مرة أخرى";
  if (status >= 500) return "تعذر حفظ الصورة في التخزين الآن، حاول بعد قليل";
  return "فشل رفع الصورة، يرجى المحاولة مرة أخرى";
}

function normalizeContentType(type: string): (typeof UPLOAD_IMAGE_TYPES)[number] | null {
  const value = type.toLowerCase();
  if (value === "image/jpg") return "image/jpeg";
  return (UPLOAD_IMAGE_TYPES as readonly string[]).includes(value) ? (value as (typeof UPLOAD_IMAGE_TYPES)[number]) : null;
}

function post(body: string): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = readCsrfToken();
  if (token) headers[CSRF_HEADER] = token;
  return fetch(UPLOAD_ENDPOINT, { method: "POST", headers, body, credentials: "include" });
}

/**
 * Upload an image (File or Blob) and return its `/manus-storage/...` URL.
 * Throws `ImageUploadError` with an Arabic, user-facing message on any failure.
 */
export async function uploadImage(file: Blob, filename: string): Promise<UploadedImage> {
  const contentType = normalizeContentType(file.type || "");
  if (!contentType) throw new ImageUploadError(uploadErrorMessage(415), 415);
  if (file.size > MAX_UPLOAD_FILE_BYTES) throw new ImageUploadError(uploadErrorMessage(413), 413);

  const base64 = await blobToBase64(file);
  if (!base64 || base64.length > MAX_UPLOAD_BASE64_LENGTH) {
    throw new ImageUploadError(uploadErrorMessage(base64 ? 413 : 0), base64 ? 413 : 0);
  }
  const body = JSON.stringify({ base64, filename, contentType });

  let response: Response;
  try {
    response = await post(body);
    if (response.status === 419) {
      // The server has just issued the CSRF cookie; give the browser a moment, then retry once.
      await new Promise((resolve) => setTimeout(resolve, 100));
      response = await post(body);
    }
  } catch {
    throw new ImageUploadError("تعذر الاتصال بالخادم، تحقق من الإنترنت ثم حاول مرة أخرى", 0);
  }

  if (!response.ok) {
    throw new ImageUploadError(uploadErrorMessage(response.status, await readServerMessage(response)), response.status);
  }
  const data = (await response.json().catch(() => null)) as { url?: unknown; key?: unknown } | null;
  if (!data || typeof data.url !== "string" || !data.url) {
    throw new ImageUploadError(uploadErrorMessage(502), 502);
  }
  return { url: data.url, key: typeof data.key === "string" ? data.key : undefined };
}

export function imageUploadMessage(error: unknown): string {
  return error instanceof ImageUploadError ? error.message : "فشل رفع الصورة، يرجى المحاولة مرة أخرى";
}
