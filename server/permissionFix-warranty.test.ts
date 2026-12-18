import { describe, expect, it } from "vitest";
import {
  WARRANTY_ACTION_PERMISSIONS,
  canRunWarrantyAction,
  type WarrantyAction,
} from "../client/src/pages/warrantyPermissions";

const actions = Object.keys(WARRANTY_ACTION_PERMISSIONS) as WarrantyAction[];

function permissions(overrides: Partial<{ maintenanceQa: boolean; maintenanceReceive: boolean }> = {}) {
  return { maintenanceQa: false, maintenanceReceive: false, ...overrides };
}

describe("warranty action permission alignment", () => {
  it("keeps maintenance viewers read-only while preserving their non-mutating page access", () => {
    for (const action of actions) {
      expect(canRunWarrantyAction(permissions(), action)).toBe(false);
    }
  });

  it("allows a receiving employee to create a claim, but not QA actions", () => {
    expect(canRunWarrantyAction(permissions({ maintenanceReceive: true }), "createClaim")).toBe(true);
    for (const action of actions.filter((action) => action !== "createClaim")) {
      expect(canRunWarrantyAction(permissions({ maintenanceReceive: true }), action)).toBe(false);
    }
  });

  it("maps each QA mutation to maintenanceQa, matching its server requirePermission guard", () => {
    const qaActions: WarrantyAction[] = [
      "createWarranty",
      "extendWarranty",
      "voidWarranty",
      "updateClaim",
      "resolveClaim",
      "syncMaintenanceStatus",
    ];

    for (const action of qaActions) {
      expect(WARRANTY_ACTION_PERMISSIONS[action]).toBe("maintenanceQa");
      expect(canRunWarrantyAction(permissions({ maintenanceQa: true }), action)).toBe(true);
    }
    expect(WARRANTY_ACTION_PERMISSIONS.createClaim).toBe("maintenanceReceive");
  });

  it("does not constrain store owners or platform administrators once their existing full permission set is resolved", () => {
    for (const action of actions) {
      expect(canRunWarrantyAction(permissions({ maintenanceQa: true, maintenanceReceive: true }), action)).toBe(true);
    }
  });
});
