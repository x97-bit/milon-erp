import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const schema = readFileSync("drizzle/schema.ts", "utf8");
const migration55 = readFileSync("drizzle/migrations/0055_jittery_king_bedlam.sql", "utf8");
const migration56 = readFileSync("drizzle/migrations/0056_thankful_maria_hill.sql", "utf8");
const portal = readFileSync("server/maintenancePortalRouter.ts", "utf8");
const engagement = readFileSync("server/maintenanceEngagementRouter.ts", "utf8");
const sla = readFileSync("server/maintenanceSlaService.ts", "utf8");
const serverIndex = readFileSync("server/index.ts", "utf8");
const backup = readFileSync("server/scheduledBackup.ts", "utf8");
const app = readFileSync("client/src/App.tsx", "utf8");
const publicPage = readFileSync("client/src/pages/RepairTracking.tsx", "utf8");
const maintenancePage = readFileSync("client/src/pages/LegacyExternalMaintenanceTab.tsx", "utf8");
const engagementPanel = readFileSync("client/src/components/maintenance/MaintenanceEngagementPanel.tsx", "utf8");

describe("maintenance phase 11 contracts", () => {
  it("persists tracking, communications, SLA ownership, alerts, and retry lineage", () => {
    for (const table of ["maintenance_tracking_sessions", "maintenance_tracking_accesses", "maintenance_communications", "maintenance_sla_policies", "maintenance_sla_alerts", "maintenance_sla_schedulers"]) {
      expect(schema).toContain(`mysqlTable("${table}"`);
      expect(migration55).toContain(table);
    }
    expect(schema).toContain("retryOfCommunicationId");
    expect(migration56).toContain("retry_of_communication_id");
  });

  it("uses generic verification failures, database throttling, token hashes, expiry, and access audit", () => {
    expect(portal).toContain("GENERIC_LOOKUP_ERROR");
    expect(portal).toContain("MAINTENANCE_TRACKING_MAX_ATTEMPTS");
    expect(portal).toContain("trackingTokenHash(token)");
    expect(portal).toContain("trackingSessionExpiry()");
    expect(portal).toContain("maintenanceTrackingAccesses");
    expect(portal).toContain("suffixMatches");
    expect(portal).toContain('.strict()');
  });

  it("locks the repair and current sent estimate before a portal decision and reuses authoritative part reservations", () => {
    const decision = portal.slice(portal.indexOf("decideEstimate:"));
    expect(decision).toContain('.for("update")');
    expect(decision).toContain('estimate.status !== "sent"');
    expect(decision).toContain('repair.status !== "awaiting_approval"');
    expect(decision).toContain("replaceEstimatePartRequests");
    expect(decision).toContain('source: "customer_portal"');
  });

  it("keeps the public projection free of phone, IMEI, internal costs, diagnosis, and employee data", () => {
    expect(publicPage).not.toContain("customerPhone");
    expect(publicPage).not.toContain("deviceImei");
    expect(publicPage).not.toContain("partsCost");
    expect(publicPage).not.toContain("technicianName");
    expect(publicPage).not.toContain("findings");
    expect(app).toContain('<Route path="/repair-tracking">');
  });

  it("creates server-authored masked messages and immutable retry attempts with manual success or failure", () => {
    expect(engagement).toContain("communicationMessage({ repair");
    expect(engagement).toContain("maskPhone(repair.customerPhone)");
    expect(engagement).toContain("retryOfCommunicationId");
    expect(engagement).toContain('previous.status !== "failed"');
    expect(engagement).toContain('communication.status !== "prepared"');
    expect(engagementPanel).toContain("تثبيت الفشل");
    expect(engagementPanel).toContain("إعادة المحاولة");
  });

  it("binds scheduled SLA execution to the stored task UID and prevents overlapping retries", () => {
    expect(serverIndex).toContain('/api/scheduled/maintenance-sla-check');
    expect(serverIndex).toContain("scheduledTaskAuth, maintenanceSlaCheckHandler");
    expect(sla).toContain("scheduleCronTaskUid, taskUid");
    expect(sla).toContain('.for("update")');
    expect(sla).toContain('skipped: "recently_started"');
    expect(sla).toContain("alertKey");
  });

  it("backs up every phase-11 table and exposes the operational panels only inside maintenance", () => {
    for (const key of ["maintenance_tracking_sessions", "maintenance_tracking_accesses", "maintenance_communications", "maintenance_sla_policies", "maintenance_sla_alerts", "maintenance_sla_schedulers"]) expect(backup).toContain(`${key}: schema.`);
    expect(maintenancePage).toContain("MaintenanceSlaPanel");
    expect(maintenancePage).toContain("MaintenanceEngagementPanel");
    expect(maintenancePage).toContain("permissions.maintenanceManage");
  });
});
