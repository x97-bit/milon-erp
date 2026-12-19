import { describe, expect, it } from "vitest";
import { applyServiceAgreementSla, evaluateMaintenanceSla, iraqBusinessDateEndUtc } from "./maintenanceSla";

const policy = { diagnosisHours: 24, approvalHours: 48, partsHours: 72, repairHours: 72, qaHours: 24, pickupHours: 72, expectedDateGraceHours: 24 };

describe("maintenance SLA rules", () => {
  it("uses the immutable B2B agreement snapshot over store defaults", () => {
    const effective = applyServiceAgreementSla(policy, JSON.stringify({ responseHours: 2, diagnosisHours: 8, repairHours: 24, pickupHours: 48 }));
    expect(effective).toMatchObject({ responseHours: 2, diagnosisHours: 8, repairHours: 24, pickupHours: 48, approvalHours: policy.approvalHours });
    const breaches = evaluateMaintenanceSla({ repairId: "b2b-1", status: "received", stageStartedAt: new Date("2026-09-07T00:00:00.000Z") }, effective, new Date("2026-09-07T03:30:00.000Z"));
    expect(breaches.map((row) => row.ruleKey)).toContain("response_overdue");
    expect(breaches.map((row) => row.ruleKey)).not.toContain("diagnosis_overdue");
  });

  it("ignores an invalid agreement snapshot and keeps store policy", () => {
    expect(applyServiceAgreementSla(policy, "not-json")).toBe(policy);
  });

  it("does not alert exactly on the threshold and alerts after it", () => {
    const start = new Date("2026-09-01T00:00:00.000Z");
    expect(evaluateMaintenanceSla({ repairId: "r1", status: "received", stageStartedAt: start }, policy, new Date("2026-09-02T00:00:00.000Z"))).toHaveLength(0);
    expect(evaluateMaintenanceSla({ repairId: "r1", status: "received", stageStartedAt: start }, policy, new Date("2026-09-02T01:00:00.000Z"))[0]?.ruleKey).toBe("diagnosis_overdue");
  });

  it.each([
    ["awaiting_approval", "approval_overdue"],
    ["waiting_for_parts", "parts_overdue"],
    ["in_progress", "repair_overdue"],
    ["qa_pending", "qa_overdue"],
    ["completed", "pickup_overdue"],
  ])("maps %s to %s", (status, ruleKey) => {
    const result = evaluateMaintenanceSla({ repairId: "r2", status, stageStartedAt: new Date("2026-09-01T00:00:00.000Z") }, policy, new Date("2026-09-10T00:00:00.000Z"));
    expect(result.some((item) => item.ruleKey === ruleKey)).toBe(true);
  });

  it("uses the end of the Iraq-local expected date plus grace", () => {
    expect(iraqBusinessDateEndUtc("2026-09-07").toISOString()).toBe("2026-09-07T20:59:59.999Z");
    const result = evaluateMaintenanceSla({ repairId: "r3", status: "in_progress", stageStartedAt: new Date("2026-09-08T20:00:00.000Z"), expectedCompletionDate: "2026-09-07" }, policy, new Date("2026-09-08T22:00:00.000Z"));
    expect(result.some((item) => item.ruleKey === "expected_completion_overdue")).toBe(true);
  });

  it("produces a stable alert key for idempotent retries", () => {
    const candidate = { repairId: "r4", status: "qa_pending", stageStartedAt: new Date("2026-09-01T00:00:00.000Z") };
    const first = evaluateMaintenanceSla(candidate, policy, new Date("2026-09-03T00:00:00.000Z"))[0];
    const second = evaluateMaintenanceSla(candidate, policy, new Date("2026-09-04T00:00:00.000Z"))[0];
    expect(first?.alertKey).toBe(second?.alertKey);
  });

  it("never creates expected-date alerts for closed repairs", () => {
    const result = evaluateMaintenanceSla({ repairId: "r5", status: "delivered", stageStartedAt: new Date("2026-09-01T00:00:00.000Z"), expectedCompletionDate: "2026-09-01" }, policy, new Date("2026-09-10T00:00:00.000Z"));
    expect(result).toHaveLength(0);
  });
});
