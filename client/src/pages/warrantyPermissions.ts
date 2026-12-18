import type { Permissions } from "@/hooks/usePermissions";

export type WarrantyAction =
  | "createWarranty"
  | "extendWarranty"
  | "voidWarranty"
  | "createClaim"
  | "updateClaim"
  | "resolveClaim"
  | "syncMaintenanceStatus";

type WarrantyActionPermissions = Pick<Permissions, "maintenanceQa" | "maintenanceReceive">;

/** Mirrors the server's requirePermission contract for warranty mutations. */
export const WARRANTY_ACTION_PERMISSIONS: Record<WarrantyAction, keyof WarrantyActionPermissions> = {
  createWarranty: "maintenanceQa",
  extendWarranty: "maintenanceQa",
  voidWarranty: "maintenanceQa",
  createClaim: "maintenanceReceive",
  updateClaim: "maintenanceQa",
  resolveClaim: "maintenanceQa",
  syncMaintenanceStatus: "maintenanceQa",
};

export function canRunWarrantyAction(
  permissions: WarrantyActionPermissions,
  action: WarrantyAction,
): boolean {
  return permissions[WARRANTY_ACTION_PERMISSIONS[action]] === true;
}
