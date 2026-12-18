import { TRPCError } from "@trpc/server";

export type QaCheckResult = "pass" | "fail" | "not_applicable";
export type MaintenanceQaChecklist = {
  repairedIssue: QaCheckResult;
  powerAndBoot: QaCheckResult;
  displayAndTouch: QaCheckResult;
  chargingAndBattery: QaCheckResult;
  audio: QaCheckResult;
  cameras: QaCheckResult;
  connectivity: QaCheckResult;
  biometrics: QaCheckResult;
  privacyAndCustomerData: QaCheckResult;
};

export function calculateMaintenanceQaResult(checklist: MaintenanceQaChecklist): "passed" | "failed" {
  return Object.values(checklist).some((result) => result === "fail") ? "failed" : "passed";
}

export function assertQaSeparation(input: {
  assignedTechnicianEmployeeId?: string | null;
  inspectorEmployeeId?: string | null;
  actorRole: string;
  overrideReason?: string | null;
}) {
  const isOwner = ["admin", "store_admin", "root"].includes(input.actorRole);
  const sameEmployee = Boolean(input.assignedTechnicianEmployeeId && input.assignedTechnicianEmployeeId === input.inspectorEmployeeId);
  const missingInspectorEmployee = !input.inspectorEmployeeId;
  if ((sameEmployee || missingInspectorEmployee) && (!isOwner || !input.overrideReason?.trim() || input.overrideReason.trim().length < 8)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "يجب أن ينفذ QA موظف آخر، أو يسجل مالك المتجر سبب تجاوز واضحاً" });
  }
}

export function assertQaOverrideAllowed(input: { result: "passed" | "failed"; actorRole: string; overrideReason?: string | null }) {
  if (input.result !== "failed") return;
  const isOwner = ["admin", "store_admin", "root"].includes(input.actorRole);
  if (input.overrideReason && (!isOwner || input.overrideReason.trim().length < 8)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "تجاوز فشل QA مخصص لمالك المتجر ويتطلب سبباً واضحاً" });
  }
}
