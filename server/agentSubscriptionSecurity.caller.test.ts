import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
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

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update })),
  },
  schema: {},
}));
vi.mock("./auth", () => ({
  generateToken: vi.fn(), setSessionCookie: vi.fn(), checkLoginRateLimit: vi.fn(), resetLoginRateLimit: vi.fn(), logAuditEvent: vi.fn(),
  verifyToken: vi.fn(() => ({ userId: "agent-1", name: "وكيل الاختبار", storeId: "agent-test", role: "agent" })), getRealClientIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("./agentSubscriptionPlans", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./agentSubscriptionPlans")>();
  return { ...actual, quoteApprovedAgentSubscription: mocks.quote };
});

const { agentRouter } = await import("./agentRouter");

const quote = { id: "plan-basic", key: "basic" as const, nameAr: "الخطة الأساسية", annualPriceIQD: 300_000, maxUsers: 5, maxProducts: 1_000, maxMonthlySales: 5_000, storageQuotaMB: 500, months: 12, amountIQD: 300_000 };
const agentContext = { req: { cookies: { "milon-agent-session": "agent-token" }, headers: {} } as any, res: {} as any };

describe("agent subscription security callers", () => {
  beforeEach(() => {
    mocks.queue.length = 0;
    vi.clearAllMocks();
    mocks.select.mockImplementation(selectChain);
    mocks.quote.mockResolvedValue(quote);
  });

  it("rejects a caller-supplied sale amount on new-store creation before database work", async () => {
    const caller = agentRouter.createCaller(agentContext);
    await expect(caller.createStore({ storeName: "متجر", ownerName: "مالك", phone: "07700000000", username: "owner", password: "secret123", plan: "basic", saleAmount: 1 } as any))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("rejects a caller-supplied sale amount on renewal before database work", async () => {
    const caller = agentRouter.createCaller(agentContext);
    await expect(caller.renewSubscription({ storeId: "store-1", plan: "basic", months: 3, saleAmount: 1 } as any))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("blocks new-store creation when the persisted agent commission exceeds the approved quote", async () => {
    mocks.queue.push([{ id: "agent-1", name: "وكيل", maxStores: null, commissionType: "fixed", fixedCommission: "300001", commissionRate: "0" }], []);
    const caller = agentRouter.createCaller(agentContext);
    await expect(caller.createStore({ storeName: "متجر", ownerName: "مالك", phone: "07700000000", username: "owner", password: "secret123", plan: "basic" }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("blocks renewal when the persisted agent commission exceeds the approved quote", async () => {
    mocks.queue.push([{ agentId: "agent-1", storeId: "store-1", storeName: "متجر" }], [{ id: "agent-1", name: "وكيل", commissionType: "percentage", fixedCommission: null, commissionRate: "101" }]);
    const caller = agentRouter.createCaller(agentContext);
    await expect(caller.renewSubscription({ storeId: "store-1", plan: "basic", months: 12 }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});
