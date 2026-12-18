import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queue: [] as unknown[][], select: vi.fn() }));
function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain); chain.where = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  return chain;
}

vi.mock("./db", () => ({
  db: { select: mocks.select },
  schema: { users: { employeeId: "employeeId", storeId: "storeId", openId: "openId" }, hrEmployees: { id: "id", storeId: "storeId" } },
}));
vi.mock("drizzle-orm", () => ({ and: vi.fn(), eq: vi.fn() }));

const { resolveOperationalAttribution } = await import("./operationalAttribution");

describe("operational HR attribution", () => {
  beforeEach(() => { mocks.queue.length = 0; vi.clearAllMocks(); mocks.select.mockImplementation(selectChain); });

  it("returns the linked employee only after a same-store employee lookup", async () => {
    mocks.queue.push([{ employeeId: "employee-1" }], [{ id: "employee-1" }]);
    await expect(resolveOperationalAttribution({ storeId: "store-a", userId: "user-a" }))
      .resolves.toEqual({ userId: "user-a", employeeId: "employee-1" });
  });

  it("keeps an unlinked or stale cross-store employee reference null", async () => {
    mocks.queue.push([{ employeeId: "employee-other" }], []);
    await expect(resolveOperationalAttribution({ storeId: "store-a", userId: "user-a" }))
      .resolves.toEqual({ userId: "user-a", employeeId: null });
  });
});
