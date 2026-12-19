import { describe, expect, it } from "vitest";
import {
  payrollMissingCheckoutSourceRange,
  unresolvedPayrollMissingCheckoutDates,
} from "./payrollMissingCheckoutGuard";

const payroll = (overrides: Partial<{
  month: number;
  year: number;
  calculationSnapshot: unknown;
}> = {}) => ({
  month: 10,
  year: 2026,
  calculationSnapshot: null,
  ...overrides,
});

const punch = (overrides: Partial<{
  id: string;
  workDate: string;
  kind: string;
  serverTime: number;
}> = {}) => ({
  id: "punch-in",
  workDate: "2026-10-11",
  kind: "in",
  serverTime: Date.parse("2026-10-11T06:00:00.000Z"),
  ...overrides,
});

const correction = (overrides: Partial<{
  id: string;
  workDate: string;
  acceptedLastInPunchId: string;
  approvedCheckoutAt: number;
  reason: string;
  approvedByUserId: string;
  approvedAt: number;
}> = {}) => ({
  id: "checkout-correction",
  workDate: "2026-10-11",
  acceptedLastInPunchId: "punch-in",
  approvedCheckoutAt: Date.parse("2026-10-11T14:00:00.000Z"),
  reason: "manager recorded actual checkout",
  approvedByUserId: "owner-a",
  approvedAt: Date.parse("2026-10-12T06:00:00.000Z"),
  ...overrides,
});

describe("payroll missing-checkout finalization guard", () => {
  it("always inspects the whole nonfuture payroll month and never narrows it to a stored evidence cutoff", () => {
    // HRP-11: this used to assert the stored cutoff (2026-10-18) as the inspection limit,
    // which hid a later open check-in. The stored value is now only metadata.
    expect(payrollMissingCheckoutSourceRange({
      payroll: payroll({ calculationSnapshot: {
        attendanceDeductionEvidence: { coverage: { throughDate: "2026-10-18" } },
      } }),
      today: "2026-10-26",
    })).toEqual({ from: "2026-10-01", through: "2026-10-26" });
    expect(payrollMissingCheckoutSourceRange({
      payroll: payroll({ calculationSnapshot: {
        attendanceDeductionEvidence: { coverage: { throughDate: "2099-10-31" } },
      } }),
      today: "2026-10-26",
    })).toEqual({ from: "2026-10-01", through: "2026-10-26" });
    expect(payrollMissingCheckoutSourceRange({
      payroll: payroll({ calculationSnapshot: {
        attendanceDeductionEvidence: { coverage: { throughDate: "2026-10-05" } },
      } }),
      today: "2026-11-03",
    })).toEqual({ from: "2026-10-01", through: "2026-10-31" });
    // Old confirmed/owner-corrected payroll does not need new evidence metadata.
    expect(payrollMissingCheckoutSourceRange({
      payroll: payroll(),
      today: "2026-11-03",
    })).toEqual({ from: "2026-10-01", through: "2026-10-31" });
    // A future month has no range.
    expect(payrollMissingCheckoutSourceRange({ payroll: payroll(), today: "2026-09-30" })).toBeNull();
  });
  it("blocks an actual final accepted IN, even if a historical OUT makes a naive first-IN/last-OUT view look closed", () => {
    const unresolved = unresolvedPayrollMissingCheckoutDates({
      punches: [
        punch({ id: "in-0900", serverTime: 1 }),
        punch({ id: "out-1200", kind: "out", serverTime: 2 }),
        punch({ id: "in-1300", serverTime: 3 }),
      ],
      corrections: [],
    });

    expect(unresolved).toEqual(["2026-10-11"]);
  });

  it("accepts a real final accepted OUT without requiring any v2 or finalization metadata", () => {
    expect(unresolvedPayrollMissingCheckoutDates({
      punches: [punch({ id: "in-0900", serverTime: 1 }), punch({ id: "out-1700", kind: "out", serverTime: 2 })],
      corrections: [],
    })).toEqual([]);
  });

  it("accepts only a valid correction anchored to the actual final accepted IN", () => {
    expect(unresolvedPayrollMissingCheckoutDates({
      punches: [punch({ id: "in-0900", serverTime: 1 })],
      corrections: [correction({ acceptedLastInPunchId: "in-0900", approvedCheckoutAt: 2 })],
    })).toEqual([]);

    expect(unresolvedPayrollMissingCheckoutDates({
      punches: [punch({ id: "in-0900", serverTime: 1 })],
      corrections: [correction({ acceptedLastInPunchId: "other-in", approvedCheckoutAt: 2 })],
    })).toEqual(["2026-10-11"]);

    expect(unresolvedPayrollMissingCheckoutDates({
      punches: [punch({ id: "in-0900", serverTime: 1 }), punch({ id: "out-1700", kind: "out", serverTime: 3 })],
      corrections: [correction({ acceptedLastInPunchId: "in-0900", approvedCheckoutAt: 2 })],
    })).toEqual([]);
  });

  it("does not invent closure from a correction marker with an invalid checkout time", () => {
    expect(unresolvedPayrollMissingCheckoutDates({
      punches: [punch({ id: "in-0900", serverTime: 10 })],
      corrections: [correction({ approvedCheckoutAt: 10 })],
    })).toEqual(["2026-10-11"]);
  });
});
