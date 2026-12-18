import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type MaintenancePhotoContentType = (typeof ALLOWED_TYPES)[number];
const MAX_BYTES = 3 * 1024 * 1024;

function opaqueScope(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function storageConfig() {
  const baseUrl = (process.env.BUILT_IN_FORGE_API_URL || "").replace(/\/+$/, "");
  const key = process.env.BUILT_IN_FORGE_API_KEY;
  if (!baseUrl || !key) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "خدمة تخزين الصور غير مهيأة" });
  return { baseUrl, key };
}

function hasExpectedSignature(buffer: Buffer, contentType: MaintenancePhotoContentType) {
  if (contentType === "image/jpeg") return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (contentType === "image/png") return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
}

export function decodeMaintenancePhoto(base64: string, contentType: MaintenancePhotoContentType) {
  if (!ALLOWED_TYPES.includes(contentType)) throw new TRPCError({ code: "BAD_REQUEST", message: "نوع الصورة غير مدعوم" });
  const clean = base64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  if (!clean || clean.length > Math.ceil(MAX_BYTES * 4 / 3) + 8) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "حجم الصورة يتجاوز 3MB" });
  const buffer = Buffer.from(clean, "base64");
  if (!buffer.length || buffer.length > MAX_BYTES) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "حجم الصورة يتجاوز 3MB" });
  if (!hasExpectedSignature(buffer, contentType)) throw new TRPCError({ code: "BAD_REQUEST", message: "محتوى الصورة لا يطابق نوع الملف" });
  return buffer;
}

export async function uploadPrivateMaintenancePhoto(input: {
  storeId: string;
  maintenanceId: string;
  contentType: MaintenancePhotoContentType;
  base64: string;
}) {
  const buffer = decodeMaintenancePhoto(input.base64, input.contentType);
  const { baseUrl, key: forgeKey } = storageConfig();
  const extension = input.contentType === "image/png" ? "png" : input.contentType === "image/webp" ? "webp" : "jpg";
  const randomKey = randomUUID().replaceAll("-", "").slice(0, 24);
  const fileKey = `maintenance-private/${opaqueScope(input.storeId)}/${opaqueScope(input.maintenanceId)}/${randomKey}.${extension}`;
  const presignUrl = new URL("v1/storage/presign/put", `${baseUrl}/`);
  presignUrl.searchParams.set("path", fileKey);
  presignUrl.searchParams.set("contentType", input.contentType);
  const presignResponse = await fetch(presignUrl, { headers: { Authorization: `Bearer ${forgeKey}` } });
  if (!presignResponse.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر تجهيز رفع صورة الصيانة" });
  const { url } = await presignResponse.json() as { url?: string };
  if (!url) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر تجهيز رفع صورة الصيانة" });
  const uploadResponse = await fetch(url, { method: "PUT", headers: { "Content-Type": input.contentType }, body: buffer });
  if (!uploadResponse.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر رفع صورة الصيانة" });
  return { fileKey, sizeBytes: buffer.length };
}

export async function getPrivateMaintenancePhotoUrl(fileKey: string) {
  if (!fileKey.startsWith("maintenance-private/")) throw new TRPCError({ code: "NOT_FOUND", message: "الصورة غير موجودة" });
  const { baseUrl, key } = storageConfig();
  const url = new URL("v1/storage/presign/get", `${baseUrl}/`);
  url.searchParams.set("path", fileKey);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${key}` } });
  if (!response.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر فتح صورة الصيانة" });
  const payload = await response.json() as { url?: string };
  if (!payload.url) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر فتح صورة الصيانة" });
  return payload.url;
}
