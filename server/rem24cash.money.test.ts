import { describe, it, expect, vi } from "vitest";
import { CASH_IQD_MAX, CASH_USD_MAX_MINOR, cashMinor, cashNumber, cashDifference, cashWriteAmount, exactCashBalances, parseCashInput, normalizeCashInput, assertCashCapacity } from "../shared/cashMoney";
import { cashCountTotals, emptyCashCount, openingGap, describeDifference } from "../client/src/lib/cashCount";

// A pure import must not evaluate the database, router, timer or cache modules.
vi.mock("./db", () => { throw new Error("pure import evaluated db"); });
vi.mock("./storeFinanceLock", () => { throw new Error("pure import evaluated lock module"); });
vi.mock("./operationalAttribution", () => { throw new Error("pure import evaluated attribution module"); });
vi.mock("./accountingPeriodGuard", () => { throw new Error("pure import evaluated period module"); });
import { createFinancePostingService, describeSalesTill, type TransactionExecutor } from "./financePostingService";
import type { db } from "./db";
// Parent's central tsc checks this negative contract as well; no pooled executor
// is assignable to the transaction type (rollback belongs to transactions).
type PoolIsNotTransaction = typeof db extends TransactionExecutor ? never : true;
const poolIsNotTransaction: PoolIsNotTransaction = true;

describe("rem24 cash monetary boundary", () => {
  it("imports the pure calculator and service factory without database initialization", () => {
    expect(poolIsNotTransaction).toBe(true);
    expect(createFinancePostingService).toBeTypeOf("function");
    expect(describeSalesTill(null, "2026-12-24").state).toBe("closed");
  });
  it("adds decimal cents exactly and preserves withdrawal/return signs", () => {
    const b = exactCashBalances(0, "0.10", { totalInUSD: "0.20", totalOutUSD: "0.00" });
    expect(b.expectedUSD).toBe(0.30);
    expect(cashDifference(0.30, b.expectedUSD, "USD")).toBe(0);
    expect(cashDifference(0.29, b.expectedUSD, "USD")).toBe(-0.01);
    expect(exactCashBalances(1000, "0.30", { totalOutUSD: "0.20", totalInUSD: "0.20", totalInIQD: "2", totalOutIQD: "3" })).toMatchObject({ expectedUSD: 0.30, expectedIQD: 999 });
    expect(exactCashBalances(0, 0, { totalOutUSD: "0.01" }).expectedUSD).toBe(-0.01);
  });
  it("accumulates many transactions without binary drift", () => {
    let cents = 0n;
    for (let i = 0; i < 20_000; i++) cents += cashMinor(i % 2 ? "0.20" : "0.10", "USD");
    expect(cashNumber(cents, "USD")).toBe(3000);
    expect(exactCashBalances(0, "0.10", { totalInUSD: "2999.90" }).expectedUSD).toBe(3000);
  });
  it.each([[-500, "IQD"], [0.5, "IQD"], [1.005, "USD"], [Infinity, "USD"], [NaN, "IQD"], [2147483648, "IQD"], [10000000000, "USD"]] as const)("rejects unsafe write %s %s", (amount, currency) => {
    expect(() => cashWriteAmount(amount, currency)).toThrow();
  });
  it("accepts the actual INT and DECIMAL(12,2) maximum and rejects the next unit", () => {
    expect(cashWriteAmount(2147483647, "IQD")).toBe(2147483647);
    expect(cashWriteAmount(9999999999.99, "USD")).toBe(9999999999.99);
    expect(cashWriteAmount(1234567.89, "USD")).toBe(1234567.89);
    expect(() => assertCashCapacity(CASH_IQD_MAX + 1n, "IQD")).toThrow();
    expect(() => assertCashCapacity(CASH_USD_MAX_MINOR + 1n, "USD")).toThrow();
    expect(assertCashCapacity(-2147483648n, "IQD", true)).toBe(-2147483648n);
    expect(() => assertCashCapacity(-2147483649n, "IQD", true)).toThrow();
    expect(() => cashNumber(BigInt(Number.MAX_SAFE_INTEGER) + 1n, "USD")).toThrow();
  });
  it.each([["١٠٠٠", 1000], ["۱۰۰۰", 1000], ["١2٣", 123], ["1,000", 1000], ["١٬٠٠٠", 1000], ["0", 0]] as const)("normalizes whole input %s without changing its value", (text, total) => {
    expect(parseCashInput(text, "IQD")).toBe(total);
    expect(cashCountTotals({ ...emptyCashCount("total"), totalIQD: text })).toMatchObject({ iqd: total, error: null, touched: true });
  });
  it.each(["-500", "−500", "100.50", "1,00", "1 000", "1e3", "12x3", "١.٥"])("rejects full invalid IQD input %s", text => {
    expect(normalizeCashInput(text)).not.toBe("500");
    expect(parseCashInput(text, "IQD")).toBeNull();
    expect(cashCountTotals({ ...emptyCashCount("total"), totalIQD: text })).toMatchObject({ iqd: 0, error: expect.any(String), touched: true });
  });
  it.each(["−5.50", "-5.50", "1.005", "1.2.3", "1,23.45", "Infinity"])("rejects full invalid USD input %s", usd => {
    expect(cashCountTotals({ ...emptyCashCount("total"), totalIQD: "0", usd }).error).not.toBeNull();
  });
  it("counts localized banknotes and rejects signed quantity or total overflow", () => {
    expect(cashCountTotals({ ...emptyCashCount(), notes: { "50000": "٢" }, usd: "١٢٫٣٤" })).toMatchObject({ iqd: 100000, usd: 12.34, error: null });
    expect(cashCountTotals({ ...emptyCashCount(), notes: { "50000": "-2" } }).error).not.toBeNull();
    expect(cashCountTotals({ ...emptyCashCount(), notes: { "50000": "42950" } }).error).not.toBeNull();
    expect(cashCountTotals({ ...emptyCashCount("total"), usd: "9999999999.99" }).error).toBeNull();
    expect(cashCountTotals({ ...emptyCashCount("total"), usd: "10000000000" }).error).not.toBeNull();
  });
  it("uses canonical cents for opening-gap and difference descriptions", () => {
    const count = cashCountTotals({ ...emptyCashCount("total"), totalIQD: "0", usd: "0.30" });
    expect(openingGap(count, { iqd: 0, usd: 0.3 })).toBeNull();
    expect(openingGap(count, { iqd: 0, usd: 0.31 })).toEqual({ iqd: 0, usd: -0.01 });
    expect(describeDifference({ iqd: 0, usd: 0.3 - (0.1 + 0.2) })).toBe("متطابق");
    expect(describeDifference({ iqd: 0, usd: -0.01 })).toBe("عجز 0.01 USD");
  });
});
