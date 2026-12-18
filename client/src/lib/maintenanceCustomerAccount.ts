import type {
  MaintenanceCustomerAccountDevice,
  MaintenanceCustomerAccountKey,
  MaintenanceCustomerAccountReviewReason,
} from "@shared/maintenanceCustomerAccount";

/** The server remains the only authority for amounts; this is display-only. */
export function formatMaintenanceCustomerIqd(value: number): string {
  return `${value.toLocaleString("en-US")} د.ع`;
}

/** A stable local token used only for React keys and stale-response checks. */
export function maintenanceCustomerKeyToken(
  key: MaintenanceCustomerAccountKey,
): string {
  if (key.kind === "profile") return `profile:${key.customerProfileId}`;
  return key.kind === "phone"
    ? `phone:${key.normalizedPhone}`
    : `repair:${key.maintenanceId}`;
}

export function maintenanceCustomerKeysEqual(
  left: MaintenanceCustomerAccountKey,
  right: MaintenanceCustomerAccountKey,
): boolean {
  return (
    maintenanceCustomerKeyToken(left) === maintenanceCustomerKeyToken(right)
  );
}

/** The same human-readable identity is used by rows, checkboxes and allocation review.
 * Keep the full repair reference as a fallback even when IMEI suffixes collide.
 */
