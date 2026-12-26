import { TRPCError } from "@trpc/server";

export type WarrantyClaimStatus = "open" | "in_progress" | "resolved" | "closed";
export type WarrantyClaimDecision = "pending" | "approved" | "rejected" | "partial";

export function assertWarrantyClaimClosure(input: { currentStatus: string; decision: string; decisionReason?: string | null; resolution?: string | null }) {
  if (input.decision === "rejected") {
    if (!input.decisionReason || input.decisionReason.trim().length < 3) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "سبب رفض موثق من ثلاثة أحرف على الأقل مطلوب" });
    }
    if (!["open", "in_progress", "closed"].includes(input.currentStatus) || (input.resolution && input.resolution !== "pending_repair")) {
      throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تحويل مطالبة ذات حل موثق إلى رفض" });
    }
    return;
  }
  if (input.currentStatus !== "resolved" || !input.resolution || input.resolution === "pending_repair") {
    throw new TRPCError({ code: "CONFLICT", message: "لا يمكن إغلاق مطالبة الضمان قبل توثيق حلها" });
  }
}

const CLAIM_STATUS_TRANSITIONS: Record<WarrantyClaimStatus, readonly WarrantyClaimStatus[]> = {
  open: ["in_progress", "closed"],
  in_progress: ["resolved", "closed"],
  resolved: ["closed"],
  closed: [],
};

export function assertWarrantyClaimStatusTransition(fromStatus: string, toStatus: WarrantyClaimStatus) {
  if (fromStatus === toStatus) return;
  const allowed = CLAIM_STATUS_TRANSITIONS[fromStatus as WarrantyClaimStatus] || [];
  if (!allowed.includes(toStatus)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `انتقال مطالبة الضمان غير مسموح: ${fromStatus} ← ${toStatus}` });
  }
}

export function assertWarrantyClaimDecisionTransition(fromDecision: string, toDecision: WarrantyClaimDecision) {
  if (fromDecision === toDecision) return;
  if (fromDecision !== "pending") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تغيير قرار مطالبة ضمان سبق اعتماده" });
  }
  if (toDecision === "pending") return;
}

export function assertWarrantyClaimResolution(input: {
  currentDecision: string;
  nextDecision?: WarrantyClaimDecision;
  nextStatus?: WarrantyClaimStatus;
  resolution?: string;
  decisionReason?: string;
}) {
  const decision = input.nextDecision || input.currentDecision;
  if ((input.nextDecision === "rejected" || input.nextDecision === "partial") && !input.decisionReason?.trim()) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "سبب القرار مطلوب عند الرفض أو الموافقة الجزئية" });
  }
  if ((input.nextStatus === "resolved" || input.nextStatus === "closed") && decision === "pending") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "يجب اعتماد قرار مطالبة الضمان قبل إغلاقها أو حلها" });
  }
  if (input.nextStatus === "resolved" && !input.resolution) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "نتيجة معالجة الضمان مطلوبة قبل تسجيل الحل" });
  }
  if (input.nextStatus === "resolved" && input.resolution === "pending_repair") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن حل المطالبة بينما نتيجة المعالجة ما زالت بانتظار الإصلاح" });
  }
}
