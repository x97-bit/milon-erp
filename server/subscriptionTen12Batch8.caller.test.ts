import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  inserted: [] as Array<{ table: string; values: any }>,
  invalidated: [] as string[],
  quote: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}
const insert = (table: any) => ({ values: async (values: any) => { mocks.inserted.push({ table: String(table?.__name ?? table), values }); } });
const update = () => ({ set: () => ({ where: async () => undefined }) });

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert,
    update,
    transaction: vi.fn(async (cb: any) => cb({ select: mocks.select, insert, update })),
  },
  schema: {},
  queryCache: { invalidate: async (key: string) => { mocks.invalidated.push(key); } },
}));
vi.mock("./auth", () => ({
  generateToken: vi.fn(), setSessionCookie: vi.fn(), checkLoginRateLimit: vi.fn(), resetLoginRateLimit: vi.fn(), logAuditEvent: vi.fn(),
  verifyToken: vi.fn(() => ({ userId: "agent-1", name: "agent", storeId: "agent-test", role: "agent" })), getRealClientIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("./agentSubscriptionPlans", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./agentSubscriptionPlans")>();
  return { ...actual, quoteApprovedAgentSubscription: mocks.quote };
});

const { agentRouter } = await import("./agentRouter");
const { pickEffectiveSubscription, renewalStartDate, isLiveSubscription } = await import("./subscriptionEffective");

const quote = { id: "plan-basic", key: "basic" as const, nameAr: "basic", annualPriceIQD: 300_000, maxUsers: 5, maxProducts: 1_000, maxMonthlySales: 5_000, storageQuotaMB: 1_024, amountIQD: 25_000 };
const agentContext = { req: { cookies: { "milon-agent-session": "agent-token" }, headers: {} } as any, res: {} as any };
const agentRow = { id: "agent-1", name: "agent", commissionType: "fixed", fixedCommission: "1000", commissionRate: "0" };
const commissionRow = { agentId: "agent-1", storeId: "store-1", storeName: "store" };

const DAY = 86_400_000;
const NOW = new Date("2026-06-15T12:00:00Z");
const sub = (over: Record<string, unknown>) => ({ id: "s", status: "active", startDate: new Date(NOW.getTime() - 60 * DAY), endDate: new Date(NOW.getTime() + 10 * DAY), createdAt: new Date(NOW.getTime() - 60 * DAY), ...over });

beforeEach(() => {
  mocks.queue.length = 0; mocks.inserted.length = 0; mocks.invalidated.length = 0;
  mocks.select.mockReset(); mocks.select.mockImplementation(selectChain);
  mocks.quote.mockReset(); mocks.quote.mockResolvedValue(quote);
});

describe("TEN-12: one authoritative subscription row per store", () => {
  it("prefers the live renewal over an older expired row, whatever order the rows come back in", () => {
    const expired = sub({ id: "old", status: "expired", endDate: new Date(NOW.getTime() - 5 * DAY) });
    const renewed = sub({ id: "new", endDate: new Date(NOW.getTime() + 30 * DAY), createdAt: new Date(NOW.getTime() - DAY) });
    expect(pickEffectiveSubscription([expired, renewed], NOW)?.id).toBe("new");
    expect(pickEffectiveSubscription([renewed, expired], NOW)?.id).toBe("new");
  });
  it("treats an active row whose end date has passed as not live, and still reports the newest closed row", () => {
    const a = sub({ id: "a", endDate: new Date(NOW.getTime() - 20 * DAY) });
    const b = sub({ id: "b", endDate: new Date(NOW.getTime() - 2 * DAY) });
    expect(isLiveSubscription(a, NOW)).toBe(false);
    expect(pickEffectiveSubscription([a, b], NOW)?.id).toBe("b");
  });
  it("lets the live row that ends last win and treats an open-ended active row as live", () => {
    const short = sub({ id: "short", endDate: new Date(NOW.getTime() + 2 * DAY) });
    const long = sub({ id: "long", endDate: new Date(NOW.getTime() + 40 * DAY) });
    const open = sub({ id: "open", endDate: null });
    expect(pickEffectiveSubscription([short, long], NOW)?.id).toBe("long");
    expect(pickEffectiveSubscription([short, long, open], NOW)?.id).toBe("open");
  });
  it("keeps a freeze made after the last renewal in force", () => {
    const renewed = sub({ id: "renewed", endDate: new Date(NOW.getTime() + 30 * DAY), createdAt: new Date(NOW.getTime() - 10 * DAY), updatedAt: new Date(NOW.getTime() - 10 * DAY) });
    const frozen = sub({ id: "frozen", status: "suspended", endDate: new Date(NOW.getTime() + 30 * DAY), createdAt: new Date(NOW.getTime() - 50 * DAY), updatedAt: new Date(NOW.getTime() - DAY) });
    expect(pickEffectiveSubscription([renewed, frozen], NOW)?.id).toBe("frozen");
  });
  it("starts a renewal at the end of the live period, or now when the store has lapsed", () => {
    const live = sub({ endDate: new Date(NOW.getTime() + 10 * DAY) });
    expect(renewalStartDate(live, NOW).getTime()).toBe(NOW.getTime() + 10 * DAY);
    expect(renewalStartDate(sub({ status: "expired", endDate: new Date(NOW.getTime() - DAY) }), NOW).getTime()).toBe(NOW.getTime());
    expect(renewalStartDate(undefined, NOW).getTime()).toBe(NOW.getTime());
  });

  it("agent renewal extends from the current end date instead of restarting from today, and drops the access cache", async () => {
    const end = new Date(Date.now() + 10 * DAY);
    mocks.queue.push([commissionRow], [agentRow], [sub({ id: "cur", endDate: end, updatedAt: new Date() })]);
    const result = await agentRouter.createCaller(agentContext).renewSubscription({ storeId: "store-1", plan: "basic", months: 1 });
    const subInsert = mocks.inserted.find((i) => i.values?.plan === "basic");
    expect(subInsert).toBeTruthy();
    expect(new Date(subInsert!.values.startDate).getTime()).toBe(end.getTime());
    expect(new Date(subInsert!.values.endDate).getTime()).toBeGreaterThan(end.getTime() + 27 * DAY);
    expect(new Date(result.newEndDate).getTime()).toBe(new Date(subInsert!.values.endDate).getTime());
    expect(mocks.invalidated).toContain("sub:store-1");
  });
  it("agent renewal of a lapsed store starts today", async () => {
    mocks.queue.push([commissionRow], [agentRow], [sub({ status: "expired", endDate: new Date(Date.now() - 30 * DAY) })]);
    const before = Date.now();
    await agentRouter.createCaller(agentContext).renewSubscription({ storeId: "store-1", plan: "basic", months: 1 });
    const subInsert = mocks.inserted.find((i) => i.values?.plan === "basic")!;
    const start = new Date(subInsert.values.startDate).getTime();
    expect(start).toBeGreaterThanOrEqual(before);
    expect(start).toBeLessThan(before + 5_000);
    expect(mocks.invalidated).toContain("sub:store-1");
  });
  it("agent renewal refuses a store the administrator suspended or cancelled", async () => {
    mocks.queue.push([commissionRow], [agentRow], [sub({ status: "suspended", updatedAt: new Date() })]);
    await expect(agentRouter.createCaller(agentContext).renewSubscription({ storeId: "store-1", plan: "basic", months: 1 }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.inserted).toHaveLength(0);
  });

  it("every access check goes through the same picker (static)", () => {
    const root = path.resolve(import.meta.dirname);
    const read = (f: string) => readFileSync(path.join(root, f), "utf8");
    expect(read("trpc.ts")).toContain("pickEffectiveSubscription");
    expect(read("usersRouter.ts")).toContain("pickEffectiveSubscription");
  });
});
