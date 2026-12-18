import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { decodeMaintenancePhoto, type MaintenancePhotoContentType } from "./maintenancePhotoStorage";
import { CUSTOMER_PURCHASE_PRIVATE_PREFIX } from "../shared/customerPurchase";

/**
 * Seller ID photos are personal documents. They are stored under a private
 * prefix that the public storage proxy refuses (server/index.ts) and are only
 * opened through a short-lived signed URL for staff with purchasesManage.
 */
function opaqueScope(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}
function storageConfig() {
  const baseUrl = (process.env.BUILT_IN_FORGE_API_URL || "").replace(/\/+$/, "");
  const key = process.env.BUILT_IN_FORGE_API_KEY;
  if (!baseUrl || !key) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "خدمة تخزين الصور غير مهيأة" });
  return { baseUrl, key };
}
export function customerIdPhotoKey(storeId: string, customerPurchaseId: string, contentType: MaintenancePhotoContentType) {
  const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
  const randomKey = randomUUID().replaceAll("-", "").slice(0, 24);
  return `${CUSTOMER_PURCHASE_PRIVATE_PREFIX}${opaqueScope(storeId)}/${opaqueScope(customerPurchaseId)}/${randomKey}.${extension}`;
}
export async function uploadPrivateCustomerIdPhoto(input: {
  storeId: string;
  customerPurchaseId: string;
  contentType: MaintenancePhotoContentType;
  base64: string;
}) {
  const buffer = decodeMaintenancePhoto(input.base64, input.contentType);
  const { baseUrl, key: forgeKey } = storageConfig();
  const fileKey = customerIdPhotoKey(input.storeId, input.customerPurchaseId, input.contentType);
  const presignUrl = new URL("v1/storage/presign/put", `${baseUrl}/`);
  presignUrl.searchParams.set("path", fileKey);
  presignUrl.searchParams.set("contentType", input.contentType);
  const presignResponse = await fetch(presignUrl, { headers: { Authorization: `Bearer ${forgeKey}` } });
  if (!presignResponse.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر تجهيز رفع صورة الهوية" });
  const { url } = await presignResponse.json() as { url?: string };
  if (!url) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر تجهيز رفع صورة الهوية" });
  const uploadResponse = await fetch(url, { method: "PUT", headers: { "Content-Type": input.contentType }, body: buffer });
  if (!uploadResponse.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر رفع صورة الهوية" });
  return { fileKey, sizeBytes: buffer.length };
}
export async function getPrivateCustomerIdPhotoUrl(fileKey: string) {
  if (!fileKey.startsWith(CUSTOMER_PURCHASE_PRIVATE_PREFIX)) throw new TRPCError({ code: "NOT_FOUND", message: "الصورة غير موجودة" });
  const { baseUrl, key } = storageConfig();
  const url = new URL("v1/storage/presign/get", `${baseUrl}/`);
  url.searchParams.set("path", fileKey);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${key}` } });
  if (!response.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر فتح صورة الهوية" });
  const payload = await response.json() as { url?: string };
  if (!payload.url) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر فتح صورة الهوية" });
  return payload.url;
}
