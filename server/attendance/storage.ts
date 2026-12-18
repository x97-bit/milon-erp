/**
 * Private storage for attendance biometrics (reference photo, punch selfies).
 * Same pattern as maintenancePhotoStorage: Forge presigned PUT/GET under a prefix that the
 * public /manus-storage proxy refuses to serve. Owners view images through short-lived
 * presigned URLs returned by permission-checked procedures only.
 */
import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";

export const ATTENDANCE_PRIVATE_PREFIX = "attendance-private/";
/** Dawam MAX_SELFIE_BYTES. */
export const MAX_ATTENDANCE_IMAGE_BYTES = 400 * 1024;

function opaqueScope(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function storageConfig() {
  const baseUrl = (process.env.BUILT_IN_FORGE_API_URL || "").replace(/\/+$/, "");
  const key = process.env.BUILT_IN_FORGE_API_KEY;
  if (!baseUrl || !key) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "خدمة تخزين الصور غير مهيأة" });
  return { baseUrl, key };
}

/** Dawam decodeJpeg: base64 / data URL -> JPEG bytes (magic FF D8 FF, 1000..max bytes). */
export function decodeAttendanceJpeg(dataUrlOrB64: string, maxBytes = MAX_ATTENDANCE_IMAGE_BYTES): Buffer {
  const b64 = String(dataUrlOrB64 || "").replace(/^data:image\/jpeg;base64,/, "");
  if (!b64 || b64.length > Math.ceil((maxBytes * 4) / 3) + 8 || !/^[A-Za-z0-9+/=]+$/.test(b64)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "صورة غير صالحة" });
  }
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 1000 || buf.length > maxBytes) throw new TRPCError({ code: "BAD_REQUEST", message: "حجم الصورة غير مقبول" });
  if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "يجب أن تكون الصورة بصيغة JPEG" });
  }
  return buf;
}

export async function uploadAttendanceImage(input: {
  storeId: string;
  employeeId: string;
  kind: "reference" | "selfie" | "challenge";
  month: string; // YYYY-MM
  bytes: Buffer;
}): Promise<string> {
  const { baseUrl, key } = storageConfig();
  const randomKey = randomUUID().replaceAll("-", "").slice(0, 24);
  const fileKey = `${ATTENDANCE_PRIVATE_PREFIX}${opaqueScope(input.storeId)}/${opaqueScope(input.employeeId)}/${input.kind}/${input.month}/${randomKey}.jpg`;
  const presignUrl = new URL("v1/storage/presign/put", `${baseUrl}/`);
  presignUrl.searchParams.set("path", fileKey);
  presignUrl.searchParams.set("contentType", "image/jpeg");
  const presign = await fetch(presignUrl, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  if (!presign.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذّر حفظ صورة البصمة" });
  const { url } = (await presign.json()) as { url?: string };
  if (!url) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذّر حفظ صورة البصمة" });
  const put = await fetch(url, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array(input.bytes), signal: AbortSignal.timeout(20_000) });
  if (!put.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذّر حفظ صورة البصمة" });
  return fileKey;
}

export async function attendanceImageUrl(fileKey: string): Promise<string> {
  if (!fileKey.startsWith(ATTENDANCE_PRIVATE_PREFIX)) throw new TRPCError({ code: "NOT_FOUND", message: "الصورة غير موجودة" });
  const { baseUrl, key } = storageConfig();
  const url = new URL("v1/storage/presign/get", `${baseUrl}/`);
  url.searchParams.set("path", fileKey);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذّر فتح الصورة" });
  const payload = (await res.json()) as { url?: string };
  if (!payload.url) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذّر فتح الصورة" });
  return payload.url;
}

/** Server-side fetch of a private image (used to re-derive a face template). */
export async function fetchAttendanceImage(fileKey: string): Promise<Buffer | null> {
  try {
    const url = await attendanceImageUrl(fileKey);
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}
