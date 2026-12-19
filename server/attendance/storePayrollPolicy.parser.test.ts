import { describe, expect, it } from "vitest";
import {
  initialGracePeriodForEmployee,
  overtimePayEnabledForDate,
  parseStoreAttendancePayrollPolicy,
  StoreAttendancePayrollPolicyError,
} from "../../shared/attendance/storePayrollPolicy";

// Synthetic identities only: no production employee, store, or approving user IDs.
const period = () => ({
  id: "grace-test-1",
  employeeId: "employee-test-1",
  from: "2026-11-01",
  to: "2026-11-05",
  reason: "قرار سماح أولي تجريبي",
  approvedAt: 1_793_918_400_000,
  approvedByUserId: "approver-test-1",
});
const value = () => ({
  version: 1,
  storeId: "store-test-1",
  overtimePay: { enabled: false, effectiveFrom: "2026-11-06" },
  initialGracePeriods: [period()],
});
const parse = (policy: unknown) => parseStoreAttendancePayrollPolicy(JSON.stringify(policy), "store-test-1");

function invalid(policy: unknown) {
  expect(() => parse(policy)).toThrow(StoreAttendancePayrollPolicyError);
}

describe("strict store attendance payroll policy parser", () => {
  it("parses detached frozen v1 data without changing the input", () => {
    const original = value();
    const parsed = parse(original);
    expect(parsed).toEqual(original);
    expect(parsed).not.toBe(original);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.overtimePay)).toBe(true);
    expect(Object.isFrozen(parsed.initialGracePeriods)).toBe(true);
    expect(Object.isFrozen(parsed.initialGracePeriods[0])).toBe(true);
  });

  it.each([undefined, null, true, false, 1, {}, [], "", "not JSON", "{", '"string"', "null", "true", "[]"])("rejects non-JSON-policy input %j", raw => {
    expect(() => parseStoreAttendancePayrollPolicy(raw, "store-test-1")).toThrow(StoreAttendancePayrollPolicyError);
  });

  it.each([null, "true", "false", 0, 1])("rejects overtime enabled coercion %j", enabled => {
    invalid({ ...value(), overtimePay: { ...value().overtimePay, enabled } });
  });

  it("requires version 1, the exact store, and exactly all schema keys at every level", () => {
    invalid({ ...value(), version: "1" });
    invalid({ ...value(), version: 2 });
    invalid({ ...value(), storeId: "store-test-2" });
    invalid({ ...value(), extra: true });
    invalid({ ...value(), overtimePay: { ...value().overtimePay, extra: true } });
    invalid({ ...value(), initialGracePeriods: [{ ...period(), extra: true }] });
    for (const key of Object.keys(value())) {
      const partial: Record<string, unknown> = { ...value() };
      delete partial[key];
      invalid(partial);
    }
    for (const key of Object.keys(period())) {
      const partial: Record<string, unknown> = { ...period() };
      delete partial[key];
      invalid({ ...value(), initialGracePeriods: [partial] });
    }
    invalid({ ...value(), overtimePay: { enabled: false } });
    invalid({ ...value(), overtimePay: null });
    invalid({ ...value(), initialGracePeriods: null });
    invalid({ ...value(), initialGracePeriods: [null] });
  });

  it.each(["2026-02-29", "2026-04-31", "2026-11-00", "2026-13-01", "0000-01-01", "2026-1-01", "2026-11-06T00:00:00Z", "2026-11-06 ", "invalid"])("rejects invalid Gregorian date %s in all date fields", date => {
    invalid({ ...value(), overtimePay: { enabled: false, effectiveFrom: date } });
    invalid({ ...value(), initialGracePeriods: [{ ...period(), from: date }] });
    invalid({ ...value(), initialGracePeriods: [{ ...period(), to: date }] });
  });

  it.each(["2024-02-29", "2000-02-29", "0001-01-01", "0099-12-31", "9999-12-31"])("accepts real Gregorian date %s", date => {
    expect(parse({ ...value(), overtimePay: { enabled: false, effectiveFrom: date }, initialGracePeriods: [{ ...period(), from: date, to: date }] }).overtimePay.effectiveFrom).toBe(date);
  });

  it("accepts inclusive 31-day and one-day ranges but rejects 32-day and reversed ranges", () => {
    expect(parse({ ...value(), initialGracePeriods: [{ ...period(), from: "2026-10-20", to: "2026-11-19" }] }).initialGracePeriods).toHaveLength(1);
    expect(parse({ ...value(), initialGracePeriods: [{ ...period(), from: "2026-11-05", to: "2026-11-05" }] }).initialGracePeriods).toHaveLength(1);
    invalid({ ...value(), initialGracePeriods: [{ ...period(), from: "2026-10-20", to: "2026-11-20" }] });
    invalid({ ...value(), initialGracePeriods: [{ ...period(), from: "2026-11-06", to: "2026-11-05" }] });
  });

  it("allows at most 10 periods and rejects duplicate IDs even for different employees", () => {
    const periods = Array.from({ length: 10 }, (_, index) => ({ ...period(), id: `grace-${index}`, employeeId: `employee-${index}` }));
    expect(parse({ ...value(), initialGracePeriods: [] }).initialGracePeriods).toEqual([]);
    expect(parse({ ...value(), initialGracePeriods: periods }).initialGracePeriods).toHaveLength(10);
    invalid({ ...value(), initialGracePeriods: [...periods, { ...period(), id: "grace-extra", employeeId: "employee-extra" }] });
    invalid({ ...value(), initialGracePeriods: [period(), { ...period(), employeeId: "employee-test-2" }] });
  });

  it("rejects inclusive employee overlap, containment, and same range regardless of ordering", () => {
    for (const [from, to] of [["2026-11-05", "2026-11-09"], ["2026-11-01", "2026-11-05"], ["2026-11-02", "2026-11-03"], ["2026-10-31", "2026-11-06"]]) {
      const second = { ...period(), id: "grace-test-2", from, to };
      invalid({ ...value(), initialGracePeriods: [period(), second] });
      invalid({ ...value(), initialGracePeriods: [second, period()] });
    }
    expect(parse({ ...value(), initialGracePeriods: [period(), { ...period(), id: "grace-test-2", from: "2026-11-06", to: "2026-11-10" }] }).initialGracePeriods).toHaveLength(2);
    expect(parse({ ...value(), initialGracePeriods: [period(), { ...period(), id: "grace-test-2", employeeId: "employee-test-2" }] }).initialGracePeriods).toHaveLength(2);
  });

  it.each([["id", 64], ["employeeId", 64], ["approvedByUserId", 255], ["reason", 1000]] as const)("enforces bounded nonblank trimmed %s", (field, max) => {
    for (const raw of ["", " ", " leading", "trailing ", "x".repeat(max + 1), null, true]) {
      invalid({ ...value(), initialGracePeriods: [{ ...period(), [field]: raw }] });
    }
    expect(parse({ ...value(), initialGracePeriods: [{ ...period(), [field]: "x".repeat(max) }] }).initialGracePeriods[0][field]).toHaveLength(max);
    expect(parse({ ...value(), initialGracePeriods: [{ ...period(), [field]: "x" }] }).initialGracePeriods[0][field]).toBe("x");
  });

  it("rejects invalid requested or persisted store IDs", () => {
    for (const storeId of ["", " ", " store-test-1", "store-test-1 ", "x".repeat(65)]) {
      expect(() => parseStoreAttendancePayrollPolicy(JSON.stringify(value()), storeId)).toThrow(StoreAttendancePayrollPolicyError);
      invalid({ ...value(), storeId });
    }
  });

  it.each([null, true, "1793918400000", 0, -1, 0.5, Number.MAX_SAFE_INTEGER, Infinity, NaN, 8_640_000_000_000_001])("rejects unsafe/nonpositive/noninteger timestamp %j", approvedAt => {
    invalid({ ...value(), initialGracePeriods: [{ ...period(), approvedAt }] });
  });
});

