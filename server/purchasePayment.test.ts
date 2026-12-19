import { describe, expect, it } from "vitest";
import {
  computePaymentSplit,
  derivePaymentStatus,
  dueDateProblem,
  isOverdue,
  isValidDueDate,
  roundMoney,
} from "../shared/purchasePayment";

describe("computePaymentSplit", () => {
  it("cash pays everything and leaves no debt", () => {
    expect(computePaymentSplit({ total: 450000, currency: "IQD", method: "cash" })).toEqual({ ok: true, paid: 450000, remaining: 0, status: "paid" });
  });
  it("credit pays nothing and keeps the whole debt", () => {
    expect(computePaymentSplit({ total: 120.5, currency: "USD", method: "credit", paidAmount: 50 })).toEqual({ ok: true, paid: 0, remaining: 120.5, status: "credit" });
  });
  it("partial splits the total", () => {
    expect(computePaymentSplit({ total: 450000, currency: "IQD", method: "partial", paidAmount: 200000 })).toEqual({ ok: true, paid: 200000, remaining: 250000, status: "partial" });
    expect(computePaymentSplit({ total: 100.1, currency: "USD", method: "partial", paidAmount: 40.05 })).toEqual({ ok: true, paid: 40.05, remaining: 60.05, status: "partial" });
  });
  it("partial needs an amount strictly between zero and the total", () => {
    expect(computePaymentSplit({ total: 100, currency: "USD", method: "partial" })).toMatchObject({ ok: false, error: "paid_required" });
    expect(computePaymentSplit({ total: 100, currency: "USD", method: "partial", paidAmount: NaN })).toMatchObject({ ok: false, error: "paid_required" });
    expect(computePaymentSplit({ total: 100, currency: "USD", method: "partial", paidAmount: 0 })).toMatchObject({ ok: false, error: "paid_not_positive" });
    expect(computePaymentSplit({ total: 100, currency: "USD", method: "partial", paidAmount: -5 })).toMatchObject({ ok: false, error: "paid_not_positive" });
    expect(computePaymentSplit({ total: 100, currency: "USD", method: "partial", paidAmount: 100 })).toMatchObject({ ok: false, error: "paid_not_below_total" });
    expect(computePaymentSplit({ total: 100, currency: "USD", method: "partial", paidAmount: 120 })).toMatchObject({ ok: false, error: "paid_not_below_total" });
  });
  it("rejects fractions of a dinar and sub-cent dollars", () => {
    expect(computePaymentSplit({ total: 1000, currency: "IQD", method: "partial", paidAmount: 250.5 })).toMatchObject({ ok: false, error: "invalid_precision" });
    expect(computePaymentSplit({ total: 100, currency: "USD", method: "partial", paidAmount: 10.001 })).toMatchObject({ ok: false, error: "invalid_precision" });
    expect(computePaymentSplit({ total: 1000.5, currency: "IQD", method: "partial", paidAmount: 100 })).toMatchObject({ ok: false, error: "invalid_precision" });
    expect(computePaymentSplit({ total: 300.015, currency: "USD", method: "cash" })).toMatchObject({ ok: false, error: "invalid_precision" });
  });
  it("rejects a non-positive or invalid total", () => {
    expect(computePaymentSplit({ total: 0, currency: "IQD", method: "cash" })).toMatchObject({ ok: false, error: "invalid_total" });
    expect(computePaymentSplit({ total: Infinity, currency: "IQD", method: "cash" })).toMatchObject({ ok: false, error: "invalid_total" });
  });
  it("never loses a cent to floating point", () => {
    const r = computePaymentSplit({ total: 0.3, currency: "USD", method: "partial", paidAmount: 0.1 });
    expect(r).toEqual({ ok: true, paid: 0.1, remaining: 0.2, status: "partial" });
  });
});

describe("derivePaymentStatus", () => {
  it("follows what is actually still paid", () => {
    expect(derivePaymentStatus(100, 100, "USD")).toBe("paid");
    expect(derivePaymentStatus(100, 40, "USD")).toBe("partial");
    expect(derivePaymentStatus(100, 0, "USD")).toBe("credit");
    // a reversed payment is passed in as 0 and flips the badge back to credit
    expect(derivePaymentStatus(450000, 0, "IQD")).toBe("credit");
  });
});

describe("due date", () => {
  it("accepts only real calendar dates", () => {
    expect(isValidDueDate("2026-12-31")).toBe(true);
    expect(isValidDueDate("2026-02-30")).toBe(false);
    expect(isValidDueDate("31-12-2026")).toBe(false);
    expect(isValidDueDate(null)).toBe(false);
  });
  it("only applies while something remains and never before the purchase", () => {
    expect(dueDateProblem(undefined, "2026-11-25", 100)).toBe("none");
    expect(dueDateProblem("2026-12-01", "2026-11-25", 0)).toBe("not_needed");
    expect(dueDateProblem("2026-13-01", "2026-11-25", 10)).toBe("invalid");
    expect(dueDateProblem("2026-11-24", "2026-11-25", 10)).toBe("before_purchase");
    expect(dueDateProblem("2026-11-25", "2026-11-25", 10)).toBe("none");
  });
  it("flags overdue only for unpaid remainder", () => {
    expect(isOverdue("2026-11-01", "2026-11-25", 5)).toBe(true);
    expect(isOverdue("2026-11-01", "2026-11-25", 0)).toBe(false);
    expect(isOverdue(null, "2026-11-25", 5)).toBe(false);
    expect(isOverdue("2026-12-01", "2026-11-25", 5)).toBe(false);
  });
});

describe("roundMoney", () => {
  it("keeps dinars whole and dollars at cents", () => {
    expect(roundMoney(1000.4, "IQD")).toBe(1000);
    expect(roundMoney(10.005, "USD")).toBe(10.01);
    expect(roundMoney(Number.NaN, "USD")).toBe(0);
  });
});
