import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const databaseMocks = vi.hoisted(() => {
  const state = {
    selectRows: [] as unknown[],
    insertedValues: [] as unknown[],
    failInsertAt: 0,
    failDuplicateAt: 0,
  };

  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.limit = vi.fn(async () => state.selectRows);

  const values = vi.fn(async (value: unknown) => {
    state.insertedValues.push(value);
    if (state.failDuplicateAt === state.insertedValues.length) {
      throw Object.assign(new Error("duplicate key"), { code: "ER_DUP_ENTRY" });
    }
    if (state.failInsertAt === state.insertedValues.length) {
      throw new Error("forced insert failure");
    }
    return [{ insertId: 1 }];
  });

  const tx = {
    select: vi.fn(() => chain),
    insert: vi.fn((_table: unknown) => ({ values })),
  };

  const db = {
    transaction: vi.fn(async (callback: (executor: typeof tx) => unknown) => callback(tx)),
    select: vi.fn(() => chain),
    insert: vi.fn(() => ({ values })),
    update: vi.fn(() => ({ set: vi.fn(() => chain) })),
  };

  return { state, chain, values, tx, db };
});

vi.mock("./db", () => ({
  db: databaseMocks.db,
  schema: {
    users: { openId: "openId", username: "username", email: "email" },
    stores: {},
    storeMembers: {},
    subscriptions: {},
    trialRegistrations: {},
    auditLog: {},
    agents: { referralCode: "referralCode" },
    agentCommissions: {},
  },
}));

vi.mock("nanoid", () => ({
  nanoid: (size?: number) => `test_${"x".repeat(size || 12)}`,
}));

vi.mock("bcryptjs", () => ({
  default: {
    hash: vi.fn().mockResolvedValue("$2a$12$hashedpassword"),
    compare: vi.fn().mockResolvedValue(true),
  },
}));

const authMocks = vi.hoisted(() => ({
  generateToken: vi.fn((_payload: Record<string, unknown>) => "signed-trial-session"),
  credentialVersion: vi.fn((hash: string | null | undefined) => (hash ? `cv:${hash}` : undefined)),
}));

vi.mock("./auth", () => ({
  generateToken: authMocks.generateToken,
  credentialVersion: authMocks.credentialVersion,
  getRealClientIp: vi.fn(() => "127.0.0.1"),
  setSessionCookie: vi.fn((res: any, token: string) => {
    res.cookie("milon_session", token, { httpOnly: true, sameSite: "strict", path: "/" });
  }),
}));

vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));

let contextSequence = 0;
function createTrialContext() {
  contextSequence += 1;
  const cookie = vi.fn();
  const ip = `203.0.113.${contextSequence}`;
  return {
    ctx: {
      req: {
        headers: { "user-agent": "vitest", "cf-connecting-ip": ip },
        socket: { remoteAddress: ip },
      },
      res: { cookie },
      user: null,
    } as any,
    cookie,
  };
}

const validRegistration = {
  fullName: "مصطفى أحمد",
  email: "owner@example.com",
  password: "securepass123",
  confirmPassword: "securepass123",
  storeName: "متجر ميلون التجريبي",
  phone: "07701234567",
  city: "بغداد",
};

