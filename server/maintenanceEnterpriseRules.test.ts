import { describe, expect, it } from "vitest";
import { assertAppointmentWindow, assertServiceAgreement, assertTransferTransition, buildTransferReadiness, hasAppointmentOverlap, sanitizeChecklist } from "./maintenanceEnterpriseRules";

describe("maintenance enterprise rules", () => {
  it("validates appointment duration and UTC horizon", () => {
    const now = new Date("2026-09-07T10:00:00.000Z");
    expect(() => assertAppointmentWindow("2026-09-07T11:00:00.000Z", 30, now)).not.toThrow();
    expect(() => assertAppointmentWindow("2026-09-07T09:00:00.000Z", 30, now)).toThrow("الماضي");
    expect(() => assertAppointmentWindow("2026-09-07T11:00:00.000Z", 17, now)).toThrow("فاصل 15 دقيقة");
  });

  it("prevents technician overlap but allows boundary-touching appointments", () => {
    const existing = [{ scheduledStartAt: "2026-09-08T10:00:00.000Z", durationMinutes: 60, assignedTechnicianEmployeeId: "tech-1", status: "confirmed" }];
    expect(hasAppointmentOverlap({ scheduledStartAt: "2026-09-08T10:30:00.000Z", durationMinutes: 30, assignedTechnicianEmployeeId: "tech-1", existing })).toBe(true);
    expect(hasAppointmentOverlap({ scheduledStartAt: "2026-09-08T11:00:00.000Z", durationMinutes: 30, assignedTechnicianEmployeeId: "tech-1", existing })).toBe(false);
    expect(hasAppointmentOverlap({ scheduledStartAt: "2026-09-08T10:30:00.000Z", durationMinutes: 30, assignedTechnicianEmployeeId: "tech-2", existing })).toBe(false);
  });

  it("enforces unassigned appointment capacity", () => {
    const existing = [1, 2, 3].map(() => ({ scheduledStartAt: "2026-09-08T10:00:00.000Z", durationMinutes: 60, status: "scheduled" }));
    expect(hasAppointmentOverlap({ scheduledStartAt: "2026-09-08T10:15:00.000Z", durationMinutes: 30, existing })).toBe(true);
  });

  it("validates SLA dates, thresholds, discounts and terms", () => {
    const valid = { effectiveFrom: "2026-09-01", effectiveUntil: "2026-12-31", responseHours: 4, diagnosisHours: 12, repairHours: 48, pickupHours: 72, laborDiscountBps: 500, partsDiscountBps: 250, billingTermsDays: 30 };
    expect(() => assertServiceAgreement(valid)).not.toThrow();
    expect(() => assertServiceAgreement({ ...valid, effectiveUntil: "2026-08-31" })).toThrow("تسبق");
    expect(() => assertServiceAgreement({ ...valid, laborDiscountBps: 10_001 })).toThrow("الخصم");
  });

  it("normalizes checklist items and rejects empty or excessive entries", () => {
    expect(sanitizeChecklist([" تشغيل ", "تشغيل", "شبكة"], "QA")).toEqual(["تشغيل", "شبكة"]);
    expect(() => sanitizeChecklist([], "QA")).toThrow("بند واحد");
  });

  it("builds deterministic transfer readiness with explicit blockers", () => {
    const blocked = buildTransferReadiness({ status: "in_progress", privacyAcknowledged: true, intakeScreenCondition: "good", intakeBodyCondition: "good", diagnosisId: "d1", approvedEstimateId: "e1", openSpecialOrderCount: 1, photoCount: 2, reservedPartCount: 1, netDepositAmount: 5000 });
    expect(blocked.ready).toBe(false);
    expect(blocked.blockers).toEqual(["توجد قطع خاصة لم تُستلم بعد"]);
    expect(blocked.manifestHash).toHaveLength(64);
    const ready = buildTransferReadiness({ status: "in_progress", privacyAcknowledged: true, intakeScreenCondition: "good", intakeBodyCondition: "good", diagnosisId: "d1", approvedEstimateId: null, linkedWarrantyClaimId: "w1", openSpecialOrderCount: 0, photoCount: 0, reservedPartCount: 0, netDepositAmount: -1 });
    expect(ready).toMatchObject({ ready: true, blockers: [], evidence: { netDepositAmount: 0 } });
  });

  it("allows only forward custody transitions", () => {
    expect(() => assertTransferTransition("ready", "dispatched")).not.toThrow();
    expect(() => assertTransferTransition("dispatched", "acknowledged")).not.toThrow();
    expect(() => assertTransferTransition("acknowledged", "ready")).toThrow("غير مسموح");
  });
});
