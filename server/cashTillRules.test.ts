import { describe, expect, it } from "vitest";
import {
  IQD_DENOMINATIONS, cashCountNote, cashCountTotals, describeDifference, emptyCashCount, formatBaghdadTime, openingGap,
} from "../client/src/lib/cashCount";
import { canBackdateSale, describeSalesTill, employeeSaleDateError, paymentReferenceError, saleNeedsPaymentReference } from "../shared/saleRules";

describe("cash count (open/close the till)", () => {
  it("adds banknotes by denomination and records a readable breakdown", () => {
    const result = cashCountTotals({ ...emptyCashCount(), notes: { "50000": "4", "1000": "12", "250": "2" }, usd: "20" });
    expect(result).toMatchObject({ iqd: 212_500, usd: 20, error: null, touched: true });
    expect(result.breakdown).toBe("50,000×4 + 1,000×12 + 250×2");
    expect(cashCountNote("إغلاق", result, " عجز معروف ")).toBe("عجز معروف\nعدّ إغلاق: 50,000×4 + 1,000×12 + 250×2 = 212,500 IQD\nدولار إغلاق: 20 USD");
  });

  it("lists the Iraqi banknotes from largest to smallest", () => {
    expect([...IQD_DENOMINATIONS]).toEqual([50_000, 25_000, 10_000, 5_000, 1_000, 500, 250]);
  });

  it("treats an explicit zero count as entered, and an untouched form as not counted", () => {
    expect(cashCountTotals(emptyCashCount()).touched).toBe(false);
    expect(cashCountTotals({ ...emptyCashCount("total"), totalIQD: "0" })).toMatchObject({ iqd: 0, touched: true, error: null });
  });

  it("rejects fractional counts, malformed grouping and bad dollars without changing valid counts", () => {
    expect(cashCountTotals({ ...emptyCashCount(), notes: { "5000": "1.5" } }).error).toContain("5,000");
    for (const totalIQD of ["10,00", "1,00,000", "10,000.5", "-10000", "10x000"]) {
      expect(cashCountTotals({ ...emptyCashCount("total"), totalIQD }).error).toContain("رقماً صحيحاً");
    }
    for (const totalIQD of ["10000", "10,000", "١٠٬٠٠٠"]) {
      expect(cashCountTotals({ ...emptyCashCount("total"), totalIQD })).toMatchObject({ iqd: 10_000, usd: 0, error: null, touched: true, breakdown: "" });
    }
    expect(cashCountTotals({ ...emptyCashCount(), notes: { "5000": "2" } })).toMatchObject({ iqd: 10_000, error: null, breakdown: "5,000×2" });
    expect(cashCountTotals({ ...emptyCashCount("total"), totalIQD: "1000", usd: "1.234" }).error).toContain("بالدولار");
    expect(cashCountTotals({ ...emptyCashCount("total"), totalIQD: "1000", usd: "12.5" })).toMatchObject({ iqd: 1000, usd: 12.5, error: null });
  });

  it("typed totals keep no breakdown so the note shows only the user's text", () => {
    const result = cashCountTotals({ ...emptyCashCount("total"), totalIQD: "75000" });
    expect(result.breakdown).toBe("");
    expect(cashCountNote("فتح", result, "")).toBeUndefined();
  });

  it("describes matches, shortages and surpluses per currency", () => {
    expect(describeDifference({ iqd: 0, usd: 0 })).toBe("متطابق");
    expect(describeDifference({ iqd: -5000, usd: 0 })).toBe("عجز 5,000 IQD");
    expect(describeDifference({ iqd: 2500, usd: -1 })).toBe("فائض 2,500 IQD وعجز 1 USD");
  });

  it("flags an opening count that differs from the last closing count", () => {
    const counted = cashCountTotals({ ...emptyCashCount("total"), totalIQD: "150000", usd: "10" });
    expect(openingGap(counted, null)).toBeNull();
    expect(openingGap(counted, { iqd: 150_000, usd: 10 })).toBeNull();
    expect(openingGap(counted, { iqd: 250_000, usd: 10 })).toEqual({ iqd: -100_000, usd: 0 });
  });

  it("formats times in Baghdad and ignores invalid timestamps", () => {
    expect(formatBaghdadTime("2026-10-17T06:05:00Z")).toBe("09:05");
    expect(formatBaghdadTime("not a date")).toBeNull();
    expect(formatBaghdadTime(null)).toBeNull();
  });
});

describe("sale recording rules", () => {
  it("requires a transfer reference only when money is received electronically now", () => {
    expect(saleNeedsPaymentReference({ paymentMethod: "electronic", saleType: "cash" })).toBe(true);
    expect(saleNeedsPaymentReference({ paymentMethod: "electronic", saleType: "installment", downPayment: 50_000 })).toBe(true);
    expect(saleNeedsPaymentReference({ paymentMethod: "electronic", saleType: "installment", downPayment: 0 })).toBe(false);
    expect(saleNeedsPaymentReference({ paymentMethod: "electronic", saleType: "credit" })).toBe(false);
    expect(saleNeedsPaymentReference({ paymentMethod: "electronic", saleType: "delivery" })).toBe(false);
    expect(saleNeedsPaymentReference({ paymentMethod: "cash", saleType: "cash" })).toBe(false);
  });

  it("rejects blank, short and over-long references after trimming", () => {
    const sale = { paymentMethod: "electronic" as const, saleType: "cash" as const };
    expect(paymentReferenceError({ ...sale, paymentReference: "   " })).toContain("رقم الحوالة");
    expect(paymentReferenceError({ ...sale, paymentReference: " 12 " })).toContain("3 أحرف");
    expect(paymentReferenceError({ ...sale, paymentReference: "x".repeat(101) })).toContain("100");
    expect(paymentReferenceError({ ...sale, paymentReference: " ZC-88231 " })).toBeNull();
  });

  it("lets only the store owner record a sale on another date", () => {
    expect(canBackdateSale("store_admin")).toBe(true);
    expect(canBackdateSale("user")).toBe(false);
    expect(employeeSaleDateError("user", "2026-10-16", "2026-10-17")).toContain("بتاريخ اليوم فقط");
    expect(employeeSaleDateError("user", "2026-10-18", "2026-10-17")).not.toBeNull();
    expect(employeeSaleDateError("user", "2026-10-17", "2026-10-17")).toBeNull();
    expect(employeeSaleDateError("store_admin", "2026-10-01", "2026-10-17")).toBeNull();
  });
});

describe("sales till state", () => {
  it("is closed without a session, open for today's session and stale for an earlier day", () => {
    expect(describeSalesTill(null, "2026-10-17").state).toBe("closed");
    expect(describeSalesTill({ sessionDate: "2026-10-17", openedBy: "سارة" }, "2026-10-17")).toMatchObject({ state: "open", openedBy: "سارة" });
    expect(describeSalesTill({ sessionDate: "2026-10-16", openedBy: "سارة" }, "2026-10-17")).toMatchObject({ state: "stale", sessionDate: "2026-10-16" });
  });

  it("never exposes balances to sellers", () => {
    const state = describeSalesTill({ sessionDate: "2026-10-17", openedBy: "سارة", openingBalanceIQD: 900_000 } as never, "2026-10-17");
    expect(Object.keys(state).sort()).toEqual(["openedAt", "openedBy", "sessionDate", "state", "today"]);
  });
});