const registrationTime = new Date("2026-12-09T09:23:45.678Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(registrationTime);
  // No notification credentials or real network calls are needed for registration tests.
  vi.stubEnv("BUILT_IN_FORGE_API_URL", "");
  vi.stubEnv("BUILT_IN_FORGE_API_KEY", "");
  vi.clearAllMocks();
  databaseMocks.state.selectRows = [];
  databaseMocks.state.insertedValues = [];
  databaseMocks.state.failInsertAt = 0;
  databaseMocks.state.failDuplicateAt = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("Trial Registration System", () => {
  describe("Input Validation", () => {
    it("requires valid identity, email, password confirmation, store, and phone", async () => {
      const { trialRouter } = await import("./trialRouter");
      const caller = trialRouter.createCaller(createTrialContext().ctx);

      await expect(caller.register({ ...validRegistration, email: "not-an-email" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(caller.register({ ...validRegistration, password: "short1", confirmPassword: "short1" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(caller.register({ ...validRegistration, password: "onlyletters", confirmPassword: "onlyletters" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(caller.register({ ...validRegistration, confirmPassword: "different123" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(caller.register({ ...validRegistration, phone: "0770" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(caller.register({ ...validRegistration, fullName: "<script>alert(1)</script>" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    it("normalizes email and Arabic phone digits before persistence", async () => {
      const { trialRouter } = await import("./trialRouter");
      const caller = trialRouter.createCaller(createTrialContext().ctx);
      const result = await caller.register({
        ...validRegistration,
        email: " OWNER@Example.COM ",
        phone: "٠٧٧٠ ١٢٣ ٤٥٦٧",
      });

      expect(result.username).toBe("owner@example.com");
      expect(databaseMocks.state.insertedValues).toEqual(expect.arrayContaining([
        expect.objectContaining({ username: "owner@example.com", email: "owner@example.com" }),
        expect.objectContaining({ phone: "07701234567" }),
      ]));
    });

    it("keeps legacy username-shaped clients working during the rollout", async () => {
      const { trialRouter } = await import("./trialRouter");
      const caller = trialRouter.createCaller(createTrialContext().ctx);
      const result = await caller.register({
        ...validRegistration,
        email: "",
        username: "Legacy_Trial_User",
      });

      expect(result.username).toBe("legacy_trial_user");
      expect(databaseMocks.state.insertedValues).toEqual(expect.arrayContaining([
        expect.objectContaining({ username: "legacy_trial_user", email: null }),
      ]));
    });
  });

  describe("Atomic provisioning", () => {
    it.each([
      { client: "email", input: validRegistration, username: "owner@example.com" },
      { client: "legacy username", input: { ...validRegistration, email: "", username: "Legacy_Trial_User" }, username: "legacy_trial_user" },
    ])("creates an atomic 72-hour trial and session for a new $client registration", async ({ input, username }) => {
      const { trialRouter } = await import("./trialRouter");
      const { schema } = await import("./db");
      const { ctx, cookie } = createTrialContext();
      const caller = trialRouter.createCaller(ctx);

      const result = await caller.register(input);
      const expectedEnd = new Date(registrationTime.getTime() + 72 * 60 * 60 * 1000);
      const writes = new Map(databaseMocks.tx.insert.mock.calls.map(([table], index) => [
        table, databaseMocks.state.insertedValues[index] as Record<string, any>,
      ]));
      const store = writes.get(schema.stores)!;
      const owner = writes.get(schema.users)!;
      const membership = writes.get(schema.storeMembers)!;
      const subscription = writes.get(schema.subscriptions)!;
      const trial = writes.get(schema.trialRegistrations)!;
      const audit = writes.get(schema.auditLog)!;

      expect(result.success).toBe(true);
      expect(result.user.role).toBe("store_admin");
      expect(result.user.username).toBe(username);
      expect(result.trialEndDate).toBe(expectedEnd.toISOString());
      expect(databaseMocks.db.transaction).toHaveBeenCalledTimes(1);
      expect(databaseMocks.state.insertedValues).toHaveLength(6);
      expect(databaseMocks.tx.insert.mock.calls.map(([table]) => table)).toEqual([
        schema.stores, schema.users, schema.storeMembers, schema.subscriptions, schema.trialRegistrations, schema.auditLog,
      ]);
      expect(store).toMatchObject({ id: result.user.storeId, ownerOpenId: result.user.openId, createdAt: registrationTime, updatedAt: registrationTime });
      expect(owner).toMatchObject({ openId: result.user.openId, storeId: store.id, username, role: "store_admin", createdAt: registrationTime, updatedAt: registrationTime, lastSignedIn: registrationTime, lastLogin: registrationTime });
      expect(membership).toMatchObject({ storeId: store.id, userOpenId: owner.openId, role: "owner", joinedAt: registrationTime });
      expect(subscription).toMatchObject({ storeId: store.id, plan: "trial", status: "active", startDate: registrationTime, endDate: expectedEnd, notes: "3-day free trial", createdAt: registrationTime });
      expect(trial).toMatchObject({ convertedStoreId: store.id, status: "active", trialStartDate: registrationTime, trialEndDate: expectedEnd });
      expect(subscription.endDate.getTime() - subscription.startDate.getTime()).toBe(72 * 60 * 60 * 1000);
      expect(trial.trialStartDate).toBe(subscription.startDate);
      expect(trial.trialEndDate).toBe(subscription.endDate);
      expect(audit).toMatchObject({ storeId: store.id, userId: owner.openId, resourceId: trial.id, createdAt: registrationTime });
      expect(JSON.parse(audit.details)).toEqual({ plan: "trial", trialDays: 3 });
      // The signup writer only inserts new records; it never backfills existing dates.
      expect(databaseMocks.db.update).not.toHaveBeenCalled();
      expect(databaseMocks.db.insert).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      expect(cookie).toHaveBeenCalledWith(
        "milon_session",
        "signed-trial-session",
        expect.objectContaining({ httpOnly: true }),
      );
      // The session is bound to the stored password hash (live check refuses unbound tokens).
      expect(owner?.password).toMatch(/^\$2[aby]\$/);
      expect(authMocks.generateToken).toHaveBeenLastCalledWith(expect.objectContaining({
        role: "store_admin",
        credentialVersion: `cv:${owner.password}`,
      }));
    });

    it("rejects a duplicate email without writes or a session", async () => {
      databaseMocks.state.selectRows = [{ openId: "existing-user" }];
      const { trialRouter } = await import("./trialRouter");
      const { ctx, cookie } = createTrialContext();
      const caller = trialRouter.createCaller(ctx);

      await expect(caller.register(validRegistration)).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining("البريد الإلكتروني"),
      });
      expect(databaseMocks.state.insertedValues).toHaveLength(0);
      expect(cookie).not.toHaveBeenCalled();
    });

    it("does not issue a session when any insert in the transaction fails", async () => {
      databaseMocks.state.failInsertAt = 4;
      const { trialRouter } = await import("./trialRouter");
      const { ctx, cookie } = createTrialContext();
      const caller = trialRouter.createCaller(ctx);

      await expect(caller.register({ ...validRegistration, email: "rollback@example.com" }))
        .rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect(cookie).not.toHaveBeenCalled();
    });

    it("maps a concurrent email uniqueness race to a conflict without issuing a session", async () => {
      databaseMocks.state.failDuplicateAt = 2;
      const { trialRouter } = await import("./trialRouter");
      const { ctx, cookie } = createTrialContext();
      const caller = trialRouter.createCaller(ctx);

      await expect(caller.register({ ...validRegistration, email: "race@example.com" }))
        .rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("البريد الإلكتروني") });
      expect(cookie).not.toHaveBeenCalled();
    });
  });
});
