import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rows: [] as unknown[],
  select: vi.fn(),
  eq: vi.fn((column: unknown, value: unknown) => ({ column, value })),
}));

vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return {
    router: t.router,
    publicProcedure: t.procedure,
    protectedProcedure: t.procedure,
    liveSessionProcedure: t.procedure,
    adminProcedure: t.procedure,
    middleware: t.middleware,
    clearPrincipalCache: vi.fn(),
  };
});

vi.mock("./db", () => ({
  db: { select: mocks.select, insert: vi.fn(), update: vi.fn(), transaction: vi.fn() },
  schema: {
    users: { openId: "openId" },
    userPermissions: { userId: "userId" },
    subscriptions: { storeId: "subscriptions.storeId", plan: "plan", status: "status", startDate: "startDate", endDate: "endDate" },
  },
  queryCache: { get: vi.fn(), set: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  metricsCollector: {},
}));

vi.mock("drizzle-orm", () => ({
  eq: mocks.eq,
  and: vi.fn(),
  desc: vi.fn(),
  sql: Object.assign(vi.fn(), { raw: vi.fn() }),
  inArray: vi.fn(),
  ne: vi.fn(),
}));

const { usersRouter } = await import("./usersRouter");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date("2026-12-09T09:23:45.678Z");

function context(role: string, storeId = "store-a") {
  return { req: {} as any, res: {} as any, user: { userId: `${role}-1`, storeId, role, name: role } };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  mocks.rows = [];
  mocks.select.mockImplementation(() => ({
    from: vi.fn(() => ({ where: vi.fn(async () => mocks.rows) })),
  }));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("users.trialStatus", () => {
  it("returns the server-computed countdown for the owner's own store only", async () => {
    const now = Date.now();
    mocks.rows = [{ plan: "trial", status: "active", startDate: new Date(now - 2 * DAY - HOUR), endDate: new Date(now + 5 * DAY - HOUR) }];

    const status = await usersRouter.createCaller(context("store_admin")).trialStatus();

    expect(status).toMatchObject({ totalDays: 7, daysRemaining: 5, dayNumber: 3, urgency: "calm" });
    expect(mocks.eq).toHaveBeenCalledWith("subscriptions.storeId", "store-a");
    expect(mocks.eq).not.toHaveBeenCalledWith("subscriptions.storeId", expect.not.stringMatching(/^store-a$/));
  });

  it("expires a new trial at exactly 72 hours while preserving a legacy 7-day row at that same timestamp", async () => {
    const startDate = new Date(NOW);
    const newTrial = { plan: "trial", status: "active", startDate, endDate: new Date(NOW.getTime() + 72 * HOUR) };
    const legacyTrial = { ...newTrial, endDate: new Date(NOW.getTime() + 7 * DAY) };
    const caller = usersRouter.createCaller(context("store_admin"));
    mocks.rows = [newTrial];
    await expect(caller.trialStatus()).resolves.toMatchObject({ totalDays: 3, daysRemaining: 3, hoursRemaining: 72, dayNumber: 1 });
    vi.setSystemTime(new Date(newTrial.endDate.getTime() - 1));
    await expect(caller.trialStatus()).resolves.toMatchObject({ totalDays: 3, hoursRemaining: 1, dayNumber: 3, urgency: "final" });
    vi.setSystemTime(newTrial.endDate);
    await expect(caller.trialStatus()).resolves.toBeNull();
    mocks.rows = [legacyTrial];
    await expect(caller.trialStatus()).resolves.toMatchObject({ totalDays: 7, daysRemaining: 4, hoursRemaining: 96, dayNumber: 4, endDate: legacyTrial.endDate });
    expect(legacyTrial.endDate.getTime() - legacyTrial.startDate.getTime()).toBe(7 * DAY);
  });

  it("returns null for a store on a paid plan", async () => {
    const now = Date.now();
    mocks.rows = [
      { plan: "trial", status: "active", startDate: new Date(now - DAY), endDate: new Date(now + 6 * DAY) },
      { plan: "pro", status: "active", startDate: new Date(now - HOUR), endDate: new Date(now + 30 * DAY) },
    ];
    await expect(usersRouter.createCaller(context("store_admin")).trialStatus()).resolves.toBeNull();
  });

  it("returns null for a paid plan even when a new 72-hour trial remains active", async () => {
    mocks.rows = [
      { plan: "trial", status: "active", startDate: NOW, endDate: new Date(NOW.getTime() + 72 * HOUR) },
      { plan: "pro", status: "active", startDate: NOW, endDate: new Date(NOW.getTime() + 30 * DAY) },
    ];
    await expect(usersRouter.createCaller(context("store_admin")).trialStatus()).resolves.toBeNull();
  });

  it("is not available to employees", async () => {
    await expect(usersRouter.createCaller(context("user")).trialStatus()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("never queries a store for the platform super admin or the default store", async () => {
    await expect(usersRouter.createCaller(context("admin")).trialStatus()).resolves.toBeNull();
    await expect(usersRouter.createCaller(context("store_admin", "default")).trialStatus()).resolves.toBeNull();
    expect(mocks.select).not.toHaveBeenCalled();
  });
});
