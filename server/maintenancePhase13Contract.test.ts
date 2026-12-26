import { execFileSync } from "node:child_process";
import { elements, evaluate, jsxCallbacks, nodes, parse, ReactTree, ts } from "./fixtures/css/sourceBehavior";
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
const advancedOwner = fs.readFileSync(path.join(root, "client/src/pages/v6GMaintenanceAdvanced.tsx"), "utf8");
// Immutable page before the V6G extraction, independent of the live owner.
const originalPage = execFileSync("git", ["show", "559a5349efe9136f6c028d8be1feea69fe5b33b9:client/src/pages/Maintenance.tsx"], { encoding: "utf8" });
function verifyAdvancedConnection() {
  const pageAst = parse(page);
  const imports = pageAst.statements.filter(ts.isImportDeclaration).filter(node => ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === "./v6GMaintenanceAdvanced");
  expect(imports).toHaveLength(1);
  expect(containsCode(imports[0].getText(), 'import { V6GMaintenanceAdvanced } from "./v6GMaintenanceAdvanced"')).toBe(true);
  const mounts = nodes(pageAst, ts.isJsxSelfClosingElement).filter(node => node.tagName.getText() === "V6GMaintenanceAdvanced");
  expect(mounts).toHaveLength(1);
  const text = (ar: string) => ar, loading = {}, toggleAdvanced = () => {};
  for (const advanced of [null, "analytics", "enterprise"]) {
    const closes: unknown[] = [];
    const rendered = evaluate<any>(mounts[0], { React: ReactTree, V6GMaintenanceAdvanced: "V6GMaintenanceAdvanced", text, loading, advanced, toggleAdvanced, setAdvanced: (value: unknown) => { closes.push(value); return false; } });
    expect(rendered).toMatchObject({ type: "V6GMaintenanceAdvanced", props: { text, loading, advanced, toggleAdvanced, closeAdvanced: expect.any(Function) } });
    expect(rendered.props.closeAdvanced()).toBe(false);
    expect(closes).toEqual([null]);
  }
  expect(containsCode(advancedOwner, 'if (!event.currentTarget.open && !closeAdvanced()) event.currentTarget.open = true')).toBe(true);
  const ownerAst = parse(advancedOwner);
  const components = nodes(ownerAst, ts.isFunctionDeclaration).filter(node => node.name?.text === "V6GMaintenanceAdvanced");
  expect(components).toHaveLength(1);
  const historicChoices = nodes(parse(originalPage), ts.isConditionalExpression).filter(node => node.condition.getText() === 'advanced === "analytics"');
  expect(historicChoices).toHaveLength(1);
  const bindings = { React: ReactTree, CounterPanel: "CounterPanel", Suspense: "Suspense", MaintenanceAnalyticsPanel: "MaintenanceAnalyticsPanel", MaintenanceEnterprisePanel: "MaintenanceEnterprisePanel" };
  const component = evaluate<(props: Record<string, unknown>) => unknown>(components[0], bindings);
  for (const advanced of [null, "analytics", "enterprise"]) {
    const current = elements(component({ text, loading, advanced, toggleAdvanced, closeAdvanced: () => true }));
    const historic = elements(evaluate(historicChoices[0], { ...bindings, advanced }));
    const panels = (tree: ReturnType<typeof elements>) => tree.filter(element => ["MaintenanceAnalyticsPanel", "MaintenanceEnterprisePanel"].includes(String(element.type))).map(element => element.type);
    expect(panels(current)).toEqual(panels(historic));
    expect(panels(current)).toEqual(advanced === null ? [] : [advanced === "analytics" ? "MaintenanceAnalyticsPanel" : "MaintenanceEnterprisePanel"]);
  }
  const toggles = jsxCallbacks(ownerAst, "onToggle");
  expect(toggles).toHaveLength(1);
  for (const open of [false, true]) for (const permitted of [false, true]) {
    let confirmations = 0;
    const closeAdvanced = () => { confirmations += 1; return permitted; };
    const event = { currentTarget: { open } };
    evaluate<(value: { currentTarget: { open: boolean } }) => void>(toggles[0], { closeAdvanced })(event);
    expect(confirmations).toBe(open ? 0 : 1);
    expect(event.currentTarget.open).toBe(open || !permitted);
  }

}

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
    verifyAdvancedConnection();
    expect(containsCode(advancedOwner, 'import("@/components/maintenance/MaintenanceEnterprisePanel")')).toBe(true);
    expect(containsCode(advancedOwner, 'default: module.MaintenanceEnterprisePanel')).toBe(true);
    expect(containsCode(originalPage, 'advanced === "enterprise"'), 'advanced === "enterprise"').toBe(true);
    expect(containsCode(advancedOwner, 'advanced === "enterprise"'), 'advanced === "enterprise"').toBe(true);
    expect(containsCode(originalPage, 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}'), 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}').toBe(true);
    expect(containsCode(advancedOwner, 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}'), 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}').toBe(true);
    expect(containsCode(originalPage, "فتح أدوات التقارير والمؤسسات الاختيارية"), "فتح أدوات التقارير والمؤسسات الاختيارية").toBe(true);
    expect(containsCode(advancedOwner, "فتح أدوات التقارير والمؤسسات الاختيارية"), "فتح أدوات التقارير والمؤسسات الاختيارية").toBe(true);
    expect(containsCode(originalPage, "<MaintenanceEnterprisePanel />"), "<MaintenanceEnterprisePanel />").toBe(true);
    expect(containsCode(advancedOwner, "<MaintenanceEnterprisePanel />"), "<MaintenanceEnterprisePanel />").toBe(true);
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