describe("store payroll policy pure day predicates", () => {
  it("preserves ordinary defaults when there is no policy", () => {
    expect(overtimePayEnabledForDate(null, "2026-11-06")).toBe(true);
    expect(initialGracePeriodForEmployee(null, "employee-test-1", "2026-11-03")).toBeNull();
  });

  it("keeps overtime pay before Nov 6, disables pay from Nov 6 without altering time, and permits explicitly enabled policies", () => {
    const policy = parse(value());
    expect(overtimePayEnabledForDate(policy, "2026-10-31")).toBe(true);
    expect(overtimePayEnabledForDate(policy, "2026-11-05")).toBe(true);
    expect(overtimePayEnabledForDate(policy, "2026-11-06")).toBe(false);
    expect(overtimePayEnabledForDate(policy, "2026-12-01")).toBe(false);
    expect(overtimePayEnabledForDate(parse({ ...value(), overtimePay: { enabled: true, effectiveFrom: "2026-11-06" } }), "2026-11-06")).toBe(true);
  });

  it("matches Nov 1–5 inclusively, including a day with no punch, without disclosing employee/actor or fabricating physical data", () => {
    const policy = parse(value());
    for (const date of ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"]) {
      expect(initialGracePeriodForEmployee(policy, "employee-test-1", date)).toEqual({ id: period().id, reason: period().reason, approvedAt: period().approvedAt });
    }
    expect(initialGracePeriodForEmployee(policy, "employee-test-1", "2026-10-31")).toBeNull();
    expect(initialGracePeriodForEmployee(policy, "employee-test-1", "2026-11-06")).toBeNull();
    expect(initialGracePeriodForEmployee(policy, "employee-test-2", "2026-11-03")).toBeNull();
    const metadata = initialGracePeriodForEmployee(policy, "employee-test-1", "2026-11-03")!;
    expect(Object.keys(metadata).sort()).toEqual(["approvedAt", "id", "reason"]);
    expect(metadata).not.toBe(initialGracePeriodForEmployee(policy, "employee-test-1", "2026-11-03"));
    expect(initialGracePeriodForEmployee(policy, "employee-test-1", "2026-11-03")?.reason).toBe(period().reason);
  });

  it("does not allow invalid request dates to select a policy implicitly", () => {
    expect(() => overtimePayEnabledForDate(null, "2026-02-29")).toThrow(StoreAttendancePayrollPolicyError);
    expect(() => initialGracePeriodForEmployee(null, "employee-test-1", "bad")).toThrow(StoreAttendancePayrollPolicyError);
  });
});
