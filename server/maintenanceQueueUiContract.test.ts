import { containsCode } from "./fixtures/sourceSyntaxContains";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("maintenance technician queue UI contract", () => {
  const page = readFileSync(resolve(process.cwd(), "client/src/pages/LegacyExternalMaintenanceTab.tsx"), "utf8");
  const internalPage = readFileSync(resolve(process.cwd(), "client/src/pages/InternalMaintenanceTab.tsx"), "utf8");
  const purchasesPage = readFileSync(resolve(process.cwd(), "client/src/pages/SupplierPurchases.tsx"), "utf8");
  const router = readFileSync(resolve(process.cwd(), "server/maintenanceRouter.ts"), "utf8");
  const shell = readFileSync(resolve(process.cwd(), "client/src/pages/Maintenance.tsx"), "utf8") + readFileSync(resolve(process.cwd(), "client/src/hooks/v4containerMaintenanceScope.ts"), "utf8");
  const workspaceUi = readFileSync(resolve(process.cwd(), "client/src/components/maintenance/MaintenanceWorkspaceUi.tsx"), "utf8");

  it("uses active HR technicians and queue priorities instead of a free technician-name input", () => {
    expect(containsCode(page, "trpc.maintenance.technicians.useQuery"), "trpc.maintenance.technicians.useQuery").toBe(true);
    expect(containsCode(page, "technicianEmployeeId"), "technicianEmployeeId").toBe(true);
    expect(containsCode(page, "أولوية الطابور"), "أولوية الطابور").toBe(true);
    expect(page).not.toContain("formData.technicianName");
    expect(containsCode(internalPage, "trpc.maintenance.technicians.useQuery"), "trpc.maintenance.technicians.useQuery").toBe(true);
    expect(containsCode(internalPage, "internal-maintenance-technician"), "internal-maintenance-technician").toBe(true);
    expect(internalPage).not.toContain("editForm.technicianName");
    expect(containsCode(purchasesPage, "purchase-maintenance-technician"), "purchase-maintenance-technician").toBe(true);
    expect(purchasesPage).not.toContain("maintenanceForm.technicianName");
  });

  it("sorts both repair lists by priority and exposes audited queue actions", () => {
    expect(router.match(/WHEN 'urgent' THEN 4/g)).toHaveLength(2);
    expect(containsCode(router, "IN ('completed', 'cancelled') THEN 1 ELSE 0 END ASC"), "IN ('completed', 'cancelled') THEN 1 ELSE 0 END ASC").toBe(true);
    expect(containsCode(router, "IN ('completed', 'delivered', 'cancelled') THEN 1 ELSE 0 END ASC"), "IN ('completed', 'delivered', 'cancelled') THEN 1 ELSE 0 END ASC").toBe(true);
    expect(containsCode(router, "assignTechnician:"), "assignTechnician:").toBe(true);
    expect(containsCode(router, "pauseWork:"), "pauseWork:").toBe(true);
    expect(containsCode(router, "resumeWork:"), "resumeWork:").toBe(true);
    expect(containsCode(router, "laborMinutes"), "laborMinutes").toBe(true);
  });

  it("renders an Arabic-first responsive operations workspace with persisted context", () => {
    expect(containsCode(shell, 'title={text("الصيانة", "Maintenance")}'), 'title={text("الصيانة", "Maintenance")}').toBe(true);
    expect(containsCode(shell, "استلم الجهاز، حدّد العطل والمبلغ، وتابع تسليمه من نفس المكان."), "استلم الجهاز، حدّد العطل والمبلغ، وتابع تسليمه من نفس المكان.").toBe(true);
    expect(containsCode(shell, "milon-maintenance-workspace"), "milon-maintenance-workspace").toBe(true);
    expect(containsCode(shell, 'return "external"'), 'return "external"').toBe(true);
    expect(containsCode(shell, "أجهزة مخزون المتجر"), "أجهزة مخزون المتجر").toBe(true);
    expect(containsCode(shell, "أجهزة الزبائن"), "أجهزة الزبائن").toBe(true);
    expect(containsCode(internalPage, 'className="space-y-3 md:hidden"'), 'className="space-y-3 md:hidden"').toBe(true);
    expect(containsCode(page, "sm:h-11 sm:w-11 sm:p-0"), "sm:h-11 sm:w-11 sm:p-0").toBe(true);
    expect(containsCode(page, 'sm:hidden">{uiCopy("القطع وQA")}</span>'), "localized mobile parts and QA label").toBe(true);
  });

  it("uses explicit loading, error, retry, and empty states instead of blank or fake queue data", () => {
    expect(containsCode(workspaceUi, 'state: "loading" | "error" | "empty"'), 'state: "loading" | "error" | "empty"').toBe(true);
    expect(containsCode(workspaceUi, "إعادة المحاولة"), "إعادة المحاولة").toBe(true);
    expect(containsCode(page, "extQueryError?.message"), "extQueryError?.message").toBe(true);
    expect(containsCode(page, "onRetry={() => void refetch()}"), "onRetry={() => void refetch()}").toBe(true);
    expect(containsCode(internalPage, "listError?.message"), "listError?.message").toBe(true);
    expect(containsCode(internalPage, "onRetry={() => void refetchMaintenance()}"), "onRetry={() => void refetchMaintenance()}").toBe(true);
    expect(containsCode(page, 'queueSummary.data?.received ?? "—"'), 'queueSummary.data?.received ?? "—"').toBe(true);
  });

  it("keeps stage counts server-led and tenant-scoped", () => {
    const summaryStart = router.indexOf("queueSummary:");
    const summarySection = router.slice(summaryStart, router.indexOf("history:", summaryStart));
    expect(containsCode(summarySection, 'requirePermission("maintenanceView")'), 'requirePermission("maintenanceView")').toBe(true);
    expect(containsCode(summarySection, "eq(schema.externalMaintenance.storeId, ctx.user.storeId)"), "eq(schema.externalMaintenance.storeId, ctx.user.storeId)").toBe(true);
    expect(containsCode(summarySection, "groupBy(schema.externalMaintenance.status)"), "groupBy(schema.externalMaintenance.status)").toBe(true);
    expect(containsCode(summarySection, "buildExternalMaintenanceQueueSummary(rows)"), "buildExternalMaintenanceQueueSummary(rows)").toBe(true);
  });

  it("does not expose internal queue mutations without their matching permissions", () => {
    expect(containsCode(internalPage, "permissions.maintenanceParts"), "permissions.maintenanceParts").toBe(true);
    expect(containsCode(internalPage, "permissions.maintenanceComplete"), "permissions.maintenanceComplete").toBe(true);
    expect(containsCode(internalPage, "permissions.maintenanceDiagnose && ("), "permissions.maintenanceDiagnose && (").toBe(true);
  });
});
