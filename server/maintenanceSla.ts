import { createHash } from "node:crypto";

export type MaintenanceSlaPolicy = {
  responseHours?: number;
  diagnosisHours: number;
  approvalHours: number;
  partsHours: number;
  repairHours: number;
  qaHours: number;
  pickupHours: number;
  expectedDateGraceHours: number;
};

export type MaintenanceSlaCandidate = {
  repairId: string;
  status: string;
  stageStartedAt: Date;
  expectedCompletionDate?: string | null;
};

export type MaintenanceSlaBreach = {
  ruleKey: string;
  stageStatus: string;
  thresholdHours: number;
  elapsedHours: number;
  sourceStartedAt: Date;
  alertKey: string;
};

const STAGE_RULES: Record<string, { ruleKey: string; threshold: keyof MaintenanceSlaPolicy }> = {
  received: { ruleKey: "diagnosis_overdue", threshold: "diagnosisHours" },
  awaiting_approval: { ruleKey: "approval_overdue", threshold: "approvalHours" },
  waiting_for_parts: { ruleKey: "parts_overdue", threshold: "partsHours" },
  in_progress: { ruleKey: "repair_overdue", threshold: "repairHours" },
  qa_pending: { ruleKey: "qa_overdue", threshold: "qaHours" },
  completed: { ruleKey: "pickup_overdue", threshold: "pickupHours" },
};

export function applyServiceAgreementSla(policy: MaintenanceSlaPolicy, snapshot?: string | null): MaintenanceSlaPolicy {
  if (!snapshot) return policy;
  try {
    const value = JSON.parse(snapshot) as Record<string, unknown>;
    const read = (key: string, fallback: number) => typeof value[key] === "number" && Number.isFinite(value[key]) && Number(value[key]) >= 1 ? Math.floor(Number(value[key])) : fallback;
    return {
      ...policy,
      responseHours: read("responseHours", policy.responseHours || policy.diagnosisHours),
      diagnosisHours: read("diagnosisHours", policy.diagnosisHours),
      repairHours: read("repairHours", policy.repairHours),
      pickupHours: read("pickupHours", policy.pickupHours),
    };
  } catch {
    return policy;
  }
}

function safeHours(value: number) {
  return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;
}

function elapsedHours(start: Date, now: Date) {
  return Math.max(0, Math.floor((now.getTime() - start.getTime()) / 3_600_000));
}

function alertKey(repairId: string, ruleKey: string, sourceStartedAt: Date) {
  return createHash("sha256").update(`${repairId}:${ruleKey}:${sourceStartedAt.toISOString()}`).digest("hex");
}

// Business dates are interpreted as the end of the Iraq-local day (UTC+3).
export function iraqBusinessDateEndUtc(date: string) {
  return new Date(`${date}T20:59:59.999Z`);
}

export function evaluateMaintenanceSla(candidate: MaintenanceSlaCandidate, policy: MaintenanceSlaPolicy, now = new Date()): MaintenanceSlaBreach[] {
  const breaches: MaintenanceSlaBreach[] = [];
  if (candidate.status === "received" && policy.responseHours) {
    const thresholdHours = safeHours(policy.responseHours);
    const elapsed = elapsedHours(candidate.stageStartedAt, now);
    if (elapsed > thresholdHours) {
      breaches.push({ ruleKey: "response_overdue", stageStatus: candidate.status, thresholdHours, elapsedHours: elapsed, sourceStartedAt: candidate.stageStartedAt, alertKey: alertKey(candidate.repairId, "response_overdue", candidate.stageStartedAt) });
    }
  }
  const stageRule = STAGE_RULES[candidate.status];
  if (stageRule) {
    const thresholdHours = safeHours(policy[stageRule.threshold] ?? 1);
    const elapsed = elapsedHours(candidate.stageStartedAt, now);
    if (elapsed > thresholdHours) {
      breaches.push({
        ruleKey: stageRule.ruleKey,
        stageStatus: candidate.status,
        thresholdHours,
        elapsedHours: elapsed,
        sourceStartedAt: candidate.stageStartedAt,
        alertKey: alertKey(candidate.repairId, stageRule.ruleKey, candidate.stageStartedAt),
      });
    }
  }

  if (candidate.expectedCompletionDate && !["completed", "delivered", "cancelled"].includes(candidate.status)) {
    const expectedEnd = iraqBusinessDateEndUtc(candidate.expectedCompletionDate);
    const thresholdHours = safeHours(policy.expectedDateGraceHours);
    const elapsed = elapsedHours(expectedEnd, now);
    if (elapsed > thresholdHours) {
      breaches.push({
        ruleKey: "expected_completion_overdue",
        stageStatus: candidate.status,
        thresholdHours,
        elapsedHours: elapsed,
        sourceStartedAt: expectedEnd,
        alertKey: alertKey(candidate.repairId, "expected_completion_overdue", expectedEnd),
      });
    }
  }
  return breaches;
}

export const MAINTENANCE_SLA_RULE_LABELS: Record<string, string> = {
  response_overdue: "تأخر الاستجابة التعاقدية",
  diagnosis_overdue: "تأخر التشخيص",
  approval_overdue: "تأخر موافقة الزبون",
  parts_overdue: "تأخر القطعة",
  repair_overdue: "تأخر الإصلاح",
  qa_overdue: "تأخر فحص الجودة",
  pickup_overdue: "جهاز جاهز لم يُستلم",
  expected_completion_overdue: "تجاوز الموعد المتوقع",
};
