import { containsCode } from "./fixtures/sourceSyntaxContains";
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { TRPCError } from "@trpc/server";
import { addBusinessDays, businessDate, businessDayEndUtcExclusive, businessDayStartUtc } from "../shared/businessDate";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DisplayLocaleContext, useDisplayCopy } from "../client/src/lib/displayCopy";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.resolve(root, file), "utf8");

const layout = read("client/src/components/SuperAdminLayout.tsx");
const router = read("server/superAdminRouter.ts");
const auditRead = read("server/auditReadB4.ts");
function extractedFunction(source: string, name: string) {
  const file = ts.createSourceFile("contract.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const node = file.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === name);
  if (!node) throw new Error(`Missing actual function ${name}`);
  return node.getText(file);
}
// Execute the real extracted period functions without importing DB/cache modules.
const periodCode = ts.transpileModule(
  [extractedFunction(auditRead, "validDay"), extractedFunction(auditRead, "auditB4Period")].join("\n").replace(/\bexport\s+/g, ""),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText;
const actualAuditPeriod = new Function("addBusinessDays", "businessDate", "TRPCError", `${periodCode}; return auditB4Period;`)(addBusinessDays, businessDate, TRPCError) as (input: { startDate?: string; endDate?: string } | undefined, now: Date) => { startDate: string; endDate: string; defaultedStart: boolean };

describe("super-admin layout", () => {
  const markup = layout.replace(/\s+/g, " ");
  const catalog = read("client/src/components/super-admin/b3/adminNavCatalog.ts");
  const shellCss = read("client/src/styles/admin-brand-shell.css");
  it("keeps the navigation above content at every size, with three real home anchors", () => {
    expect(markup.indexOf('<nav className="xm-admin-tabs"')).toBeGreaterThan(markup.indexOf('<header className="xm-admin-mast"'));
    expect(markup.indexOf('<main id="milon-admin-content"')).toBeGreaterThan(markup.indexOf('<nav className="xm-admin-tabs"'));
    expect(layout).not.toMatch(/<aside\b/);
    expect(layout).toContain('href: `${HOME}#admin-apps`');
    expect(layout).toContain('href: `${HOME}#admin-metrics`');
    expect(markup).toMatch(/ar: "اليوم", en: "Today"/);
  });
  it("binds the actual utility menu opener to the same Radix root for native focus return", () => {
    const tree = layout.match(/<DialogPrimitive\.Root\b[\s\S]*?<\/DialogPrimitive\.Root>/)?.[0] ?? "";
    expect(tree).toContain("<DialogPrimitive.Content");
    expect(tree).toMatch(/<DialogPrimitive\.Trigger asChild>\s*<button[\s\S]*?Open utilities and access[\s\S]*?<\/button>\s*<\/DialogPrimitive\.Trigger>/);
    expect(tree).toMatch(/DialogPrimitive\.Close[^>]+Close menu/);
  });
  it("keeps destinations and utility controls reachable on short screens", () => {
    expect(shellCss).toMatch(/\.xm-admin-secondary-nav\s*\{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
    expect(shellCss).toMatch(/@media \(max-height: 500px\)[\s\S]*?\.xm-admin-utilities\s*\{[^}]*overflow-y: auto;/);
    expect(shellCss).toMatch(/\.xm-admin-backline\s*\{[^}]*justify-content: flex-end;[^}]*direction: ltr;/);
    expect(layout).toContain('aria-current=');
  });
  it("shares the signed-in routes across both navigation surfaces and preserves the independent access entry", () => {
    expect(catalog).toContain("export const adminNavItems = [");
    expect(layout).toContain('adminNavCatalog');
    expect(read("client/src/components/super-admin/b3/AdminApps.tsx")).toContain('adminNavCatalog');
    for (const href of ["/super-admin", "/super-admin/management", "/super-admin/audit-log", "/super-admin/usage", "/super-admin/monitoring", "/super-admin/backups", "/super-admin/agents", "/super-admin/subscription-plans", "/super-admin/support", "/platform-access"]) {
      expect(catalog).toContain(`path: "${href}"`);
    }
  });
});

describe("super-admin data accuracy", () => {
  it("counts only posted sales in the overview totals and the sales trend", () => {
    const home = read("server/superAdminHome.ts");
    const procedures = read("server/superAdminHomeProcedures.ts");
    expect(containsCode(home, 'eq(sales.status, "posted")')).toBe(true);
    expect(containsCode(home, "homePeriod(7, now)")).toBe(true);
    expect(containsCode(home, "lt(sales.saleDate, week.endDayExclusive)")).toBe(true);
    expect(containsCode(home, "lt(sales.saleDate, period.endDayExclusive)")).toBe(true);
    expect(containsCode(procedures, "readHomeOverview(db)")).toBe(true);
    expect(containsCode(procedures, "readHomeSalesTrend(db, input?.days)")).toBe(true);
    expect(containsCode(router, "overview: superAdminHomeProcedures.overview")).toBe(true);
    expect(containsCode(router, "salesTrend: superAdminHomeProcedures.salesTrend")).toBe(true);
  });

  it("filters the audit log by whole Baghdad business days, including the end day", () => {
    const reader = extractedFunction(auditRead, "readAuditB4");
    expect(containsCode(reader, "const period = auditB4Period(input, now)")).toBe(true);
    expect(containsCode(reader, "gte(auditLog.createdAt, businessDayStartUtc(period.startDate))"), "inclusive Baghdad start in actual reader").toBe(true);
    expect(containsCode(reader, "lt(auditLog.createdAt, businessDayEndUtcExclusive(period.endDate))"), "exclusive next-day Baghdad end in actual reader").toBe(true);
    expect(containsCode(reader, "lt(auditLog.createdAt, new Date(now.getTime() + 1))"), "exclude future events while retaining events at now").toBe(true);
    expect(reader).not.toMatch(/lte\(auditLog\.createdAt, new Date\((?:input|period)\.endDate\)\)/);
    expect(containsCode(auditRead, "limit: z.number().int().min(1).max(200).default(50)")).toBe(true);
    expect(containsCode(auditRead, "getAuditLog: superAdminProcedure.input(auditB4Input).query(({ input }) => readAuditB4(input))")).toBe(true);
    expect(containsCode(router, 'import { auditB4Procedures } from "./auditReadB4"')).toBe(true);
    expect(containsCode(router, "...auditB4Procedures")).toBe(true);
    expect(containsCode(read("client/src/pages/SuperAdminAuditLog.tsx"), "trpc.superAdmin.getAuditLog.useQuery(")).toBe(true);
  });

  it("uses the actual extracted period's seven inclusive Baghdad days across the UTC midnight boundary", () => {
    const now = new Date("2026-11-20T21:00:00.000Z");
    expect(actualAuditPeriod(undefined, now)).toMatchObject({ startDate: "2026-11-15", endDate: "2026-11-21", defaultedStart: true });
    expect(actualAuditPeriod({ startDate: "2026-11-20", endDate: "2026-11-21" }, now)).toMatchObject({ startDate: "2026-11-20", endDate: "2026-11-21", defaultedStart: false });
    const start = businessDayStartUtc("2026-11-20").getTime();
    const end = businessDayEndUtcExclusive("2026-11-21").getTime();
    expect(new Date(start).toISOString()).toBe("2026-11-19T21:00:00.000Z");
    expect(new Date(end).toISOString()).toBe("2026-11-21T21:00:00.000Z");
    for (const [instant, included] of [
      ["2026-11-19T20:59:59.999Z", false],
      ["2026-11-19T21:00:00.000Z", true],
      ["2026-11-20T21:00:00.000Z", true],
      ["2026-11-21T20:59:59.999Z", true],
      ["2026-11-21T21:00:00.000Z", false],
    ] as const) {
      const time = new Date(instant).getTime();
      expect(time >= start && time < end, instant).toBe(included);
    }
  });

  it("rejects impossible or reversed actual audit periods instead of normalizing them into a different business day", () => {
    const now = new Date("2026-11-21T12:00:00.000Z");
    for (const input of [
      { startDate: "2026-02-30", endDate: "2026-03-01" },
      { startDate: "2026-11-20", endDate: "2026-11-31" },
      { startDate: "2026-11-21", endDate: "2026-11-20" },
    ]) {
      expect(() => actualAuditPeriod(input, now)).toThrow(TRPCError);
      try { actualAuditPeriod(input, now); } catch (error) { expect(error).toMatchObject({ code: "BAD_REQUEST" }); }
    }
    expect(actualAuditPeriod({ startDate: "2024-02-29", endDate: "2024-02-29" }, now)).toMatchObject({ startDate: "2024-02-29", endDate: "2024-02-29" });
  });
});

describe("super-admin pages", () => {
  it("reads the cache fields the server actually returns on the monitoring page", () => {
    const monitoring = read("client/src/pages/SuperAdminMonitoring.tsx");
    expect(containsCode(monitoring, "metrics?.cache.localSize"), "metrics?.cache.localSize").toBe(true);
    expect(containsCode(monitoring, "metrics?.cache.maxLocalSize"), "metrics?.cache.maxLocalSize").toBe(true);
    expect(monitoring).not.toMatch(/cache\.(size|maxSize)\b/);
  });

  it("uses the shared quiet metric tile instead of filled gradient KPI cards", () => {
    for (const page of ["SuperAdminOverview", "SuperAdminManagement", "SuperAdminMonitoring"]) {
      expect(containsCode(read(`client/src/pages/${page}.tsx`), "WorkspaceMetric"), "WorkspaceMetric").toBe(true);
    }
  });

  it("shows audit events in Baghdad time with left-to-right IPs and no page-wide overflow", () => {
    const audit = read("client/src/pages/SuperAdminAuditLog.tsx");
    // Baghdad time now comes from the shared super-admin formatter (adminDateFormat.ts), not a page-local copy.
    expect(containsCode(audit, 'import { formatAdminDate, formatAdminDateTime } from "@/lib/adminDateFormat";'), "shared admin date import").toBe(true);
    expect(containsCode(audit, "{formatAdminDateTime(row.createdAt)}"), "{formatAdminDateTime(row.createdAt)}").toBe(true);
    expect(containsCode(read("client/src/lib/adminDateFormat.ts"), "BUSINESS_UTC_OFFSET_MINUTES * 60_000"), "Baghdad offset in shared formatter").toBe(true);
    expect(containsCode(audit, 'ip.startsWith("::ffff:") ? ip.slice(7) : ip'), 'ip.startsWith("::ffff:") ? ip.slice(7) : ip').toBe(true);
    expect(containsCode(audit, '<bdi dir="ltr">{formatIp(row.ipAddress)}</bdi>'), '<bdi dir="ltr">{formatIp(row.ipAddress)}</bdi>').toBe(true);
    // The visually hidden header label must stay anchored inside the scroll box.
    expect(audit).toMatch(/className="milon-v8-scroll relative hidden [^"]*overflow-x-auto[^"]*md:block"/);
    expect(containsCode(audit, 'tabIndex={0}')).toBe(true);
    expect(containsCode(audit, '<th scope="col" className="relative px-4 py-3"><span className="sr-only">{text("عرض", "View")}</span></th>'), '<th scope="col" className="relative px-4 py-3"><span className="sr-only">{text("عرض", "View")}</span></th>').toBe(true);
  });

  it("asks for plan decisions in dialogs, never browser prompts", () => {
    const plans = read("client/src/pages/SuperAdminSubscriptionPlans.tsx");
    expect(plans).not.toMatch(/window\.prompt\s*\(|[^.\w]prompt\s*\(/);
    expect(containsCode(plans, 'import { Textarea } from "@/components/ui/textarea";'), 'import { Textarea } from "@/components/ui/textarea";').toBe(true);
  });

  it("shows the agent commission once, without a duplicated percent sign", () => {
    const agents = read("client/src/pages/SuperAdminAgents.tsx");
    expect(containsCode(agents, '<bdi dir="ltr" className="counter-num font-bold text-foreground">'), '<bdi dir="ltr" className="counter-num font-bold text-foreground">').toBe(true);
    expect(containsCode(agents, '`${Number(agent.commissionRate)}%`'), '`${Number(agent.commissionRate)}%`').toBe(true);
    expect(agents).not.toMatch(/<Percent[^>]*\/>\s*\{[^}]*\}%/);
  });

  it("names the selection checkboxes on the store management page", () => {
    const management = read("client/src/pages/SuperAdminManagement.tsx");
    expect(containsCode(management, 'aria-label={text("تحديد النتائج المعروضة", "Select displayed results")}'), 'aria-label={text("تحديد النتائج المعروضة", "Select displayed results")}').toBe(true);
    expect(containsCode(management, 'aria-label={text(uiCopy`تحديد المتجر ${store.name}`, `Select ${store.name}`)}')).toBe(true);

    // Execute the actual Checkbox label expressions with the real display-copy
    // hook: adding the translation tag must not drop either locale or the store name.
    const file = ts.createSourceFile("management.tsx", management, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const labels: ts.Expression[] = [];
    function visit(node: ts.Node) {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === "Checkbox") {
        const label = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(file) === "aria-label");
        if (!label || !ts.isJsxAttribute(label) || !label.initializer || !ts.isJsxExpression(label.initializer) || !label.initializer.expression) {
          throw new Error("Every actual store selection Checkbox needs an accessible label");
        }
        labels.push(label.initializer.expression);
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
    expect(labels).toHaveLength(2);
    const actualLabels = labels.map(expression => new Function("text", "uiCopy", "store", ts.transpileModule(
      `return (${expression.getText(file)});`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
    ).outputText) as (text: (ar: string, en: string) => string, uiCopy: ReturnType<typeof useDisplayCopy>, store: { name: string }) => string);
    for (const locale of ["ar", "en"] as const) {
      for (const name of ["Synthetic Alpha", "متجر تجريبي باء"]) {
        let renderedLabels: string[] = [];
        function Probe() {
          const uiCopy = useDisplayCopy();
          const text = (ar: string, en: string) => locale === "ar" ? ar : en;
          renderedLabels = actualLabels.map(label => label(text, uiCopy, { name }));
          return null;
        }
        renderToStaticMarkup(createElement(DisplayLocaleContext.Provider, { value: locale }, createElement(Probe)));
        expect(renderedLabels).toEqual(locale === "ar"
          ? ["تحديد النتائج المعروضة", `تحديد المتجر ${name}`]
          : ["Select displayed results", `Select ${name}`]);
      }
    }
  });

  it("keeps unrouted legacy super-admin pages deleted", () => {
    for (const page of ["SuperAdminStores", "SuperAdminUsers", "SuperAdminSubscriptions"]) {
      expect(existsSync(path.resolve(root, `client/src/pages/${page}.tsx`))).toBe(false);
    }
  });
});
