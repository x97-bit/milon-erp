import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("page-open speed contract", () => {
  const vite = source("vite.config.ts");
  const server = source("server/index.ts");
  const app = source("client/src/App.tsx");
  const layout = source("client/src/components/AppLayout.tsx");
  const launcher = source("client/src/pages/StoreAppLauncher.tsx");
  const invoiceModal = source("client/src/components/InvoiceModal.tsx");
  // The retired ProfitReport page was replaced by Reports (+ Accounting financial analysis).
  const reportsPage = source("client/src/pages/Reports.tsx");
  const financialAnalysis = source("client/src/components/reports/FinancialAnalysis.tsx");
  const accounting = source("client/src/pages/Accounting.tsx");
  const hr = source("client/src/pages/HRManagement.tsx");
  const errorBoundary = source("client/src/components/ErrorBoundary.tsx");
  const main = source("client/src/main.tsx");

  it("downloads a page's shared chunks in parallel instead of one round trip at a time", () => {
    expect(vite).toContain("modulePreload: { polyfill: false }");
    expect(vite).not.toMatch(/modulePreload:\s*false/);
  });

  it("caches content-hashed assets for a year and keeps the HTML shell revalidated", () => {
    expect(server).toMatch(/app\.use\("\/assets", express\.static\(path\.join\(distPath, "assets"\), \{\s*maxAge: "365d",\s*immutable: true/);
    expect(server.indexOf('app.use("/assets"')).toBeLessThan(server.indexOf('maxAge: "1d"'));
    expect(server).toMatch(/app\.use\(express\.static\(distPath, \{[\s\S]*?setHeaders: setPublicStaticHeaders/);
    expect(server).toMatch(/app\.get\("\*", \(req, res\) => \{\s*res\.setHeader\("Cache-Control", PUBLIC_HTML_CACHE_CONTROL\)/);
  });

  it("reuses signed storage URLs instead of presigning every image request", () => {
    expect(server).toContain("const cached = getCachedPresign(key);");
    expect(server).toContain("rememberPresign(key, url)");
    // Private files stay excluded before any cache lookup.
    expect(server.indexOf('key.startsWith("backups/")')).toBeLessThan(server.indexOf("getCachedPresign(key)"));
  });

  it("keeps PDF, canvas and chart libraries out of the pages until they are used", () => {
    expect(invoiceModal).not.toMatch(/^import html2canvas/m);
    expect(invoiceModal).not.toMatch(/^import \{[^}]*CAIRO_FONT_BASE64[^}]*\} from/m);
    expect(invoiceModal).toContain('import("html2canvas")');
    expect(reportsPage).not.toMatch(/^import \{[^}]*\} from "@\/utils\/reportsHubExports"/m);
    expect(reportsPage).toContain('import("@/utils/reportsHubExports")');
    expect(reportsPage).not.toMatch(/^import [^\n]* from "(recharts|jspdf|html2canvas|exceljs)"/m);
    // Charts stay out of Accounting until «التحليل المالي» is opened.
    expect(accounting).toMatch(/lazy\(\(\) =>\s*import\("@\/components\/reports\/FinancialAnalysis"\)/);
    expect(accounting).not.toMatch(/^import [^\n]* from "@\/components\/reports\/FinancialAnalysis"/m);
    expect(financialAnalysis).not.toMatch(/^import [^\n]* from "@\/utils\/reportExports"/m);
    expect(hr).not.toMatch(/^import [^\n]* from "recharts"/m);
    expect(hr).not.toContain('HROverviewCharts');
    expect(hr).not.toContain('trpc.hr.');
    for (const workspace of ['HRPeopleWorkspace', 'HRAttendanceWorkspace', 'HRScheduleWorkspace', 'HRTimeOffWorkspace', 'HREntitlementsWorkspace', 'HRPayrollWorkspace']) {
      expect(hr).toContain(`lazy(() => import("@/components/hr/workspace/${workspace}"))`);
      expect(hr).not.toMatch(new RegExp(`^import [^\\n]*${workspace}[^\\n]* from`, 'm'));
    }
  });

  it("registers every store page for prefetch and warms them before the click", () => {
    const routes = [...app.matchAll(/<Route path=\{?"([^"]+)"\}?>/g)].map((match) => match[1]);
    const registered = new Set([...app.matchAll(/lazyRoute\([^\n]*\[([^\]]*)\]\)/g)].flatMap((match) => [...match[1].matchAll(/"([^"]+)"/g)].map((path) => path[1])));
    for (const route of ["/dashboard", "/sales", "/new-sale", "/inventory", "/purchases", "/debts", "/cash-register", "/accounting", "/account-statements", "/journal", "/reports", "/hr", "/settings"]) {
      expect(routes).toContain(route);
      expect(registered.has(route)).toBe(true);
    }
    expect(launcher).toContain("onPointerEnter={() => prefetchRoute(item.href)}");
    expect(launcher).toContain("onFocus={() => prefetchRoute(item.href)}");
    expect(launcher).toContain("onTouchStart={() => prefetchRoute(item.href)}");
    // Background warming follows the same permission filter as the launcher.
    expect(layout).toContain("prefetchRoutesWhenIdle(warmRoutesKey.split(\"|\"))");
    expect(layout).toMatch(/\(!item\.adminOnly \|\| isAdmin\) && \(!item\.employeeOnly \|\| !isAdmin\) && \(!item\.permission \|\| canView\(item\.permission\)\)/);
  });

  it("shows one immediate in-page loader for store pages instead of an empty timeout or full-screen loader", () => {
    const loader = source("client/src/components/WorkspaceRouteLoader.tsx");
    const storeRoutes = app.slice(app.indexOf("function StoreRoutes() {"), app.indexOf("function SuperAdminRoutes() {"));
    expect(storeRoutes).not.toContain("fallback={<PageLoader />}");
    expect(storeRoutes.match(/fallback=\{<RouteLoader \/>\}/g)?.length).toBeGreaterThanOrEqual(25);
    expect(loader).not.toMatch(/setTimeout|requestAnimationFrame|setVisible/);
    expect(loader).toContain('data-workspace-route-skeleton role="status"');
    expect(loader).toContain('aria-busy="true" aria-label={label}');
    expect(loader).toContain('{label}…</span>');
    expect(source("client/src/index.css")).toContain('@source "./components/WorkspaceRouteLoader.tsx";');
  });

  it("recovers a tab left open across a release with one reload", () => {
    expect(errorBoundary).toContain("isChunkLoadError(error) && reloadOnceForStaleChunks()");
    expect(main).toContain("installStaleChunkRecovery();");
  });
});
