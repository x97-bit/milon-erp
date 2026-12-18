import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ granted: new Set<string>(), checks: [] as string[][], executed: 0 }));
vi.mock("./db", () => ({
  db: { execute: vi.fn(async () => { state.executed += 1; return [[], []]; }) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: { subscriptions: { storeId: "storeId" } },
}));
vi.mock("./permissionMiddleware", () => ({
  requirePermission: (...keys: string[]) => async ({ next }: any) => {
    state.checks.push(keys);
    const missing = keys.find((key) => !state.granted.has(key));
    if (missing) {
      const { TRPCError } = await import("@trpc/server");
      throw new TRPCError({ code: "FORBIDDEN", message: missing });
    }
    return next();
  },
}));

const { reportsRouter, refundMethodFor, reportRangeInput } = await import("./reportsRouter");
const { formatStockCountNote, parseStockCountNote } = await import("./stockCountNote");
const ctx = { req: {} as any, res: {} as any, user: { userId: "emp-1", storeId: "store-a", role: "user" as const, name: "موظف" } };

describe("reports router permissions", () => {
  beforeEach(() => { state.granted.clear(); state.checks.length = 0; state.executed = 0; });

  const cases = [
    ["sales", "salesView"],
    ["purchases", "purchasesView"],
    ["returns", "returnsView"],
    ["stock", "inventoryView"],
  ] as const;

  for (const [procedure, domain] of cases) {
    it(`${procedure} requires reportsView AND ${domain}, and runs no query when denied`, async () => {
      const caller = reportsRouter.createCaller(ctx) as any;
      state.granted.add("reportsView");
      await expect(caller[procedure]({})).rejects.toMatchObject({ code: "FORBIDDEN", message: domain });
      state.granted.clear(); state.granted.add(domain);
      await expect(caller[procedure]({})).rejects.toMatchObject({ code: "FORBIDDEN", message: "reportsView" });
      expect(state.executed).toBe(0);
      state.granted.add("reportsView");
      await expect(caller[procedure]({ startDate: "2026-11-01", endDate: "2026-11-30" })).resolves.toBeTruthy();
      expect(state.checks).toContainEqual(["reportsView", domain]);
      expect(state.executed).toBeGreaterThan(0);
    });
  }

  it("rejects malformed or inverted ranges before any query", async () => {
    expect(reportRangeInput.safeParse({ startDate: "2026-11-30", endDate: "2026-11-01" }).success).toBe(false);
    expect(reportRangeInput.safeParse({ startDate: "30/11/2026" }).success).toBe(false);
    expect(reportRangeInput.safeParse({ startDate: "2026-11-01", extra: 1 }).success).toBe(false);
    expect(reportRangeInput.safeParse({}).success).toBe(true);
  });

  it("stock accepts only the known product-type filter and keeps the strict range rules", async () => {
    const { stockReportInput } = await import("./reportsRouter");
    for (const productType of ["all", "phone", "accessory", "spare_part", "other"]) expect(stockReportInput.safeParse({ productType }).success).toBe(true);
    expect(stockReportInput.safeParse({ productType: "tablet; DROP TABLE inventory" }).success).toBe(false);
    expect(stockReportInput.safeParse({ productType: "" }).success).toBe(false);
    expect(stockReportInput.safeParse({ productType: "phone", storeId: "other" }).success).toBe(false);
    expect(stockReportInput.safeParse({ startDate: "2026-11-30", endDate: "2026-11-01", productType: "phone" }).success).toBe(false);
    expect(reportRangeInput.safeParse({ productType: "phone" }).success).toBe(false);
  });
  it("has no mutation procedures", () => {
    const defs = (reportsRouter as any)._def.procedures as Record<string, any>;
    expect(Object.keys(defs).sort()).toEqual(["purchases", "returns", "sales", "stock"]);
    for (const procedure of Object.values(defs)) expect(procedure._def.type).toBe("query");
  });
});

describe("refund method mirrors return financial effects", () => {
  it("maps sale type and payment method", () => {
    expect(refundMethodFor("cash", "cash")).toBe("cash");
    expect(refundMethodFor("cash", "card")).toBe("electronic");
    expect(refundMethodFor("credit", "cash")).toBe("debt");
    expect(refundMethodFor("partial", "cash")).toBe("debt");
    expect(refundMethodFor("partial", "card")).toBe("debt");
    expect(refundMethodFor("installment", "cash")).toBe("installment");
    expect(refundMethodFor("delivery", "cash")).toBe("delivery");
    expect(refundMethodFor(null, null)).toBe("cash");
    expect(refundMethodFor("mystery", "cash")).toBe("other");
  });
});

describe("stock count note keeps system and actual quantities", () => {
  it("formats with and without a user note", () => {
    expect(formatStockCountNote({ physicalQuantity: 7, recordedQuantity: 5, difference: 2 })).toBe("جرد فعلي: 7، النظام: 5، فرق: +2");
    expect(formatStockCountNote({ physicalQuantity: 3, recordedQuantity: 5, difference: -2, notes: "  جرد مسائي " })).toBe("جرد فعلي: 3، النظام: 5، فرق: -2 — جرد مسائي");
  });
  it("round-trips new notes and derives legacy system quantity", () => {
    expect(parseStockCountNote(formatStockCountNote({ physicalQuantity: 3, recordedQuantity: 5, difference: -2, notes: "x" }), -2)).toEqual({ physicalQuantity: 3, recordedQuantity: 5, note: "x" });
    expect(parseStockCountNote("جرد فعلي: 4، فرق: +1", 1)).toEqual({ physicalQuantity: 4, recordedQuantity: 3, note: "" });
    expect(parseStockCountNote("ملاحظة يدوية", 2)).toEqual({ physicalQuantity: null, recordedQuantity: null, note: "ملاحظة يدوية" });
    expect(parseStockCountNote(null, 0)).toEqual({ physicalQuantity: null, recordedQuantity: null, note: "" });
  });
});
