import { describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ db: {} }));

import { operatingCostsOutsideExpenses } from "./accountingFragments";

type Row = Record<string, unknown>;

/**
 * Minimal drizzle-style executor: select(fields).from().where().groupBy()
 * resolves to the rows registered for that projection (payroll rows are
 * selected with `currency`, warranty rows with `resolution`).
 */
function executorFor(payroll: Row[], warranty: Row[]) {
  const calls: string[] = [];
  const select = vi.fn((fields: Record<string, unknown>) => {
    const kind = "currency" in fields ? "payroll" : "warranty";
    calls.push(kind);
    const chain = {
      from: () => chain,
      where: () => chain,
      groupBy: () => Promise.resolve(kind === "payroll" ? payroll : warranty),
    };
    return chain;
  });
  return { executor: { select } as any, calls };
}

/** Fix 8: payroll paid and warranty refunds/replacements reduce net profit. */
describe("operating costs outside the expenses table", () => {
  it("adds paid IQD payroll, warranty refunds and replacement cost to the IQD total", async () => {
    const { executor, calls } = executorFor(
      [{ currency: "IQD", total: "300000", count: 2 }],
      [
        { resolution: "refunded", refunds: "50000", cost: "0", count: 1 },
        { resolution: "replaced", refunds: "0", cost: "420000", count: 1 },
      ],
    );
    const result = await operatingCostsOutsideExpenses("store-1", "2026-10-01", "2026-10-31", executor);
    expect(calls.sort()).toEqual(["payroll", "warranty"]);
    expect(result).toEqual({
      payrollIQD: 300_000,
      payrollUSD: 0,
      payrollCount: 2,
      warrantyRefunds: 50_000,
      warrantyReplacementCost: 420_000,
      warrantyCount: 2,
      totalIQD: 770_000,
    });
  });

  it("keeps USD payroll separate and never adds it to the IQD total", async () => {
    const { executor } = executorFor(
      [
        { currency: "USD", total: "250.505", count: 1 },
        { currency: "IQD", total: "100000", count: 1 },
      ],
      [],
    );
    const result = await operatingCostsOutsideExpenses("store-1", "2026-10-01", "2026-10-31", executor);
    expect(result.payrollUSD).toBe(250.51);
    expect(result.payrollIQD).toBe(100_000);
    expect(result.totalIQD).toBe(100_000);
  });

  it("treats a missing currency as IQD (legacy payroll rows)", async () => {
    const { executor } = executorFor([{ currency: null, total: 75_000, count: 1 }], []);
    const result = await operatingCostsOutsideExpenses("store-1", "2026-10-01", "2026-10-31", executor);
    expect(result.payrollIQD).toBe(75_000);
    expect(result.totalIQD).toBe(75_000);
  });

  it("returns zeros for a period without payroll or warranty costs", async () => {
    const { executor } = executorFor([], []);
    const result = await operatingCostsOutsideExpenses("store-1", "2026-10-01", "2026-10-31", executor);
    expect(result.totalIQD).toBe(0);
    expect(result.payrollCount + result.warrantyCount).toBe(0);
  });
});
