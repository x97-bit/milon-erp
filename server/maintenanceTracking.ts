import { createHash, randomBytes } from "node:crypto";

export const MAINTENANCE_TRACKING_SESSION_MINUTES = 15;
export const MAINTENANCE_TRACKING_MAX_ATTEMPTS = 8;
export const MAINTENANCE_TRACKING_WINDOW_MINUTES = 15;

export function normalizeRepairLookup(value: string) {
  return value.trim().replace(/\s+/g, "").slice(0, 64);
}

export function normalizePhoneSuffix(value: string) {
  return value.replace(/\D/g, "").slice(-4);
}

export function hashTrackingValue(namespace: string, value: string) {
  return createHash("sha256").update(`${namespace}:${value}`).digest("hex");
}

export function createTrackingToken() {
  return randomBytes(32).toString("base64url");
}

export function trackingTokenHash(token: string) {
  return hashTrackingValue("maintenance-tracking-session-v1", token);
}

export function trackingSessionExpiry(now = new Date()) {
  return new Date(now.getTime() + MAINTENANCE_TRACKING_SESSION_MINUTES * 60_000);
}

export function isTrackingSessionUsable(input: { expiresAt: Date; revokedAt?: Date | null }, now = new Date()) {
  return !input.revokedAt && input.expiresAt.getTime() > now.getTime();
}

export function maskPhone(value?: string | null) {
  const digits = (value || "").replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  return `••••••${digits.slice(-4)}`;
}

export const PUBLIC_MAINTENANCE_STATUS_LABELS: Record<string, string> = {
  received: "تم استلام الجهاز",
  in_progress: "قيد الفحص أو الإصلاح",
  awaiting_approval: "بانتظار موافقتك على العرض",
  waiting_for_parts: "بانتظار توفر القطعة",
  qa_pending: "قيد فحص الجودة النهائي",
  completed: "جاهز للاستلام",
  delivered: "تم تسليم الجهاز",
  cancelled: "تم إلغاء الطلب",
};

const PUBLIC_EVENT_LABELS: Record<string, string> = {
  received: "تم استلام طلب الصيانة",
  diagnosis_recorded: "اكتمل الفحص الفني الأولي",
  estimate_sent: "أُرسل عرض السعر للمراجعة",
  estimate_approved: "تمت الموافقة على عرض السعر",
  estimate_rejected: "تم رفض عرض السعر",
  parts_waiting: "بانتظار توفر القطعة",
  part_received: "وصلت القطعة المطلوبة",
  completed: "اكتمل عمل الفني",
  qa_passed: "اجتاز الجهاز فحص الجودة",
  qa_overridden: "اعتمد الجهاز بعد مراجعة الجودة الإدارية",
  qa_failed: "أعيد الجهاز للفني بعد فحص الجودة",
  delivered: "تم تسليم الجهاز",
  cancelled: "تم إلغاء طلب الصيانة",
  simple_received: "تم استلام طلب الصيانة",
  simple_updated: "تم تحديث طلب الصيانة",
  simple_started: "بدأ الفحص أو الإصلاح",
  simple_completed: "اكتمل عمل الفني",
  simple_cancelled: "تم إلغاء طلب الصيانة",
};

export function buildPublicMaintenanceTimeline(events: Array<{ eventType: string; createdAt: Date }>) {
  return events.flatMap((event) => {
    const label = PUBLIC_EVENT_LABELS[event.eventType];
    return label ? [{ label, occurredAt: event.createdAt }] : [];
  });
}

export function buildPublicMaintenanceView(input: {
  repair: { id: string; deviceModel: string; status: string; expectedCompletionDate?: string | null };
  estimate?: { id: string; version: number; status: string; totalAmount: number; validUntil: string; expectedDurationDays: number; scopeSummary: string } | null;
  events: Array<{ eventType: string; createdAt: Date }>;
}) {
  const estimate = input.estimate && ["sent", "approved", "rejected"].includes(input.estimate.status)
    ? {
        id: input.estimate.id,
        version: input.estimate.version,
        status: input.estimate.status,
        totalAmount: input.estimate.totalAmount,
        validUntil: input.estimate.validUntil,
        expectedDurationDays: input.estimate.expectedDurationDays,
        scopeSummary: input.estimate.scopeSummary,
      }
    : null;
  return {
    repairReference: input.repair.id,
    deviceModel: input.repair.deviceModel,
    status: input.repair.status,
    statusLabel: PUBLIC_MAINTENANCE_STATUS_LABELS[input.repair.status] || "قيد المتابعة",
    expectedCompletionDate: input.repair.expectedCompletionDate || null,
    estimate,
    timeline: buildPublicMaintenanceTimeline(input.events),
  };
}
