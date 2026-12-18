// Batch 8 TEN-05: the public game must authenticate the customer, not only the store.
// Pure capability tests + the real publicGameRouter and the issuing procedure against in-memory mocks.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initTRPC } from "@trpc/server";

const h = vi.hoisted(() => ({
  queue: [] as any[][],
  writes: [] as Array<{ kind: string; table: any; data?: any }>,
}));

vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const select = () => {
    const c: any = {};
    for (const n of ["limit", "orderBy", "offset", "innerJoin", "leftJoin", "groupBy", "from", "where", "for"]) c[n] = () => c;
    c.then = (res: any, rej: any) => Promise.resolve(h.queue.shift() || []).then(res, rej);
    return c;
  };
  const tx: any = {
    select,
    execute: async () => [[]],
    insert: (table: any) => ({ values: async (data: any) => { h.writes.push({ kind: "insert", table, data }); return { affectedRows: 1 }; } }),
    update: (table: any) => ({ set: (data: any) => ({ where: async () => { h.writes.push({ kind: "update", table, data }); return { affectedRows: 1 }; } }) }),
  };
  return { schema, db: { ...tx, transaction: async (fn: any) => fn(tx) } };
});
vi.mock("./trpc", () => {
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, publicProcedure: t.procedure, middleware: t.middleware };
});
vi.mock("./middleware/trpcRateLimit", () => ({
  publicCapabilityRateLimit: async ({ next }: any) => next(),
  spinRateLimit: async ({ next }: any) => next(),
  spinCustomerRateLimit: async ({ next }: any) => next(),
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));

const cap = await import("./publicGameCapability");
const { publicGameRouter } = await import("./publicGameRouter");
const { loyaltyRouter } = await import("./loyaltyRouter");

const SECRET_ENV = { JWT_SECRET: "synthetic-test-secret-not-real" } as NodeJS.ProcessEnv;
const TOKEN = "t".repeat(32);
const settings = { storeId: "store-a", userId: "owner-a", isActive: true, gameEnabled: true, gameToken: TOKEN, spinLimitPerDay: 1 };

beforeEach(() => { h.queue.length = 0; h.writes.length = 0; });
afterEach(() => { delete process.env.PUBLIC_GAME_REQUIRE_CUSTOMER_CAPABILITY; delete process.env.JWT_SECRET; });

describe("TEN-05: capability primitives", () => {
  const now = 1_800_000_000_000;
  it("verifies a capability only for the exact store and phone it was issued for", () => {
    const c = cap.signCustomerCapability({ storeId: "store-a", phone: "07700000000", now }, SECRET_ENV);
    expect(cap.verifyCustomerCapability(c, "store-a", "07700000000", now + 1000, SECRET_ENV)).toBe(true);
    expect(cap.verifyCustomerCapability(c, "store-a", "07700000001", now + 1000, SECRET_ENV)).toBe(false);
    expect(cap.verifyCustomerCapability(c, "store-b", "07700000000", now + 1000, SECRET_ENV)).toBe(false);
  });
  it("expires, rejects tampering, and fails closed without a signing secret", () => {
    const c = cap.signCustomerCapability({ storeId: "store-a", phone: "07700000000", ttlMs: 3_600_000, now }, SECRET_ENV);
    expect(cap.verifyCustomerCapability(c, "store-a", "07700000000", now + 3_600_001 + 1000, SECRET_ENV)).toBe(false);
    const [exp, mac] = c.split(".");
    expect(cap.verifyCustomerCapability(`${Number(exp) + 100000}.${mac}`, "store-a", "07700000000", now, SECRET_ENV)).toBe(false);
    expect(cap.verifyCustomerCapability(c, "store-a", "07700000000", now, {} as NodeJS.ProcessEnv)).toBe(false);
    for (const bad of ["", "x", ".", "123.", "abc.def", undefined, null, "9".repeat(300)]) {
      expect(cap.verifyCustomerCapability(bad as any, "store-a", "07700000000", now, SECRET_ENV)).toBe(false);
    }
  });
  it("another secret cannot forge a capability", () => {
    const forged = cap.signCustomerCapability({ storeId: "store-a", phone: "07700000000", now }, { JWT_SECRET: "other" } as any);
    expect(cap.verifyCustomerCapability(forged, "store-a", "07700000000", now, SECRET_ENV)).toBe(false);
  });
  it("is not enforced unless the flag is on, and enforced when it is", () => {
    expect(cap.customerCapabilitySatisfied(undefined, "store-a", "07700000000", SECRET_ENV)).toBe(true);
    const on = { ...SECRET_ENV, PUBLIC_GAME_REQUIRE_CUSTOMER_CAPABILITY: "1" } as NodeJS.ProcessEnv;
    expect(cap.customerCapabilitySatisfied(undefined, "store-a", "07700000000", on)).toBe(false);
  });
});

describe("TEN-05: public procedures require the customer capability when enforcement is on", () => {
  const publicCaller = publicGameRouter.createCaller({ req: {}, res: {} } as any);
  const phone = "07700000000";
  const withEnforcement = () => { process.env.JWT_SECRET = SECRET_ENV.JWT_SECRET; process.env.PUBLIC_GAME_REQUIRE_CUSTOMER_CAPABILITY = "1"; };

  it("verifyCustomer, getRemainingSpins, spin, getActiveRaffles and prediction calls refuse a phone-only request", async () => {
    withEnforcement();
    const calls: Array<() => Promise<unknown>> = [
      () => publicCaller.verifyCustomer({ token: TOKEN, phone }),
      () => publicCaller.getRemainingSpins({ token: TOKEN, phone }),
      () => publicCaller.spin({ token: TOKEN, phone }),
      () => publicCaller.getActiveRaffles({ token: TOKEN, phone }),
      () => publicCaller.submitPrediction({ token: TOKEN, contestId: 1, phone, selectedOption: "A" }),
      () => publicCaller.getMyPrediction({ token: TOKEN, contestId: 1, phone }),
    ];
    for (const call of calls) {
      h.queue.length = 0; h.queue.push([settings]);
      await expect(call()).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(h.writes).toEqual([]);
  });

  it("a capability issued for another phone is refused for a spin and writes nothing", async () => {
    withEnforcement();
    const other = cap.signCustomerCapability({ storeId: "store-a", phone: "07711111111" });
    h.queue.push([settings]);
    await expect(publicCaller.spin({ token: TOKEN, phone, capability: other })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.writes).toEqual([]);
  });

  it("the matching capability passes the check (verifyCustomer reaches the customer lookup)", async () => {
    withEnforcement();
    const mine = cap.signCustomerCapability({ storeId: "store-a", phone });
    h.queue.push([settings], [{ id: 5 }]);
    await expect(publicCaller.verifyCustomer({ token: TOKEN, phone, capability: mine })).resolves.toEqual({ verified: true });
  });

  it("without the flag behaviour is unchanged (a phone-only verify still works)", async () => {
    h.queue.push([settings], [{ id: 5 }]);
    await expect(publicCaller.verifyCustomer({ token: TOKEN, phone })).resolves.toEqual({ verified: true });
  });
});

describe("TEN-05: issuing a customer link", () => {
  const owner = loyaltyRouter.createCaller({ req: {}, res: {}, user: { userId: "owner-a", storeId: "store-a", role: "store_admin", name: "O" } } as any);
  it("issues a capability for an existing customer of the store only", async () => {
    process.env.JWT_SECRET = SECRET_ENV.JWT_SECRET;
    h.queue.push([{ gameToken: TOKEN, gameEnabled: true }], [{ id: 9 }]);
    const out = await owner.settings.issueCustomerLink({ phone: "0770 000 0000", ttlHours: 24 });
    expect(out.token).toBe(TOKEN);
    expect(cap.verifyCustomerCapability(out.capability, "store-a", "07700000000")).toBe(true);
    expect(cap.verifyCustomerCapability(out.capability, "store-b", "07700000000")).toBe(false);
  });
  it("refuses a phone that is not a customer of the store, and a disabled game", async () => {
    process.env.JWT_SECRET = SECRET_ENV.JWT_SECRET;
    h.queue.push([{ gameToken: TOKEN, gameEnabled: true }], []);
    await expect(owner.settings.issueCustomerLink({ phone: "07799999999" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    h.queue.push([{ gameToken: null, gameEnabled: false }]);
    await expect(owner.settings.issueCustomerLink({ phone: "07700000000" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});
