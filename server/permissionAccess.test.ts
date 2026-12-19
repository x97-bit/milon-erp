import { describe, expect, it } from "vitest";
import { canManageEmployeePermissions, canViewStoreEmployee } from "./permissionAccess";

describe("employee permission ownership", () => {
  it("allows a store owner to manage only regular employees in the same store", () => {
    expect(
      canManageEmployeePermissions(
        { role: "store_admin", storeId: "store-a" },
        { role: "user", storeId: "store-a" }
      )
    ).toBe(true);

    expect(
      canManageEmployeePermissions(
        { role: "store_admin", storeId: "store-a" },
        { role: "user", storeId: "store-b" }
      )
    ).toBe(false);
  });

  it("prevents a store owner from managing another store owner or an admin", () => {
    expect(
      canManageEmployeePermissions(
        { role: "store_admin", storeId: "store-a" },
        { role: "store_admin", storeId: "store-a" }
      )
    ).toBe(false);

    expect(
      canManageEmployeePermissions(
        { role: "store_admin", storeId: "store-a" },
        { role: "admin", storeId: "store-a" }
      )
    ).toBe(false);
  });

  it("scopes platform admin and root accounts to their own store's employees (no cross-store bypass)", () => {
    // A platform account attached to store-a acts like that store's owner only.
    expect(
      canManageEmployeePermissions(
        { role: "admin", storeId: "store-a" },
        { role: "user", storeId: "store-a" }
      )
    ).toBe(true);
    expect(
      canManageEmployeePermissions(
        { role: "admin", storeId: "store-a" },
        { role: "user", storeId: "store-b" }
      )
    ).toBe(false);
    expect(
      canManageEmployeePermissions(
        { role: "root", storeId: "store-a" },
        { role: "store_admin", storeId: "store-b" }
      )
    ).toBe(false);
    expect(
      canManageEmployeePermissions(
        { role: "admin", storeId: "store-a" },
        { role: "store_admin", storeId: "store-a" }
      )
    ).toBe(false);
  });

  it("never lists other stores, owners or platform accounts, whatever the caller role", () => {
    for (const role of ["store_admin", "admin", "root"]) {
      const actor = { role, storeId: "store-a" };
      expect(canViewStoreEmployee(actor, { role: "user", storeId: "store-a" })).toBe(true);
      expect(canViewStoreEmployee(actor, { role: "user", storeId: "store-b" })).toBe(false);
      expect(canViewStoreEmployee(actor, { role: "user", storeId: null })).toBe(false);
      expect(canViewStoreEmployee(actor, { role: "store_admin", storeId: "store-a" })).toBe(false);
      expect(canViewStoreEmployee(actor, { role: "admin", storeId: "store-a" })).toBe(false);
    }
  });

  it("denies employees and callers without a store", () => {
    expect(canViewStoreEmployee({ role: "user", storeId: "store-a" }, { role: "user", storeId: "store-a" })).toBe(false);
    expect(canManageEmployeePermissions({ role: "admin", storeId: "" }, { role: "user", storeId: "" })).toBe(false);
  });

  it("never exposes admin or root accounts in a store-owner employee list", () => {
    const storeOwner = { role: "store_admin", storeId: "store-a" };

    expect(canViewStoreEmployee(storeOwner, { role: "user", storeId: "store-a" })).toBe(true);
    expect(canViewStoreEmployee(storeOwner, { role: "admin", storeId: "store-a" })).toBe(false);
    expect(canViewStoreEmployee(storeOwner, { role: "root", storeId: "store-a" })).toBe(false);
    expect(canViewStoreEmployee(storeOwner, { role: "user", storeId: "store-b" })).toBe(false);
  });
});
