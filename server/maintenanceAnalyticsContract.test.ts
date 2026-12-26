import { execFileSync } from "node:child_process";
import { elements, evaluate, jsxCallbacks, nodes, parse, ReactTree, ts } from "./fixtures/css/sourceBehavior";
import { containsCode } from "./fixtures/sourceSyntaxContains";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { validateAnalyticsRange } from "./maintenanceAnalyticsRouter";

// Range validation is pure; retain the real router/permission code while never
// instantiating MySQL/Redis infrastructure for these source contracts.
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: {},
  queryCache: {},
  CACHE_TTL: {},
  metricsCollector: {},
}));

const root = process.cwd();
const routerSource = fs.readFileSync(path.join(root, "server/maintenanceAnalyticsRouter.ts"), "utf8");
const analyticsSource = fs.readFileSync(path.join(root, "server/maintenanceAnalytics.ts"), "utf8");
const panelSource = fs.readFileSync(path.join(root, "client/src/components/maintenance/MaintenanceAnalyticsPanel.tsx"), "utf8");
const pageSource = fs.readFileSync(path.join(root, "client/src/pages/Maintenance.tsx"), "utf8");
const advancedOwner = fs.readFileSync(path.join(root, "client/src/pages/v6GMaintenanceAdvanced.tsx"), "utf8");
// Immutable page before the V6G extraction, independent of the live owner.
const originalPage = execFileSync("git", ["show", "559a5349efe9136f6c028d8be1feea69fe5b33b9:client/src/pages/Maintenance.tsx"], { encoding: "utf8" });
function verifyAdvancedConnection() {
  const pageAst = parse(pageSource);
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


describe("maintenance analytics contract", () => {
  it("rejects reversed and excessive report ranges", () => {
    expect(() => validateAnalyticsRange("2026-09-10", "2026-09-01")).toThrow(/البداية/);
    expect(() => validateAnalyticsRange("2025-01-01", "2026-09-01")).toThrow(/366/);
    expect(validateAnalyticsRange("2026-09-01", "2026-09-30")).toMatchObject({ start: expect.any(Date), end: expect.any(Date) });
  });

  it("keeps store scope server-authoritative across every analytics source", () => {
    expect(containsCode(routerSource, 'z.object({ startDate: dateKeySchema, endDate: dateKeySchema }).strict()'), 'z.object({ startDate: dateKeySchema, endDate: dateKeySchema }).strict()').toBe(true);
    expect(routerSource).not.toMatch(/input\.storeId/);
    for (const table of ["externalMaintenance", "maintenanceEvents", "maintenanceEstimates", "maintenanceQaInspections", "maintenancePartRequests", "warrantyClaims", "debts"]) {
      expect(containsCode(routerSource, `eq(schema.${table}.storeId, ctx.user.storeId)`), `eq(schema.${table}.storeId, ctx.user.storeId)`).toBe(true);
    }
    expect(containsCode(routerSource, 'requirePermission("maintenanceView")'), 'requirePermission("maintenanceView")').toBe(true);
  });

  it("defines denominator-aware rates, current queue scope, and non-duplicated warranty alternatives", () => {
    expect(containsCode(analyticsSource, "denominator > 0"), "denominator > 0").toBe(true);
    expect(containsCode(analyticsSource, "ACTIVE_STAGES.has"), "ACTIVE_STAGES.has").toBe(true);
    expect(containsCode(analyticsSource, "warrantyComebackRepairs.size"), "warrantyComebackRepairs.size").toBe(true);
    expect(containsCode(analyticsSource, '["replaced", "refunded"]'), '["replaced", "refunded"]').toBe(true);
    expect(containsCode(analyticsSource, "earnedRevenue - actualPartsCost - actualLaborCost - warrantyAlternativeCost"), "earnedRevenue - actualPartsCost - actualLaborCost - warrantyAlternativeCost").toBe(true);
    expect(containsCode(analyticsSource, "depositAmount || 0) - Number(request.depositRefundAmount || 0)"), "depositAmount || 0) - Number(request.depositRefundAmount || 0)").toBe(true);
    expect(containsCode(analyticsSource, "depositCollectionsInPeriod + deliveryCollectionsInPeriod"), "depositCollectionsInPeriod + deliveryCollectionsInPeriod").toBe(true);
    expect(containsCode(analyticsSource, 'repair.paymentMethod === "credit"'), 'repair.paymentMethod === "credit"').toBe(true);
  });

  it("exposes a responsive decision tab with unified ranges and honest loading, error, and empty states", () => {
    verifyAdvancedConnection();
    expect(containsCode(advancedOwner, 'import("@/components/maintenance/MaintenanceAnalyticsPanel")')).toBe(true);
    expect(containsCode(advancedOwner, 'default: module.MaintenanceAnalyticsPanel')).toBe(true);
    expect(containsCode(originalPage, 'advanced === "analytics"'), 'advanced === "analytics"').toBe(true);
    expect(containsCode(advancedOwner, 'advanced === "analytics"'), 'advanced === "analytics"').toBe(true);
    expect(containsCode(originalPage, 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}'), 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}').toBe(true);
    expect(containsCode(advancedOwner, 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}'), 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}').toBe(true);
    expect(containsCode(originalPage, "فتح أدوات التقارير والمؤسسات الاختيارية"), "فتح أدوات التقارير والمؤسسات الاختيارية").toBe(true);
    expect(containsCode(advancedOwner, "فتح أدوات التقارير والمؤسسات الاختيارية"), "فتح أدوات التقارير والمؤسسات الاختيارية").toBe(true);
    expect(containsCode(originalPage, "<MaintenanceAnalyticsPanel />"), "<MaintenanceAnalyticsPanel />").toBe(true);
    expect(containsCode(advancedOwner, "<MaintenanceAnalyticsPanel />"), "<MaintenanceAnalyticsPanel />").toBe(true);
    expect(containsCode(panelSource, "maintenanceAnalytics.dashboard.useQuery(range"), "maintenanceAnalytics.dashboard.useQuery(range").toBe(true);
    expect(containsCode(panelSource, 'mode === "custom"'), 'mode === "custom"').toBe(true);
    expect(containsCode(panelSource, "query.isLoading"), "query.isLoading").toBe(true);
    expect(containsCode(panelSource, "query.error"), "query.error").toBe(true);
    expect(containsCode(panelSource, "لا توجد حركة صيانة في هذه الفترة"), "لا توجد حركة صيانة في هذه الفترة").toBe(true);
    expect(containsCode(panelSource, "لا توجد عينة"), "لا توجد عينة").toBe(true);
    expect(containsCode(panelSource, "تعريف المؤشرات ومصدر الأرقام"), "تعريف المؤشرات ومصدر الأرقام").toBe(true);
  });
});
