import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";

const enabled = process.env.RUN_LOCAL_MAINTENANCE_DETAIL_TEST === "1";
if (enabled) {
  const url = new URL(assertDatabaseIntegrationEnvironment());
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "3307" ||
    url.pathname !== "/milon_maintenance_detail_20261031_test" ||
    url.username !== "milon_maintenance_detail_runner"
  ) {
    throw new Error(
      "Maintenance detail integration accepts only its designated local synthetic MySQL database."
    );
  }
}

// Redis is optional infrastructure; all assertions below use the real MySQL DB.
vi.mock("./infrastructure/redis", () => ({
  getRedis: () => {
    throw new Error("Synthetic maintenance detail lab has no Redis");
  },
}));

describe.skipIf(!enabled)("external maintenance getById — real isolated MySQL", () => {
  let db: any, schema: any, pool: any, appRouter: any, clearPermissionsCache: any;
  const suffix = randomUUID().slice(0, 8);
  const storeA = `mdd-a-${suffix}`;
  const storeB = `mdd-b-${suffix}`;
  const ownerA = `mdd-owner-a-${suffix}`;
  const ownerB = `mdd-owner-b-${suffix}`;
  const deniedUser = `mdd-denied-${suffix}`;
  const simpleId = `mdd-simple-${suffix}`;
  const legacyId = `mdd-legacy-${suffix}`;
  const foreignId = `mdd-foreign-${suffix}`;
  const fixtureStores = [storeA, storeB];
  const fixtureUsers = [ownerA, ownerB, deniedUser];

  const context = (user: any = {
    userId: ownerA,
    storeId: storeA,
    role: "store_admin",
    name: "Synthetic detail owner",
  }) => ({
    req: { socket: { remoteAddress: "127.0.0.1" } },
    res: {},
    user,
  });
  const caller = (user?: any) => appRouter.createCaller(context(user));
  const ownRecord = (id: string) =>
    db.select().from(schema.externalMaintenance).where(and(
      eq(schema.externalMaintenance.id, id),
      eq(schema.externalMaintenance.storeId, storeA)
    )).limit(1);
  const snapshot = async () => {
    const rows = await Promise.all([
      db.select().from(schema.stores).where(inArray(schema.stores.id, fixtureStores)).orderBy(schema.stores.id),
      db.select().from(schema.users).where(inArray(schema.users.openId, fixtureUsers)).orderBy(schema.users.openId),
      db.select().from(schema.userPermissions).where(eq(schema.userPermissions.userId, deniedUser)).orderBy(schema.userPermissions.id),
      db.select().from(schema.externalMaintenance).where(inArray(schema.externalMaintenance.storeId, fixtureStores)).orderBy(schema.externalMaintenance.id),
      db.select().from(schema.maintenanceEvents).where(inArray(schema.maintenanceEvents.storeId, fixtureStores)).orderBy(schema.maintenanceEvents.id),
    ]);
    return {
      counts: rows.map(table => table.length),
      hash: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
    };
  };

  beforeAll(async () => {
    // These imports are deliberately after the database-location safety gate.
    ({ db, schema, pool } = await import("./db"));
    ({ appRouter } = await import("./routers"));
    ({ clearPermissionsCache } = await import("./permissionMiddleware"));

    expect(appRouter._def.procedures["externalMaintenance.getById"]._def.type)
      .toBe("query");
    await db.insert(schema.stores).values([
      { id: storeA, name: "Synthetic detail A", slug: storeA, ownerOpenId: ownerA },
      { id: storeB, name: "Synthetic detail B", slug: storeB, ownerOpenId: ownerB },
    ]);
    await db.insert(schema.users).values([
      { openId: ownerA, storeId: storeA, name: "Synthetic owner A", displayName: "Synthetic owner A", role: "owner", isActive: true },
      { openId: ownerB, storeId: storeB, name: "Synthetic owner B", displayName: "Synthetic owner B", role: "owner", isActive: true },
      { openId: deniedUser, storeId: storeA, name: "Synthetic denied", displayName: "Synthetic denied", role: "user", isActive: true },
    ]);
    await db.insert(schema.userPermissions).values({
      id: `mdd-perm-${suffix}`,
      userId: deniedUser,
      maintenanceView: false,
    });
    await db.insert(schema.externalMaintenance).values([
      {
        id: simpleId,
        storeId: storeA,
        customerName: "زبون بسيط صناعي",
        customerPhone: "07700000001",
        deviceModel: "Synthetic Simple X",
        deviceColor: "blue",
        deviceImei: "SIMPLE-IMEI-001",
        issueDescription: "Synthetic full-field simple repair",
        intakeScreenCondition: "scratched",
        intakeBodyCondition: "good",
        intakePowersOn: true,
        intakeLiquidDamage: false,
        intakeAccessories: '["case","charger"]',
        intakeNotes: "Synthetic intake notes",
        privacyAcknowledged: true,
        backupConfirmed: true,
        simRemovedConfirmed: true,
        repairModeConfirmed: true,
        deviceLockRemovedConfirmed: true,
        receivedDate: "2026-10-31",
        expectedCompletionDate: "2026-11-02",
        completedDate: "2026-11-01",
        partsCost: 12000,
        laborCost: 3000,
        chargeAmount: 45000,
        status: "completed",
        qaStatus: "passed",
        technicianName: "Synthetic technician",
        priority: "high",
        notes: "Synthetic detail note",
        workflowTemplateSnapshot: JSON.stringify(createSimpleMaintenanceSnapshot({
          partSource: "none",
          quantity: 1,
          partCharge: 0,
          laborCharge: 45000,
          actualPartCost: null,
          actualLaborCost: 3000,
          chargeAmount: 45000,
        })),
      },
      {
        id: legacyId,
        storeId: storeA,
        customerName: "زبون قديم صناعي",
        customerPhone: "07700000002",
        deviceModel: "Synthetic Legacy Y",
        deviceColor: "black",
        deviceImei: "LEGACY-IMEI-002",
        issueDescription: "Synthetic legacy repair",
        receivedDate: "2026-10-30",
        completedDate: "2026-10-31",
        status: "completed",
        qaStatus: "legacy_passed",
        technicianName: "Legacy synthetic technician",
        partsCost: 21000,
        laborCost: 7000,
        chargeAmount: 50000,
        notes: "Legacy fixture",
        workflowTemplateSnapshot: null,
      },
      {
        id: foreignId,
        storeId: storeB,
        customerName: "Foreign synthetic customer",
        deviceModel: "Foreign fixture",
        issueDescription: "Never disclose across stores",
        receivedDate: "2026-10-31",
        status: "received",
      },
    ]);
  }, 60_000);

  afterAll(async () => {
    if (!db) return;
    clearPermissionsCache?.(deniedUser);
    await db.delete(schema.maintenanceEvents).where(inArray(schema.maintenanceEvents.storeId, fixtureStores));
    await db.delete(schema.externalMaintenance).where(inArray(schema.externalMaintenance.storeId, fixtureStores));
    await db.delete(schema.userPermissions).where(eq(schema.userPermissions.userId, deniedUser));
    await db.delete(schema.users).where(inArray(schema.users.openId, fixtureUsers));
    await db.delete(schema.stores).where(inArray(schema.stores.id, fixtureStores));
    await pool?.end();
  }, 60_000);

  it("returns the complete raw same-store simple repair through the mounted caller", async () => {
    const [raw] = await ownRecord(simpleId);
    const result = await caller().externalMaintenance.getById({ id: simpleId });
    expect(result).toEqual(raw);
    expect(result).toMatchObject({
      id: simpleId,
      storeId: storeA,
      customerName: "زبون بسيط صناعي",
      deviceImei: "SIMPLE-IMEI-001",
      intakeAccessories: '["case","charger"]',
      privacyAcknowledged: true,
      priority: "high",
      workflowTemplateSnapshot: expect.any(String),
    });
  });

  it("returns legacy raw fields without imposing the simple-workflow shape", async () => {
    const [raw] = await ownRecord(legacyId);
    const result = await caller().externalMaintenance.getById({ id: legacyId });
    expect(result).toEqual(raw);
    expect(result).toMatchObject({
      id: legacyId,
      workflowTemplateSnapshot: null,
      qaStatus: "legacy_passed",
      technicianName: "Legacy synthetic technician",
      notes: "Legacy fixture",
    });
  });

  it("masks foreign and absent IDs with the same generic NOT_FOUND response", async () => {
    for (const id of [foreignId, `mdd-missing-${suffix}`]) {
      await expect(caller().externalMaintenance.getById({ id })).rejects.toMatchObject({
        code: "NOT_FOUND",
        message: "سجل الصيانة غير موجود في متجرك",
      });
    }
  });

  it("rejects bad, missing, and client-supplied store scope before any write", async () => {
    const before = await snapshot();
    for (const input of [
      { id: "" },
      {},
      { id: simpleId, storeId: storeB },
    ]) {
      await expect(caller().externalMaintenance.getById(input as any)).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    }
    expect(await snapshot()).toEqual(before);
  });

  it("refuses unauthenticated and maintenance-view-denied callers", async () => {
    await expect(caller(null).externalMaintenance.getById({ id: simpleId }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    clearPermissionsCache(deniedUser);
    await expect(caller({
      userId: deniedUser,
      storeId: storeA,
      role: "user",
      name: "Synthetic denied",
    }).externalMaintenance.getById({ id: simpleId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("does not write any synthetic fixture table while serving a detail read", async () => {
    const before = await snapshot();
    await caller().externalMaintenance.getById({ id: simpleId });
    expect(await snapshot()).toEqual(before);
  });
});
