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
    expect(containsCode(pageSource, 'advanced === "analytics"'), 'advanced === "analytics"').toBe(true);
    expect(containsCode(pageSource, 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}'), 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}').toBe(true);
    expect(containsCode(pageSource, "فتح أدوات التقارير والمؤسسات الاختيارية"), "فتح أدوات التقارير والمؤسسات الاختيارية").toBe(true);
    expect(containsCode(pageSource, "<MaintenanceAnalyticsPanel />"), "<MaintenanceAnalyticsPanel />").toBe(true);
    expect(containsCode(panelSource, "maintenanceAnalytics.dashboard.useQuery(range"), "maintenanceAnalytics.dashboard.useQuery(range").toBe(true);
    expect(containsCode(panelSource, 'mode === "custom"'), 'mode === "custom"').toBe(true);
    expect(containsCode(panelSource, "query.isLoading"), "query.isLoading").toBe(true);
    expect(containsCode(panelSource, "query.error"), "query.error").toBe(true);
    expect(containsCode(panelSource, "لا توجد حركة صيانة في هذه الفترة"), "لا توجد حركة صيانة في هذه الفترة").toBe(true);
    expect(containsCode(panelSource, "لا توجد عينة"), "لا توجد عينة").toBe(true);
    expect(containsCode(panelSource, "تعريف المؤشرات ومصدر الأرقام"), "تعريف المؤشرات ومصدر الأرقام").toBe(true);
  });
});
