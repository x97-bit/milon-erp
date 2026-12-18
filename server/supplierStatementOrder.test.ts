import { describe, expect, it } from "vitest";
import { buildSupplierStatement } from "./supplierStatement";

const day = "2026-12-16";
const purchase = (id: string, overrides: Record<string, unknown> = {}) => ({
  id, name: "Synthetic purchase", purchaseDate: day,
  purchaseCurrency: "IQD", priceOriginal: "100", quantity: 1,
  ...overrides,
});
const payment = (id: string, overrides: Record<string, unknown> = {}) => ({
  id, supplierId: "synthetic-supplier", paymentDate: day,
  paymentCurrency: "IQD", amountOriginal: "40",
  ...overrides,
});
const reversal = (id: string, source: ReturnType<typeof payment>, overrides: Record<string, unknown> = {}) => ({
  reversal: { id, reversalDate: day, reason: "Synthetic reversal", ...overrides },
  payment: source,
});
const ids = (statement: ReturnType<typeof buildSupplierStatement>) => statement.entries.map(entry => entry.id);
const balances = (statement: ReturnType<typeof buildSupplierStatement>) => statement.entries.map(entry => entry.runningBalance);

// These tests call the production exported builder directly. No router, DB,
// network, clock mocking or alternative accounting implementation is involved.
describe("supplier statement business-date and recorded-time ordering", () => {
  it("places a purchase before a payment and its reversal at the same stored instant", () => {
    const time = "2026-12-16T09:00:00.000Z";
    const paid = payment("a", { createdAt: time });
    const statement = buildSupplierStatement({
      purchases: [purchase("z", { createdAt: new Date(time) })],
      payments: [paid],
      reversals: [reversal("a", paid, { createdAt: time })],
    });
    expect(ids(statement)).toEqual(["purchase-z", "payment-a", "reversal-a"]);
    expect(balances(statement)).toEqual([100, 60, 100]);
    expect(statement.entries[2].referenceId).toBe(paid.id);
    expect(statement.currentBalance).toBe(100);
  });

  it("does not force a genuinely earlier advance after a later purchase", () => {
    const advance = payment("z-advance", { amountOriginal: "25", createdAt: "2026-12-16T08:00:00Z" });
    const paid = payment("a-paid", { createdAt: new Date("2026-12-16T10:00:00Z") });
    const statement = buildSupplierStatement({
      purchases: [purchase("z", { createdAt: "2026-12-16T09:00:00Z" })],
      payments: [paid, advance],
      reversals: [reversal("a", paid, { createdAt: "2026-12-16T11:00:00Z" })],
    });
    expect(ids(statement)).toEqual(["payment-z-advance", "purchase-z", "payment-a-paid", "reversal-a"]);
    expect(balances(statement)).toEqual([-25, 75, 35, 75]);
    expect(statement.currentBalance).toBe(75);
  });

  it("orders by business date before creation time, including backdated entries", () => {
    const paid = payment("a", { createdAt: "2026-12-15T07:00:00Z" });
    const statement = buildSupplierStatement({
      purchases: [purchase("z", { purchaseDate: "2026-12-15", createdAt: "2026-12-17T12:00:00Z" })],
      payments: [paid], reversals: [],
    });
    expect(ids(statement)).toEqual(["purchase-z", "payment-a"]);
    expect(balances(statement)).toEqual([100, 60]);
  });

  it("uses actual instants rather than ISO-string order or a reversal-last override", () => {
    const paid = payment("z", { createdAt: "2026-12-16T10:00:00+03:00" });
    const statement = buildSupplierStatement({
      purchases: [purchase("a", { createdAt: "2026-12-16T09:00:00Z" })],
      payments: [paid],
      reversals: [reversal("z", paid, { createdAt: "2026-12-16T08:00:00Z" })],
    });
    expect(ids(statement)).toEqual(["payment-z", "reversal-z", "purchase-a"]);
    expect(balances(statement)).toEqual([-40, 0, 100]);
  });

  it("has stable type then ID ties independent of input array order", () => {
    const createdAt = "2026-12-16T09:00:00Z";
    const purchases = [purchase("z", { createdAt }), purchase("a", { createdAt })];
    const payments = [payment("z", { createdAt }), payment("a", { createdAt })];
    const reversals = [reversal("z", payments[0], { createdAt }), reversal("a", payments[1], { createdAt })];
    const forward = buildSupplierStatement({ purchases, payments, reversals });
    const backward = buildSupplierStatement({ purchases: [...purchases].reverse(), payments: [...payments].reverse(), reversals: [...reversals].reverse() });
    expect(ids(forward)).toEqual(["purchase-a", "purchase-z", "payment-a", "payment-z", "reversal-a", "reversal-z"]);
    expect(backward).toEqual(forward);
    expect(balances(forward)).toEqual([100, 200, 160, 120, 160, 200]);
  });

  it("does not invent midnight timestamps for missing, invalid or date-only legacy fields", () => {
    const paid = payment("z", { createdAt: null });
    const purchases = [purchase("z", { createdAt: "not-a-time" }), purchase("a", { createdAt: day })];
    const payments = [paid, payment("a", { createdAt: new Date(NaN) })];
    const reversals = [reversal("a", paid)];
    const before = structuredClone({ purchases, payments, reversals });
    const statement = buildSupplierStatement({ purchases, payments, reversals });
    expect(ids(statement)).toEqual(["purchase-a", "purchase-z", "payment-a", "payment-z", "reversal-a"]);
    expect(balances(statement)).toEqual([100, 200, 160, 120, 160]);
    expect({ purchases, payments, reversals }).toEqual(before);
    for (const entry of statement.entries) {
      expect(entry).not.toHaveProperty("createdAt");
      expect(entry).not.toHaveProperty("recordedTime");
      expect(entry.date).toBe(day);
    }
  });

  it("keeps known times chronological and unknown times in a deterministic last bucket", () => {
    const purchases = [purchase("unknown"), purchase("known", { createdAt: "2026-12-16T09:00:00Z" })];
    const payments = [payment("unknown", { createdAt: "invalid" }), payment("advance", { createdAt: "2026-12-16T08:00:00Z" })];
    const expected = ["payment-advance", "purchase-known", "purchase-unknown", "payment-unknown"];
    for (const reversePurchases of [false, true]) {
      for (const reversePayments of [false, true]) {
        const statement = buildSupplierStatement({
          purchases: reversePurchases ? [...purchases].reverse() : purchases,
          payments: reversePayments ? [...payments].reverse() : payments,
          reversals: [],
        });
        expect(ids(statement)).toEqual(expected);
        expect(balances(statement)).toEqual([-40, 60, 160, 120]);
      }
    }
  });

  it("preserves date-range opening/closing/current totals, original currencies and valuation", () => {
    const time = "2026-12-16T09:00:00Z";
    const paidUSD = payment("usd", { paymentCurrency: "USD", amountOriginal: "3.35", createdAt: time });
    const input = {
      purchases: [
        purchase("opening", { purchaseDate: "2026-12-15", priceOriginal: "50" }),
        purchase("iqd", { createdAt: time }),
        purchase("usd", { purchaseCurrency: "USD", priceOriginal: "10.25", quantity: 2, priceIQD: 15000, createdAt: time }),
        purchase("future", { purchaseDate: "2026-12-17", priceOriginal: "20" }),
      ],
      payments: [payment("iqd", { createdAt: time }), paidUSD],
      reversals: [reversal("usd", paidUSD, { createdAt: time })],
    };
    const statement = buildSupplierStatement({ ...input, dateFrom: day, dateTo: day });
    expect(statement.totalsByCurrency).toEqual({
      IQD: { opening: 50, closing: 110, current: 130 },
      USD: { opening: 0, closing: 20.5, current: 20.5 },
    });
    expect([statement.openingBalance, statement.closingBalance, statement.currentBalance]).toEqual([50, 110, 130]);
    expect(statement.valuation).toEqual({ usdPurchasesRecordedIQD: 30000 });
    expect(statement.entries.every(entry => entry.date === day)).toBe(true);
    expect(statement.entries.filter(entry => entry.currency === "USD").map(entry => entry.runningBalance)).toEqual([20.5, 17.15, 20.5]);
    const legacy = buildSupplierStatement({
      ...input,
      purchases: input.purchases.map(({ createdAt, ...row }) => row),
      payments: input.payments.map(({ createdAt, ...row }) => row),
      reversals: input.reversals.map(({ reversal: { createdAt, ...row }, payment }) => ({ reversal: row, payment })),
      dateFrom: day, dateTo: day,
    });
    expect(legacy.totalsByCurrency).toEqual(statement.totalsByCurrency);
    expect(legacy.valuation).toEqual(statement.valuation);
  });
});

import { QueryClient } from "@tanstack/react-query";
import { installBusinessQueryFreshness } from "../client/src/lib/businessQueryFreshness";

describe("scoped supplier payment cache freshness", () => {
  it("invalidates supplier-specific cached lists after payment creation and reversal", async () => {
    for (const operation of ["create", "void"]) {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 }, mutations: { retry: false } } });
      const keys = ["synthetic-supplier", "synthetic-other"].map(supplierId =>
        [["supplierPayments", "listBySupplier"], { input: supplierId, type: "query" }] as const
      );
      for (const key of keys) client.setQueryData(key, []);
      const uninstall = installBusinessQueryFreshness(client);
      try {
        const mutation = client.getMutationCache().build(client, {
          mutationKey: [["supplierPayments", operation]],
          mutationFn: async () => ({ id: "synthetic-payment" }),
        });
        await mutation.execute(undefined);
        await new Promise(resolve => setTimeout(resolve, 120));
        for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      } finally {
        uninstall();
        client.clear();
      }
    }
  });
});
