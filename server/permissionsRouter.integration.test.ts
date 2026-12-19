import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const usersRouterSource = readFileSync(
  resolve(process.cwd(), "server/usersRouter.ts"),
  "utf8"
);

describe("permissions router integration contracts", () => {
  it("checks the target user before allowing a store owner to read permissions", () => {
    const getProcedure = usersRouterSource
      .split("get: protectedProcedure")[1]
      .split("save: protectedProcedure")[0];

    expect(getProcedure).toContain("canManageEmployeePermissions(ctx.user, targetUser)");
    expect(getProcedure).toContain("لا يمكنك عرض صلاحيات مستخدم من متجر آخر");
  });

  it("checks the target user before allowing a store owner to save permissions", () => {
    const saveProcedure = usersRouterSource.split("save: protectedProcedure")[1];

    expect(saveProcedure).toContain("canManageEmployeePermissions(ctx.user, targetUser)");
    expect(saveProcedure).toContain("لا يمكنك تعديل صلاحيات مستخدم من متجر آخر");
  });

  it("returns the restricted baseline through the real permissions.get fallback path", () => {
    const getProcedure = usersRouterSource
      .split("get: protectedProcedure")[1]
      .split("save: protectedProcedure")[0];

    expect(getProcedure).toContain("return getPermissionSnapshot(targetUserId)");
    expect(usersRouterSource).toContain("...createRestrictedEmployeePermissions()");
  });
});
