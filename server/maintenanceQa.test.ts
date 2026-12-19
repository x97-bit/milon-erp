import { describe, expect, it } from "vitest";
import { assertQaOverrideAllowed, assertQaSeparation, calculateMaintenanceQaResult, type MaintenanceQaChecklist } from "./maintenanceQa";

const passing: MaintenanceQaChecklist = {
  repairedIssue: "pass", powerAndBoot: "pass", displayAndTouch: "pass", chargingAndBattery: "pass",
  audio: "not_applicable", cameras: "pass", connectivity: "pass", biometrics: "not_applicable", privacyAndCustomerData: "pass",
};

describe("maintenance QA rules", () => {
  it("derives the result from the checklist instead of trusting the caller", () => {
    expect(calculateMaintenanceQaResult(passing)).toBe("passed");
    expect(calculateMaintenanceQaResult({ ...passing, repairedIssue: "fail" })).toBe("failed");
  });

  it("requires a different linked employee for normal QA", () => {
    expect(() => assertQaSeparation({ assignedTechnicianEmployeeId: "tech-a", inspectorEmployeeId: "qa-b", actorRole: "user" })).not.toThrow();
    expect(() => assertQaSeparation({ assignedTechnicianEmployeeId: "tech-a", inspectorEmployeeId: "tech-a", actorRole: "user" })).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
    expect(() => assertQaSeparation({ assignedTechnicianEmployeeId: "tech-a", inspectorEmployeeId: null, actorRole: "user" })).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
  });

  it("permits an owner separation or failed-check override only with a documented reason", () => {
    expect(() => assertQaSeparation({ assignedTechnicianEmployeeId: "tech-a", inspectorEmployeeId: "tech-a", actorRole: "store_admin", overrideReason: "لا يوجد فاحص آخر في الوردية" })).not.toThrow();
    expect(() => assertQaOverrideAllowed({ result: "failed", actorRole: "store_admin", overrideReason: "اختبار غير مؤثر موثق" })).not.toThrow();
    expect(() => assertQaOverrideAllowed({ result: "failed", actorRole: "user", overrideReason: "محاولة تجاوز غير مخولة" })).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
  });
});
