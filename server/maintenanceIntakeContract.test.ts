import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const router = fs.readFileSync(path.join(root, "server/maintenanceRouter.ts"), "utf8");
const index = fs.readFileSync(path.join(root, "server/index.ts"), "utf8");
const ui = fs.readFileSync(path.join(root, "client/src/components/maintenance/MaintenanceIntakeChecklist.tsx"), "utf8");
const page = fs.readFileSync(path.join(root, "client/src/pages/LegacyExternalMaintenanceTab.tsx"), "utf8");
const backup = fs.readFileSync(path.join(root, "server/scheduledBackup.ts"), "utf8");

describe("maintenance intake and privacy contract", () => {
  it("requires a structured condition check and explicit privacy acknowledgment", () => {
    expect(router).toContain('intakeScreenCondition: z.enum(["good", "scratched", "cracked", "unknown"])');
    expect(router).toContain('intakeBodyCondition: z.enum(["good", "scratched", "dented", "damaged", "unknown"])');
    expect(router).toContain("privacyAcknowledged: z.literal(true)");
    expect(ui).toContain("لا تكتب رمز القفل أو كلمة مرور الحساب");
    expect(ui).toContain('name="privacyAcknowledged"');
  });

  it("keeps intake images private and tenant-authorized", () => {
    expect(index).toContain('["backups/", "maintenance-private/", "attendance-private/", "customer-purchase-private/"].some(prefix => normalizedKey.startsWith(prefix))');
    expect(index).toContain('normalizedKey = decodeURIComponent(key)');
    expect(router).toContain('eq(schema.externalMaintenancePhotos.storeId, ctx.user.storeId)');
    expect(router).toContain('url: await getPrivateMaintenancePhotoUrl(photo.fileKey)');
    expect(page).toContain("uploadIntakePhotoMutation");
    expect(backup).toContain("external_maintenance_photos: schema.externalMaintenancePhotos");
  });

  it("does not introduce password or unlock-code persistence", () => {
    expect(`${router}\n${ui}`.toLowerCase()).not.toMatch(/devicepassword|accountpassword|lockcode|unlockcode/);
  });
});
