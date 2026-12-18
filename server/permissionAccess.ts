export type PermissionActor = {
  role: string;
  storeId: string;
};

export type PermissionTarget = {
  role: string;
  storeId: string | null;
};

/**
 * Roles allowed to manage staff accounts from inside a store.
 * The platform administrator account may be attached to a store; inside that
 * store it acts like the store owner and never gains cross-store reach here.
 * Cross-store user administration lives only in the super-admin router.
 */
const STORE_MANAGER_ROLES = new Set(["store_admin", "admin", "root"]);

function isSameStoreEmployee(actor: PermissionActor, target: PermissionTarget): boolean {
  return (
    STORE_MANAGER_ROLES.has(actor.role) &&
    Boolean(actor.storeId) &&
    target.role === "user" &&
    target.storeId === actor.storeId
  );
}

/**
 * A store manager can change granular permissions, account details, status or
 * deletion only for regular employee accounts that belong to the same store.
 * No role bypasses this check (store isolation).
 */
export function canManageEmployeePermissions(
  actor: PermissionActor,
  target: PermissionTarget
): boolean {
  return isSameStoreEmployee(actor, target);
}

/**
 * The store's staff list shows only regular employee accounts of the same
 * store. Owners, platform administrators and other stores are never listed.
 */
export function canViewStoreEmployee(
  actor: PermissionActor,
  target: PermissionTarget
): boolean {
  return isSameStoreEmployee(actor, target);
}