export function maintenanceCustomerDeviceIdentity(
  device: MaintenanceCustomerAccountDevice,
  text: (arabic: string, english: string) => string,
): string {
  return [
    device.deviceModel,
    device.deviceImei
      ? `${text("IMEI ينتهي بـ", "IMEI ending in")} ${device.deviceImei.slice(-4)}`
      : text("IMEI غير متاح", "IMEI unavailable"),
    device.issueDescription,
    `${text("المرجع", "Reference")}: ${device.maintenanceId}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export type MaintenanceReceiptFollowUp = {
  operation: "settlement" | "debt_payment";
  requestId: string;
  previewRevision: string;
};
const FOLLOW_UP_KEY = "milon:maintenance:receipt-follow-up:v1";

/** Identity scope only; no auth token, plan or financial data is retained here. */
export function maintenanceReceiptSessionScope(): string {
  try {
    if (typeof window === "undefined") return "anonymous";
    return JSON.stringify([
      window.sessionStorage.getItem("authOpenId") || "",
      window.sessionStorage.getItem("currentStoreId") || "",
      window.sessionStorage.getItem("authRole") || "",
    ]);
  } catch {
    return "storage-unavailable";
  }
}

/** Store only the opaque lookup tuple, never the plan, amounts, names, phone or account key.
 * The protected server query rechecks the current actor's permissions and ownership.
 * A restored tuple is follow-up only: it can never be converted into an execute payload.
 */
export function readMaintenanceReceiptFollowUp(): MaintenanceReceiptFollowUp | null {
  try {
    if (typeof window === "undefined") return null;
    const value = JSON.parse(
      window.sessionStorage.getItem(
        `${FOLLOW_UP_KEY}:${maintenanceReceiptSessionScope()}`,
      ) || "null",
    );
    if (
      value &&
      (value.operation === "settlement" ||
        value.operation === "debt_payment") &&
      typeof value.requestId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value.requestId,
      ) &&
      typeof value.previewRevision === "string" &&
      /^[a-f0-9]{64}$/i.test(value.previewRevision)
    )
      return {
        operation: value.operation,
        requestId: value.requestId,
        previewRevision: value.previewRevision,
      };
  } catch {
    /* Storage may be unavailable; the mounted workspace retains its in-memory draft. */
  }
  return null;
}

export function saveMaintenanceReceiptFollowUp(
  value: MaintenanceReceiptFollowUp | null,
  scope = maintenanceReceiptSessionScope(),
): void {
  try {
    if (typeof window === "undefined") return;
    const key = `${FOLLOW_UP_KEY}:${scope}`;
    if (value)
      window.sessionStorage.setItem(
        key,
        JSON.stringify({
          operation: value.operation,
          requestId: value.requestId,
          previewRevision: value.previewRevision,
        }),
      );
    else window.sessionStorage.removeItem(key);
  } catch {
    /* Optional storage must not change the financial outcome. */
  }
}

export const maintenanceCustomerReviewLabels: Record<
  MaintenanceCustomerAccountReviewReason,
  string
> = {
  missing_phone_identity: "لا يوجد هاتف موثّق لهذا الجهاز",
  identity_confirmation_required: "يلزم تأكيد اختيار الجهاز بلا هاتف",
  ambiguous_or_unverified_customer_identity: "هوية الزبون تحتاج مراجعة",
  invalid_or_missing_amount: "المبلغ المحفوظ غير قابل للتأكيد",
  unsupported_repair_status: "حالة الجهاز لا تسمح بتحصيل مجمّع",
  unlinked_credit_delivery: "تسليم آجل بلا رابط دين موثّق",
  missing_linked_debt: "حساب الدين المرتبط غير موجود",
  linked_debt_not_receivable_iqd: "الدين المرتبط ليس ديناً لنا بالدينار",
  linked_debt_customer_identity_mismatch: "هوية الدين لا تطابق الجهاز",
  linked_debt_source_missing: "مصدر دين الصيانة غير مكتمل",
  linked_debt_source_conflict: "مصادر الدين المرتبطة متعارضة",
  debt_account_mixed_sources: "حساب الدين مختلط بمصادر أخرى",
  debt_account_has_legacy_opening: "الحساب يحتوي رصيداً افتتاحياً قديماً",
  debt_account_total_unreconciled: "إجمالي حساب الدين غير متطابق",
  debt_account_fractional_iqd_amount: "قيمة حساب الدين غير صحيحة للدينار",
  historical_payment_allocation_unknown: "دفعات تاريخية غير موزعة على الأجهزة",
  receipt_metadata_invalid: "بيانات إيصال سابق غير صالحة",
  receipt_metadata_conflicts_with_ledger:
    "بيانات الإيصال لا تطابق السجل المالي",
  account_payment_not_collectible: "هذا الحساب غير قابل للتحصيل من هذه الشاشة",
  selection_contains_ineligible_repair: "يتضمن الاختيار جهازاً غير مؤهل",
  selection_contains_unrelated_debt_account:
    "يتضمن الاختيار حساب دين غير مرتبط",
  too_many_receipt_allocations: "عدد الأجهزة أكبر من الحد المسموح للإيصال",
  linked_debt_view_not_permitted: "لا تملك صلاحية عرض بيانات الدين المرتبط",
  invoice_amounts_not_confirmed: "بعض مبالغ البيان تحتاج مراجعة",
  group_projection_limit_exceeded: "حجم سجل الزبون يحتاج مراجعة قبل عرضه",
};

export function describeMaintenanceCustomerReview(
  reasons: readonly MaintenanceCustomerAccountReviewReason[],
): string {
  if (!reasons.length) return "تحتاج البيانات إلى مراجعة";
  return reasons
    .map(
      (reason) =>
        maintenanceCustomerReviewLabels[reason] || "تحتاج البيانات إلى مراجعة",
    )
    .join(" — ");
}

/** Browsers expose crypto.randomUUID; the fallback keeps isolated UI tests usable. */
export function createMaintenanceCustomerRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID();
  return "00000000-0000-4000-8000-000000000000".replace(/[018]/g, (digit) =>
    (Number(digit) ^ ((Math.random() * 16) >> (Number(digit) / 4))).toString(
      16,
    ),
  );
}

/** Only a typed, known application rejection proves that a new preview is safe.
 * Transport/unknown failures retain the original request for read-only follow-up, NEVER execution retry.
 */
export function isMaintenanceCustomerUnknownWriteResult(
  error: unknown,
): boolean {
  const code =
    error && typeof error === "object" && "data" in error
      ? (error as { data?: { code?: string } }).data?.code
      : undefined;
  return !(
    code &&
    [
      "BAD_REQUEST",
      "CONFLICT",
      "FORBIDDEN",
      "UNAUTHORIZED",
      "NOT_FOUND",
      "PRECONDITION_FAILED",
      "UNPROCESSABLE_CONTENT",
      "TOO_MANY_REQUESTS",
    ].includes(code)
  );
}
