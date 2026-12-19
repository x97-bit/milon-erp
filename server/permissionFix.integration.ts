import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { describe, expect, it, vi } from "vitest";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";
import { buildNewEmployeePermissions, DELEGABLE_EMPLOYEE_PERMISSION_KEYS } from "../shared/employeePermissions";

const enabled = process.env.RUN_LOCAL_PERMISSION_FIX === "1";
if (enabled) {
  assertDatabaseIntegrationEnvironment();
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== "127.0.0.1" || url.port !== "3307" || url.pathname !== "/milon_att_20261021_test") {
    throw new Error("Permission save test requires the dedicated synthetic loopback database");
  }
}
vi.mock("./infrastructure/redis", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./infrastructure/redis")>();
  return { ...actual, getRedis: () => { throw new Error("External Redis disabled in isolated permission tests"); } };
});

(enabled ? describe : describe.skip)("permission save on isolated MySQL", () => {
  it("updates only explicit employee flags, denies owner keys and other stores, and serializes concurrent first saves", async () => {
    const { db, schema } = await import("./db");
    const { permissionsRouter } = await import("./usersRouter");
    const storeId = `perm-fix-${nanoid(12)}`;
    const ownerId = `perm-owner-${nanoid(12)}`;
    const employeeId = `perm-staff-${nanoid(12)}`;
    const newEmployeeId = `perm-new-${nanoid(12)}`;
    const rowId = `perm-row-${nanoid(12)}`;
    const context = { req: {} as any, res: {} as any, user: { userId: ownerId, storeId, role: "store_admin" as const, name: "Synthetic owner" } };
    await db.insert(schema.stores).values({ id: storeId, name: "Synthetic permission fixture", slug: storeId, ownerOpenId: ownerId });
    try {
      await db.insert(schema.users).values([
        { openId: employeeId, storeId, role: "user", username: employeeId, isActive: true },
        { openId: newEmployeeId, storeId, role: "user", username: newEmployeeId, isActive: true },
      ]);
      await db.insert(schema.userPermissions).values({
        id: rowId, userId: employeeId,
        ...buildNewEmployeePermissions({ hrPayrollView: true, journalView: true, cashRegisterOperate: true, maintenanceDiagnose: true }),
      });
      const caller = permissionsRouter.createCaller(context);
      const row = async (userId: string) => (await db.select().from(schema.userPermissions).where(eq(schema.userPermissions.userId, userId)))[0];
      const original = await row(employeeId);
      await caller.save({ userId: employeeId, permissions: { inventoryManage: true } } as any);
      const saved = await row(employeeId);
      expect(saved.inventoryManage).toBe(true);
      for (const key of DELEGABLE_EMPLOYEE_PERMISSION_KEYS) {
        if (key !== "inventoryManage") expect(saved[key], `unrelated ${key} preserved`).toEqual(original[key]);
      }
      await caller.save({ userId: employeeId, permissions: { inventoryManage: false } } as any);
      expect((await row(employeeId)).inventoryManage).toBe(false);
      const beforeReject = await row(employeeId);
      await expect(caller.save({ userId: employeeId, permissions: { usersManage: true } } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(caller.save({ userId: employeeId, permissions: { madeUpPermission: true } } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await row(employeeId)).toEqual(beforeReject);
      const foreign = permissionsRouter.createCaller({ ...context, user: { ...context.user, storeId: `foreign-${storeId}` } });
      await expect(foreign.save({ userId: employeeId, permissions: { hrPayrollView: false } } as any)).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await row(employeeId)).toEqual(beforeReject);
      await Promise.all([
        caller.save({ userId: newEmployeeId, permissions: { inventoryManage: true } } as any),
        caller.save({ userId: newEmployeeId, permissions: { debtsView: true } } as any),
      ]);
      const concurrentRows = await db.select().from(schema.userPermissions).where(eq(schema.userPermissions.userId, newEmployeeId));
      expect(concurrentRows).toHaveLength(1);
      expect(concurrentRows[0]).toMatchObject({ inventoryManage: true, debtsView: true, usersManage: false, backupAccess: false, hrPayrollView: false, accountingView: false });
      const employee = permissionsRouter.createCaller({ ...context, user: { userId: employeeId, storeId, role: "user" as const, name: "Synthetic staff" } });
      await expect(employee.save({ userId: employeeId, permissions: { inventoryManage: false } } as any)).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect((await row(newEmployeeId)).inventoryManage).toBe(true);
    } finally {
      await db.delete(schema.auditLog).where(and(eq(schema.auditLog.storeId, storeId), eq(schema.auditLog.action, "permission_changed")));
      // No production or existing lab users are targeted: both IDs were created above.
      await db.delete(schema.userPermissions).where(inArray(schema.userPermissions.userId, [employeeId, newEmployeeId]));
      await db.delete(schema.users).where(and(eq(schema.users.storeId, storeId), inArray(schema.users.openId, [employeeId, newEmployeeId])));
      await db.delete(schema.stores).where(eq(schema.stores.id, storeId));
    }
  }, 60_000);
});
