import { containsCode } from "./fixtures/sourceSyntaxContains";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const router = fs.readFileSync(path.join(root, "server/maintenanceEnterpriseRouter.ts"), "utf8");
const rules = fs.readFileSync(path.join(root, "server/maintenanceEnterpriseRules.ts"), "utf8");
const sla = fs.readFileSync(path.join(root, "server/maintenanceSlaService.ts"), "utf8");
const panel = fs.readFileSync(path.join(root, "client/src/components/maintenance/MaintenanceEnterprisePanel.tsx"), "utf8");
const page = fs.readFileSync(path.join(root, "client/src/pages/Maintenance.tsx"), "utf8");
const schema = fs.readFileSync(path.join(root, "drizzle/schema.ts"), "utf8");
const migration = fs.readFileSync(path.join(root, "drizzle/migrations/0057_fat_nextwave.sql"), "utf8");
const backup = fs.readFileSync(path.join(root, "server/scheduledBackup.ts"), "utf8");

describe("maintenance phase 13 enterprise contract", () => {
  it("ships only additive schema and backs up every new source table", () => {
    for (const name of ["maintenance_appointments", "maintenance_business_accounts", "maintenance_service_agreements", "maintenance_workflow_templates", "maintenance_branch_transfer_packages"]) {
      expect(containsCode(migration, `CREATE TABLE \`${name}\``), `CREATE TABLE \`${name}\``).toBe(true);
      expect(containsCode(backup, `${name}: schema.`), `${name}: schema.`).toBe(true);
    }
    expect(migration).not.toMatch(/\bDROP\b|TRUNCATE|DELETE FROM/i);
    expect(containsCode(schema, 'serviceAgreementSnapshot: text("service_agreement_snapshot")'), 'serviceAgreementSnapshot: text("service_agreement_snapshot")').toBe(true);
    expect(containsCode(schema, 'workflowTemplateSnapshot: text("workflow_template_snapshot")'), 'workflowTemplateSnapshot: text("workflow_template_snapshot")').toBe(true);
  });

  it("keeps every enterprise query server-scoped and sensitive administration manager-only", () => {
    expect(router).not.toMatch(/input\.storeId/);
    for (const table of ["maintenanceAppointments", "maintenanceBusinessAccounts", "maintenanceServiceAgreements", "maintenanceWorkflowTemplates", "maintenanceBranchTransferPackages"]) {
      expect(containsCode(router, `schema.${table}.storeId, ctx.user.storeId`), `schema.${table}.storeId, ctx.user.storeId`).toBe(true);
    }
    expect(containsCode(router, 'createAppointment: protectedProcedure.use(requirePermission("maintenanceReceive"))'), 'createAppointment: protectedProcedure.use(requirePermission("maintenanceReceive"))').toBe(true);
    expect(containsCode(router, 'createBusinessAccount: protectedProcedure.use(requireStoreAdmin())'), 'createBusinessAccount: protectedProcedure.use(requireStoreAdmin())').toBe(true);
    expect(containsCode(router, 'createAgreementVersion: protectedProcedure.use(requireStoreAdmin())'), 'createAgreementVersion: protectedProcedure.use(requireStoreAdmin())').toBe(true);
    expect(containsCode(router, 'createWorkflowVersion: protectedProcedure.use(requireStoreAdmin())'), 'createWorkflowVersion: protectedProcedure.use(requireStoreAdmin())').toBe(true);
    expect(containsCode(router, 'createTransferPackage: protectedProcedure.use(requireStoreAdmin())'), 'createTransferPackage: protectedProcedure.use(requireStoreAdmin())').toBe(true);
  });

  it("locks capacity, appointment conversion, versions and custody transitions", () => {
    expect(containsCode(router, '.limit(500).for("update")'), '.limit(500).for("update")').toBe(true);
    expect(containsCode(router, "hasAppointmentOverlap"), "hasAppointmentOverlap").toBe(true);
    expect(containsCode(router, 'privacyAcknowledged: z.literal(true)'), 'privacyAcknowledged: z.literal(true)').toBe(true);
    expect(containsCode(router, 'status: "converted", convertedMaintenanceId: id'), 'status: "converted", convertedMaintenanceId: id').toBe(true);
    expect(containsCode(router, 'COALESCE(MAX(${schema.maintenanceServiceAgreements.version}), 0)'), 'COALESCE(MAX(${schema.maintenanceServiceAgreements.version}), 0)').toBe(true);
    expect(containsCode(router, 'COALESCE(MAX(${schema.maintenanceWorkflowTemplates.version}), 0)'), 'COALESCE(MAX(${schema.maintenanceWorkflowTemplates.version}), 0)').toBe(true);
    expect(containsCode(router, 'assertTransferTransition(row.status, next)'), 'assertTransferTransition(row.status, next)').toBe(true);
    expect(containsCode(router, 'eq(schema.stores.ownerOpenId, current.ownerOpenId)'), 'eq(schema.stores.ownerOpenId, current.ownerOpenId)').toBe(true);
    expect(router).not.toContain("tx.insert(schema.externalMaintenance).values({ storeId: destination.id");
  });

  it("preserves immutable contract and workflow snapshots and applies B2B SLA thresholds", () => {
    expect(containsCode(rules, "buildAgreementSnapshot"), "buildAgreementSnapshot").toBe(true);
    expect(containsCode(rules, "buildWorkflowSnapshot"), "buildWorkflowSnapshot").toBe(true);
    expect(containsCode(router, "serviceAgreementSnapshot: buildAgreementSnapshot(agreement)"), "serviceAgreementSnapshot: buildAgreementSnapshot(agreement)").toBe(true);
    expect(containsCode(router, "workflowTemplateSnapshot: context.template ? buildWorkflowSnapshot(context.template) : null"), "workflowTemplateSnapshot: context.template ? buildWorkflowSnapshot(context.template) : null").toBe(true);
    expect(containsCode(sla, "applyServiceAgreementSla(policy, repair.serviceAgreementSnapshot)"), "applyServiceAgreementSla(policy, repair.serviceAgreementSnapshot)").toBe(true);
  });

  it("exposes responsive Arabic operations with honest states and no raw prompt dialogs", () => {
    expect(containsCode(page, 'advanced === "enterprise"'), 'advanced === "enterprise"').toBe(true);
    expect(containsCode(page, 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}'), 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}').toBe(true);
    expect(containsCode(page, "فتح أدوات التقارير والمؤسسات الاختيارية"), "فتح أدوات التقارير والمؤسسات الاختيارية").toBe(true);
    expect(containsCode(page, "<MaintenanceEnterprisePanel />"), "<MaintenanceEnterprisePanel />").toBe(true);
    expect(containsCode(panel, "overview.isLoading"), "overview.isLoading").toBe(true);
    expect(containsCode(panel, "overview.error"), "overview.error").toBe(true);
    expect(containsCode(panel, "لا توجد مواعيد خلال الستين يوماً القادمة"), "لا توجد مواعيد خلال الستين يوماً القادمة").toBe(true);
    expect(containsCode(panel, "لا توجد حسابات شركات"), "لا توجد حسابات شركات").toBe(true);
    expect(containsCode(panel, "لا توجد قوالب إجراءات بعد"), "لا توجد قوالب إجراءات بعد").toBe(true);
    expect(containsCode(panel, "لا توجد حزم نقل مسجلة"), "لا توجد حزم نقل مسجلة").toBe(true);
    expect(containsCode(panel, "['privacyAcknowledged','أقر الزبون بشروط الخصوصية']"), "['privacyAcknowledged','أقر الزبون بشروط الخصوصية']").toBe(true);
    expect(containsCode(panel, 'type="checkbox"'), 'type="checkbox"').toBe(true);
    expect(panel).not.toContain("window.prompt");
    expect(panel).not.toMatch(/<SelectItem[^>]+value=""/);
  });
});
