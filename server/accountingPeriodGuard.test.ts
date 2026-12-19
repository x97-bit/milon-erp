import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queue: [] as unknown[][], select: vi.fn(), lock: vi.fn(async () => undefined), order: [] as string[] }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: mocks.lock }));
function chain(): any {
  const result: any = {};
  result.from = vi.fn(() => result);
  result.where = vi.fn(() => result);
  result.limit = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  return result;
}

vi.mock("./db", () => ({
  db: { select: mocks.select },
  schema: { accountingPeriods: { id: "id", storeId: "storeId", status: "status", periodStart: "periodStart", periodEnd: "periodEnd" } },
}));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), and: vi.fn(), gte: vi.fn(), lte: vi.fn() }));

const { assertAccountingPeriodOpen } = await import("./accountingPeriodGuard");

describe("accounting period guard", () => {
  beforeEach(() => {
    mocks.queue.length = 0;
    mocks.select.mockImplementation(chain);
  });

  it("allows a source event when no closed period covers its effective date", async () => {
    mocks.queue.push([]);
    await expect(assertAccountingPeriodOpen({ storeId: "store-a", effectiveDate: "2026-09-05" })).resolves.toBeUndefined();
  });

  it("CSH-08: with a transaction executor the store finance lock is taken before the period is read", async () => {
    mocks.order.length = 0; mocks.lock.mockClear();
    mocks.lock.mockImplementationOnce(async () => { mocks.order.push("lock"); });
    const tx = { select: vi.fn(() => { mocks.order.push("read"); return chain(); }) };
    mocks.queue.push([]);
    await assertAccountingPeriodOpen({ storeId: "store-a", effectiveDate: "2026-09-05", executor: tx });
    expect(mocks.lock).toHaveBeenCalledWith("store-a", tx);
    expect(mocks.order).toEqual(["lock", "read"]);
  });
  it("CSH-08: without an executor no lock is taken (a plain read cannot hold a lock)", async () => {
    mocks.lock.mockClear(); mocks.queue.push([]);
    await assertAccountingPeriodOpen({ storeId: "store-a", effectiveDate: "2026-09-05" });
    expect(mocks.lock).not.toHaveBeenCalled();
  });
  it("rejects a source event inside a closed period with a clear conflict", async () => {
    mocks.queue.push([{ id: "period-a", periodStart: "2026-09-01", periodEnd: "2026-09-30" }]);
    await expect(assertAccountingPeriodOpen({ storeId: "store-a", effectiveDate: "2026-09-05" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
