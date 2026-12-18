import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  execute: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  // Current parent lock read is separate from the historical pre-read fixture queue.
  chain.for = vi.fn(() => Promise.resolve([approvedPlan]));
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

function writeChain(fn: any): void {
  fn.mockImplementation(() => ({
    values: mocks.values.mockResolvedValue(undefined),
    set: mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) }),
  }));
}

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    execute: mocks.execute,
    transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update, execute: mocks.execute })),
  },
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn(), desc: vi.fn(), sql: Object.assign(vi.fn(), { join: vi.fn() }), and: vi.fn(), gte: vi.fn(), lte: vi.fn(), like: vi.fn(), count: vi.fn(), sum: vi.fn(), inArray: vi.fn(), isNull: vi.fn(),
}));
vi.mock("./agentSubscriptionPlans", () => ({ quoteApprovedAgentSubscription: vi.fn() }));

const { superAdminRouter } = await import("./superAdminRouter");

const adminContext = {
  req: {} as any,
  res: {} as any,
  user: { userId: "platform-admin", storeId: "platform", role: "admin" as const, name: "مدير النظام" },
};

const approvedPlan = {
  id: "plan-basic", planKey: "basic", name: "الخطة الأساسية", status: "approved", annualAmountIQD: 300_000,
  maxUsers: 5, maxProducts: 1_000, maxMonthlySales: 5_000, storageQuotaMB: 500,
  effectiveFrom: new Date("2026-01-01T00:00:00Z"), effectiveUntil: null, approvedBy: "platform-admin", approvedAt: new Date(), createdBy: "seed", createdAt: new Date(), updatedAt: new Date(),
};

describe("subscription plan governance callers", () => {
  beforeEach(() => {
    mocks.queue.length = 0;
    vi.clearAllMocks();
    delete process.env.XM_VERSIONED_PLAN_APPROVAL_V2;
    // Original schema, all companion tables absent. The guard must query metadata.
    mocks.execute.mockResolvedValue([[], []]);
    mocks.select.mockImplementation(selectChain);
    writeChain(mocks.insert);
    writeChain(mocks.update);
  });

  it("records a proposal without mutating the current approved plan", async () => {
    mocks.queue.push([approvedPlan]);
    const caller = superAdminRouter.createCaller(adminContext as any);
    await expect(caller.proposeSubscriptionPlanUpdate({
      planId: approvedPlan.id, name: "الخطة الأساسية المحدّثة", annualAmountIQD: 360_000, maxUsers: 6,
      maxProducts: 1_500, maxMonthlySales: 6_000, storageQuotaMB: 750, reason: "تحديث سنوي موثق",
    })).resolves.toEqual({ success: true, status: "draft" });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.insert).toHaveBeenCalledTimes(2);
  });

  it("approves a recorded proposal by revision identifier and applies its audited values", async () => {
    const snapshot = JSON.stringify({
      planKey: "basic", name: "الخطة الأساسية المحدّثة", annualAmountIQD: 360_000, maxUsers: 6,
      maxProducts: 1_500, maxMonthlySales: 6_000, storageQuotaMB: 750,
    });
    mocks.queue.push([{ id: "proposal-1", planId: approvedPlan.id, action: "proposed", snapshot }], [approvedPlan]);
    const caller = superAdminRouter.createCaller(adminContext as any);
    await expect(caller.approveSubscriptionPlan({ revisionId: "proposal-1", reason: "اعتماد إداري موثق" }))
      .resolves.toEqual({ success: true, status: "approved" });
    expect(mocks.update).toHaveBeenCalledTimes(2);
    expect(mocks.insert).toHaveBeenCalledTimes(2);
  });

  it("retires a plan only through a documented super-admin action", async () => {
    mocks.queue.push([approvedPlan]);
    const caller = superAdminRouter.createCaller(adminContext as any);
    await expect(caller.retireSubscriptionPlan({ planId: approvedPlan.id, reason: "إيقاف الخطة لأسباب تشغيلية" }))
      .resolves.toEqual({ success: true, status: "retired" });
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.insert).toHaveBeenCalledTimes(2);
  });

  it("refuses to approve a proposal already marked as processed", async () => {
    mocks.queue.push([{ id: "proposal-1", planId: approvedPlan.id, action: "proposed", processedAt: new Date(), snapshot: "{}" }]);
    const caller = superAdminRouter.createCaller(adminContext as any);
    await expect(caller.approveSubscriptionPlan({ revisionId: "proposal-1", reason: "محاولة اعتماد ثانية" }))
      .rejects.toThrow("تمت معالجته");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects extra caller-controlled sale amounts before any database write", async () => {
    const caller = superAdminRouter.createCaller(adminContext as any);
    await expect(caller.createSubscription({ storeId: "store-1", plan: "basic", months: 12, saleAmount: 1 } as any))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
