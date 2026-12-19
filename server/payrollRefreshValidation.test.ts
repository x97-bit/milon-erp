import { describe, expect, it } from "vitest";
import {
  hasPayrollFinancialIntRange,
  isUnchangedAutomaticPayrollDraft,
  readAutomaticPayrollBaseline,
  type PayrollAutomaticBaseline,
} from "./payrollRefresh";

const baseline: PayrollAutomaticBaseline = {
  version: 1,
  baseSalary: 300000,
  overtimePay: 0,
  bonuses: 0,
  deductions: 0,
  advancesDeducted: 0,
  netSalary: 300000,
  currency: "IQD",
  bonusNotes: null,
  deductionNotes: null,
  preserveHumanCalculationNotes: false,
};
describe("strict payroll financial snapshot validation", () => {
  it("accepts only known currency safe integer components", () => {
    expect(hasPayrollFinancialIntRange(baseline)).toBe(true);
    expect(readAutomaticPayrollBaseline(baseline)).toEqual(baseline);
    expect(
      isUnchangedAutomaticPayrollDraft({
        ...baseline,
        calculationSnapshot: baseline,
      })
    ).toBe(true);
  });
  it("rejects null, booleans, numeric text, NaN, Infinity, fractions, negatives and signed INT overflow without zero substitution", () => {
    for (const value of [
      null,
      false,
      true,
      "0",
      NaN,
      Infinity,
      1.5,
      -1,
      2147483648,
    ]) {
      const malformed = { ...baseline, bonuses: value } as any;
      expect(hasPayrollFinancialIntRange(malformed)).toBe(false);
      expect(readAutomaticPayrollBaseline(malformed)).toBeNull();
      expect(
        isUnchangedAutomaticPayrollDraft({
          ...baseline,
          calculationSnapshot: malformed,
        })
      ).toBe(false);
    }
  });
  it("treats unsupported or missing currencies and version/shape as legacy review rather than trusted calculation", () => {
    for (const currency of [null, undefined, "EUR", ""]) {
      expect(
        readAutomaticPayrollBaseline({ ...baseline, currency })
      ).toBeNull();
      expect(
        hasPayrollFinancialIntRange({ ...baseline, currency } as any)
      ).toBe(false);
    }
    expect(
      readAutomaticPayrollBaseline({ ...baseline, version: 2 })
    ).toBeNull();
    expect(readAutomaticPayrollBaseline([])).toBeNull();
    expect(
      readAutomaticPayrollBaseline({
        ...baseline,
        preserveHumanCalculationNotes: undefined,
      })
    ).toBeNull();
  });
});
