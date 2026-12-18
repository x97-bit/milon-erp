import { createHash } from "node:crypto";

export type AppointmentWindow = {
  scheduledStartAt: Date | string;
  durationMinutes: number;
  assignedTechnicianEmployeeId?: string | null;
  status?: string;
};

const ACTIVE_APPOINTMENT_STATUSES = new Set(["scheduled", "confirmed", "checked_in"]);

function asDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("وقت الموعد غير صالح");
  return date;
}

export function assertAppointmentWindow(start: Date | string, durationMinutes: number, now = new Date()): void {
  const startsAt = asDate(start);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 240 || durationMinutes % 15 !== 0) {
    throw new Error("مدة الموعد يجب أن تكون بين 15 و240 دقيقة وبفاصل 15 دقيقة");
  }
  if (startsAt.getTime() < now.getTime() - 5 * 60_000) throw new Error("لا يمكن حجز موعد في الماضي");
  if (startsAt.getTime() > now.getTime() + 180 * 24 * 60 * 60_000) throw new Error("لا يمكن حجز موعد أبعد من 180 يوماً");
}

export function hasAppointmentOverlap(input: {
  scheduledStartAt: Date | string;
  durationMinutes: number;
  assignedTechnicianEmployeeId?: string | null;
  existing: AppointmentWindow[];
  unassignedCapacity?: number;
}): boolean {
  const startMs = asDate(input.scheduledStartAt).getTime();
  const endMs = startMs + input.durationMinutes * 60_000;
  const candidates = input.existing.filter((row) => ACTIVE_APPOINTMENT_STATUSES.has(row.status || "scheduled")).filter((row) => {
    if (input.assignedTechnicianEmployeeId) return row.assignedTechnicianEmployeeId === input.assignedTechnicianEmployeeId;
    return !row.assignedTechnicianEmployeeId;
  }).filter((row) => {
    const rowStart = asDate(row.scheduledStartAt).getTime();
    const rowEnd = rowStart + row.durationMinutes * 60_000;
    return startMs < rowEnd && endMs > rowStart;
  });
  return input.assignedTechnicianEmployeeId ? candidates.length > 0 : candidates.length >= (input.unassignedCapacity ?? 3);
}

function assertDateOnly(value: string, label: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))) throw new Error(`${label} غير صالح`);
}

export function assertServiceAgreement(input: {
  effectiveFrom: string;
  effectiveUntil?: string | null;
  responseHours: number;
  diagnosisHours: number;
  repairHours: number;
  pickupHours: number;
  laborDiscountBps: number;
  partsDiscountBps: number;
  billingTermsDays: number;
}): void {
  assertDateOnly(input.effectiveFrom, "تاريخ بداية الاتفاقية");
  if (input.effectiveUntil) {
    assertDateOnly(input.effectiveUntil, "تاريخ نهاية الاتفاقية");
    if (input.effectiveUntil < input.effectiveFrom) throw new Error("نهاية الاتفاقية تسبق بدايتها");
  }
  for (const value of [input.responseHours, input.diagnosisHours, input.repairHours, input.pickupHours]) {
    if (!Number.isInteger(value) || value < 1 || value > 2160) throw new Error("حدود SLA يجب أن تكون بين ساعة و90 يوماً");
  }
  for (const value of [input.laborDiscountBps, input.partsDiscountBps]) {
    if (!Number.isInteger(value) || value < 0 || value > 10_000) throw new Error("نسبة الخصم غير صالحة");
  }
  if (!Number.isInteger(input.billingTermsDays) || input.billingTermsDays < 0 || input.billingTermsDays > 365) throw new Error("أجل السداد غير صالح");
}

export function sanitizeChecklist(values: string[], label: string): string[] {
  const unique = Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
  if (unique.length === 0 || unique.length > 30) throw new Error(`${label} يجب أن يحتوي من بند واحد إلى 30 بنداً`);
  if (unique.some((value) => value.length > 200)) throw new Error(`${label} يحتوي بنداً أطول من المسموح`);
  return unique;
}

export function buildAgreementSnapshot(agreement: Record<string, unknown>): string {
  return JSON.stringify({
    id: agreement.id,
    version: agreement.version,
    title: agreement.title,
    responseHours: agreement.responseHours,
    diagnosisHours: agreement.diagnosisHours,
    repairHours: agreement.repairHours,
    pickupHours: agreement.pickupHours,
    defaultPriority: agreement.defaultPriority,
    laborDiscountBps: agreement.laborDiscountBps,
    partsDiscountBps: agreement.partsDiscountBps,
    billingTermsDays: agreement.billingTermsDays,
    effectiveFrom: agreement.effectiveFrom,
    effectiveUntil: agreement.effectiveUntil,
  });
}

export function buildWorkflowSnapshot(template: Record<string, unknown>): string {
  return JSON.stringify({
    id: template.id,
    seriesId: template.seriesId,
    version: template.version,
    name: template.name,
    deviceCategory: template.deviceCategory,
    faultCategory: template.faultCategory,
    intakeChecklist: template.intakeChecklist,
    diagnosisChecklist: template.diagnosisChecklist,
    repairChecklist: template.repairChecklist,
    qaChecklist: template.qaChecklist,
    expectedLaborMinutes: template.expectedLaborMinutes,
  });
}

export type TransferReadinessInput = {
  status: string;
  privacyAcknowledged: boolean;
  intakeScreenCondition?: string | null;
  intakeBodyCondition?: string | null;
  diagnosisId?: string | null;
  approvedEstimateId?: string | null;
  linkedWarrantyClaimId?: string | null;
  openSpecialOrderCount: number;
  photoCount: number;
  reservedPartCount: number;
  netDepositAmount: number;
};

export function buildTransferReadiness(input: TransferReadinessInput) {
  const blockers: string[] = [];
  if (["delivered", "cancelled"].includes(input.status)) blockers.push("الطلب مغلق ولا يمكن نقله");
  if (!input.privacyAcknowledged) blockers.push("إقرار الخصوصية غير موثق");
  if (!input.intakeScreenCondition || !input.intakeBodyCondition) blockers.push("حالة الاستلام غير مكتملة");
  if (!input.diagnosisId) blockers.push("التشخيص غير مكتمل");
  if (!input.approvedEstimateId && !input.linkedWarrantyClaimId) blockers.push("لا يوجد عرض معتمد أو مطالبة ضمان مرتبطة");
  if (input.openSpecialOrderCount > 0) blockers.push("توجد قطع خاصة لم تُستلم بعد");
  const snapshot = {
    ready: blockers.length === 0,
    blockers,
    evidence: {
      photoCount: input.photoCount,
      reservedPartCount: input.reservedPartCount,
      openSpecialOrderCount: input.openSpecialOrderCount,
      netDepositAmount: Math.max(0, input.netDepositAmount),
    },
  };
  return { ...snapshot, manifestHash: createHash("sha256").update(JSON.stringify(snapshot)).digest("hex") };
}

const TRANSFER_TRANSITIONS: Record<string, string[]> = {
  ready: ["dispatched", "cancelled"],
  dispatched: ["acknowledged", "cancelled"],
  acknowledged: [],
  cancelled: [],
};

export function assertTransferTransition(from: string, to: string): void {
  if (!(TRANSFER_TRANSITIONS[from] || []).includes(to)) throw new Error(`انتقال حزمة النقل غير مسموح: ${from} → ${to}`);
}
