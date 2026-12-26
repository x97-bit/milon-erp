/* @vitest-environment jsdom */
import { containsCode } from "./fixtures/sourceSyntaxContains";
import { evaluate, nodes, parse, ts, variable } from "./fixtures/css/sourceBehavior";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import { DisplayLocaleContext } from "@/lib/displayCopy";
import { loadSorani } from "@/lib/sorani";

const state = vi.hoisted(() => ({
  inputs: [] as { path: string; input: unknown }[],
  queries: {} as Record<string, unknown>,
  manage: true,
}));
function trpcNode(route = ""): any {
  return new Proxy(() => undefined, {
    get: (_target, property) => {
      const key = String(property);
      if (key === "useQuery") return (input: unknown) => {
        state.inputs.push({ path: route, input });
        return state.queries[route] ?? { data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
      };
      if (key === "useMutation") return () => ({ mutate: vi.fn(), isPending: false });
      if (key === "useUtils") return () => trpcNode("utils");
      if (key === "invalidate") return vi.fn();
      return trpcNode(route ? `${route}.${key}` : key);
    },
  });
}
vi.mock("@/lib/trpc", () => ({ trpc: trpcNode() }));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ canView: () => true, canManage: () => state.manage }),
}));
import { CustomerStatement } from "@/pages/AccountStatements";
import { HREmployees } from "@/components/hr/HREmployees";

let domRoot: Root | undefined;
let container: HTMLDivElement;
async function render(node: React.ReactNode, locale: "ar" | "ckb" = "ar") {
  if (!domRoot) {
    container = document.createElement("div");
    document.body.appendChild(container);
    domRoot = createRoot(container);
  }
  await act(async () => domRoot!.render(createElement(WorkspaceLocaleProvider, null,
    createElement(DisplayLocaleContext.Provider, { value: locale }, node))));
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.inputs = [];
  state.queries = {};
  state.manage = true;
  window.localStorage.setItem("milon-workspace-locale", "ar");
});
afterEach(async () => {
  await act(async () => domRoot?.unmount());
  domRoot = undefined;
  document.body.innerHTML = "";
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

/*
 * Design pass 4 source contracts. Each assertion corresponds to a defect found
 * in the isolated design-lab audit (synthetic store, 1440/390 viewports).
 */
const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx?|jsx?)$/.test(name)) out.push(full);
  }
  return out;
}

describe("design pass 4 contracts", () => {
  it("keeps sales row actions visible without hover", () => {
    const table = read("client/src/components/SalesTable.tsx");
    expect(table).not.toContain("sm:opacity-0 sm:group-hover:opacity-100");
    expect(containsCode(table, "data-table-actions"), "data-table-actions").toBe(true);
  });

  it("builds the statements customer directory on the server instead of a capped invoice fetch", () => {
    const page = read("client/src/pages/AccountStatements.tsx");
    const router = read("server/accountingRouter.ts");
    expect(page).not.toContain("trpc.sales.list.useQuery({ limit: 500 })");
    expect(containsCode(page, "trpc.accounting.statements.customers.useQuery(profileId ? { customerProfileId: profileId } : undefined)"), "profile-scoped directory query").toBe(true);
    expect(page).toMatch(/title=\{text\(\s*"تعذر تحميل قائمة العملاء",\s*"Unable to load customers"\s*\)\}/);
    expect(containsCode(page, "onRetry={() => void directory.refetch()}"), "onRetry={() => void directory.refetch()}").toBe(true);
    expect(router).toMatch(/customers: protectedProcedure\.use\(requirePermission\("accountingView"\)\)/);
  });

  it.each([undefined, "synthetic-profile-4"])("requests the server directory with profile %s and never fetches sales", async (profileId) => {
    await render(createElement(CustomerStatement, { profileId }));
    expect(state.inputs.filter(input => input.path === "accounting.statements.customers")).toEqual([
      { path: "accounting.statements.customers", input: profileId ? { customerProfileId: profileId } : undefined },
    ]);
    expect(state.inputs.some(input => input.path.startsWith("sales."))).toBe(false);
  });

  it("does not show stale customers or fake zero balances on directory failure and retries that query", async () => {
    const refetch = vi.fn();
    state.queries["accounting.statements.customers"] = {
      data: [{ name: "STALE-CUSTOMER", salesTotal: { IQD: 0 }, openDebt: { IQD: 0 }, openInstallments: { IQD: 0 } }],
      isLoading: false, isFetching: false, isError: true, refetch,
    };
    await render(createElement(CustomerStatement));
    expect(container.textContent).toContain("تعذر تحميل قائمة العملاء");
    expect(container.textContent).not.toContain("STALE-CUSTOMER");
    expect(container.querySelectorAll("button[aria-pressed]")).toHaveLength(0);
    const retry = Array.from(container.querySelectorAll("button")).find(button => button.textContent?.includes("إعادة المحاولة"));
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("shows installment money per currency instead of a cross-currency sum", () => {
    const page = read("client/src/pages/Installments.tsx");
    const router = read("server/installmentsInlineRouter.ts");
    expect(containsCode(router, "remainingByCurrency"), "remainingByCurrency").toBe(true);
    expect(containsCode(router, "collectedByCurrency"), "collectedByCurrency").toBe(true);
    expect(containsCode(page, "formatCurrencyPair(stats?.remainingByCurrency)"), "formatCurrencyPair(stats?.remainingByCurrency)").toBe(true);
    expect(page).not.toContain("(stats?.totalRemaining || 0).toLocaleString()");
  });

  it("uses flat Counter metric surfaces instead of filled gradient KPI cards", () => {
    const panel = read("client/src/components/counter/CounterPage.tsx");
    const pearlCss = read("client/src/styles/pearl-system.css");
    expect(containsCode(panel, '<section className={cn("counter-panel milon-v8-panel", className)}>'), '<section className={cn("counter-panel milon-v8-panel", className)}>').toBe(true);
    expect(pearlCss).toMatch(/\.pearl-scope :is\(\.counter-panel, \.counter-table-wrap, \.counter-summary, \.unified-card, \.workspace-metric\)\s*\{[^}]*background: var\(--pearl-surface\);[^}]*box-shadow: none;/);
    for (const path of ["client/src/pages/Debts.tsx", "client/src/pages/Suppliers.tsx", "client/src/pages/Installments.tsx", "client/src/pages/Warranties.tsx", "client/src/pages/Accessories.tsx"]) {
      const source = read(path);
      expect(containsCode(source, "CounterPage"), path).toBe(true);
      expect(source, path).toMatch(/<WorkspaceMetric\b|<CounterPanel\b|counter-summary|counter-panel/);
      expect(source, path).not.toMatch(/\bbg-gradient(?:-to-[\w-]+)?\b/);
      expect(source, path).not.toContain("text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02]");
    }
  });

  it("renders operational numbers with one Latin numeral system", () => {
    const offenders: string[] = [];
    for (const file of walk(join(root, "client/src"))) {
      const source = readFileSync(file, "utf8");
      if (/\.toLocaleString\(\)/.test(source)) offenders.push(`${file}: bare toLocaleString()`);
      if (/toLocale(Date|Time)?String\(\s*["']ar(-IQ)?["']/.test(source)) offenders.push(`${file}: Arabic locale without -u-nu-latn`);
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the warranty tab row wrapping instead of overflowing the page", () => {
    const page = read("client/src/pages/Warranties.tsx");
    expect(page).not.toContain('className="w-full max-w-lg mb-6 bg-secondary/80 p-1 rounded-xl h-12"');
    expect(containsCode(page, "flex-wrap"), "flex-wrap").toBe(true);
  });

  it("uses a quiet light maintenance queue header instead of the dark gradient banner", () => {
    const ui = read("client/src/components/maintenance/MaintenanceWorkspaceUi.tsx");
    expect(containsCode(ui, "data-maintenance-header"), "data-maintenance-header").toBe(true);
    const header = ui.slice(ui.indexOf("export function MaintenanceQueueHeader"), ui.indexOf("data-maintenance-header") + 200);
    expect(header).not.toMatch(/bg-gradient|from-slate-9|bg-slate-950/);
  });

  it("applies the workspace palette to portalled dialogs on operational pages", () => {
    const layout = read("client/src/components/AppLayout.tsx");
    const css = read("client/src/styles/workspace.css");
    expect(containsCode(layout, "milon-workspace-active"), "milon-workspace-active").toBe(true);
    expect(containsCode(css, "body.milon-workspace-active"), "body.milon-workspace-active").toBe(true);
  });

  it("gives every Radix primitive the product's RTL direction", () => {
    // Radix Tabs renders dir="ltr" on its root unless a direction is provided,
    // which flipped tab order and BiDi text inside maintenance, warranties,
    // HR, reports, debts, returns and admin.
    const app = read("client/src/App.tsx");
    expect(containsCode(app, 'import { DirectionProvider } from "@radix-ui/react-direction";'), 'import { DirectionProvider } from "@radix-ui/react-direction";').toBe(true);
    expect(containsCode(app, '<DirectionProvider dir="rtl">'), '<DirectionProvider dir="rtl">').toBe(true);
    expect(app.indexOf('<DirectionProvider dir="rtl">')).toBeLessThan(app.indexOf("<Router />"));
  });

  it("lists HR notifications only with HR permission and opens them in a dialog, not a route", () => {
    const bell = read("client/src/components/NotificationBell.tsx");
    expect(containsCode(bell, 'const canSeeHr = canView("hrEmployees")'), 'const canSeeHr = canView("hrEmployees")').toBe(true);
    expect(bell).toMatch(/hr\.notifications\.unreadCount\.useQuery\(undefined, \{\s*refetchInterval: 30000,\s*enabled: canSeeHr/);
    expect(containsCode(bell, "trpc.hr.notifications.list.useQuery(undefined, { enabled: open && includeHr })"), "trpc.hr.notifications.list.useQuery(undefined, { enabled: open && includeHr })").toBe(true);
    const bellAst = parse(bell);
    const hrQueries = nodes(bellAst, ts.isCallExpression).filter(call => call.expression.getText() === "trpc.hr.notifications.list.useQuery");
    expect(hrQueries).toHaveLength(1);
    for (const open of [false, true]) for (const includeHr of [false, true]) {
      expect(evaluate<{ enabled: boolean }>(hrQueries[0].arguments[1], { open, includeHr }).enabled).toBe(open && includeHr);
    }
    const openFeedItem = variable(bellAst, "openFeedItem");
    for (const keyboard of [false, true]) {
      const markEntryRead = vi.fn(), setOpen = vi.fn(), setSelectedHr = vi.fn(), navigate = vi.fn();
      const leave = vi.fn(() => true);
      const hrOpeningLocation = { current: "" }, hrFocusReturnAllowed = { current: false };
      const entry = { source: "hr", item: { id: "synthetic-hr", isRead: false, actionUrl: "/hr" } };
      evaluate<(entry: unknown, keyboard: boolean) => void>(openFeedItem, {
        markEntryRead, setOpen, setSelectedHr, navigate, hrOpeningLocation, hrFocusReturnAllowed,
        currentHref: "/sales", internalWorkspaceHref: (url: string) => url,
        confirmWorkspaceLeave: leave, supportTicketNotificationHref: () => null,
      })(entry, keyboard);
      expect(markEntryRead).toHaveBeenCalledWith(entry);
      expect(setOpen).toHaveBeenCalledWith(false);
      expect(setSelectedHr).toHaveBeenCalledWith(entry.item);
      expect(hrOpeningLocation.current).toBe("/sales");
      expect(hrFocusReturnAllowed.current).toBe(true);
      expect(navigate).not.toHaveBeenCalled();
      expect(leave).not.toHaveBeenCalled();
    }
    const dialog = read("client/src/components/HRNotificationDetailDialog.tsx");
    expect(containsCode(dialog, 'advance: "hrAdvances"'), 'advance: "hrAdvances"').toBe(true);
    expect(containsCode(dialog, "canView(PERMISSION_FOR_KIND[kind])"), "canView(PERMISSION_FOR_KIND[kind])").toBe(true);
  });

  it("keeps notification detail procedures store-scoped and permission-gated on the server", () => {
    const router = read("server/hrRouter.ts");
    for (const [permission, table] of [["hrAdvancesView", "hrAdvances"], ["hrLeavesView", "hrLeaveApplications"], ["hrRewardsView", "hrRewardsPenalties"]]) {
      const start = router.indexOf(`get: protectedProcedure.use(requirePermission("${permission}"))`);
      expect(start, permission).toBeGreaterThan(-1);
      expect(containsCode(router.slice(start, start + 420), `eq(schema.${table}.storeId, ctx.user.storeId)`), permission).toBe(true);
    }
  });

  it("places the shared dialog close button on the logical end edge", () => {
    const dialog = read("client/src/components/ui/dialog.tsx");
    expect(containsCode(dialog, "absolute top-3 end-3"), "absolute top-3 end-3").toBe(true);
    expect(dialog).not.toContain("top-4 right-4");
  });

  it("does not wrap hex/oklch theme variables in hsl()", () => {
    const offenders = walk(join(root, "client/src")).filter((file) => /hsl\(var\(--/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("keeps login inputs full-width with icons inside the logical start edge", () => {
    const login = read("client/src/pages/Login.tsx");
    const loginCss = read("client/src/styles/public-unified.css");
    const inputRule = loginCss.match(/\.milon-public \.login-input \{([^}]+)\}/)?.[1] ?? "";
    expect(containsCode(inputRule, "width: 100%;"), "width: 100%;").toBe(true);
    expect(containsCode(inputRule, "padding: 0 44px 0 16px;"), "padding: 0 44px 0 16px;").toBe(true);
    expect(containsCode(loginCss, ".milon-public .public-shell[dir=\"ltr\"] .login-field-icon { left: 16px; right: auto; }"), ".milon-public .public-shell[dir=\"ltr\"] .login-field-icon { left: 16px; right: auto; }").toBe(true);
    expect(containsCode(loginCss, ".milon-public .public-shell[dir=\"ltr\"] .login-password-toggle { right: 2px; left: auto; }"), ".milon-public .public-shell[dir=\"ltr\"] .login-password-toggle { right: 2px; left: auto; }").toBe(true);
    expect(containsCode(loginCss, ".login-password-input { padding-left: 52px; }"), ".login-password-input { padding-left: 52px; }").toBe(true);
    expect(login).not.toMatch(/absolute (left|right)-\d top-1\/2/);
    expect(containsCode(login, 'required dir="ltr" autoComplete="username"'), 'required dir="ltr" autoComplete="username"').toBe(true);
    expect(containsCode(login, 'required dir="ltr" autoComplete="current-password"'), 'required dir="ltr" autoComplete="current-password"').toBe(true);
  });

  it("renders public warranty and 404 screens in the Milon identity", () => {
    for (const path of ["client/src/pages/WarrantyVerify.tsx", "client/src/pages/NotFound.tsx"]) {
      const source = read(path);
      expect(containsCode(source, "MilonBrand"), path).toBe(true);
      expect(source, path).toMatch(/counter-(?:page|panel|toolbar|status)|var\(--counter-navy\)/);
      expect(source, path).not.toMatch(/\b(?:bg|text|from|to|border)-(?:blue|emerald|indigo)-\d/);
      expect(source, path).not.toContain("bg-clip-text");
    }
    expect(containsCode(read("client/src/pages/WarrantyVerify.tsx"), 'aria-label={loading ? text("جارٍ التحقق من الضمان", "Verifying the warranty") : text("تحقق من الضمان", "Verify the warranty")}'), 'aria-label={loading ? text("جارٍ التحقق من الضمان", "Verifying the warranty") : text("تحقق من الضمان", "Verify the warranty")}').toBe(true);
  });

  it("uses Arabic legal eyebrows without letter-spacing that breaks Arabic joining", () => {
    expect(read("client/src/pages/Terms.tsx")).not.toContain("TERMS OF SERVICE");
    expect(read("client/src/pages/Privacy.tsx")).not.toContain("PRIVACY POLICY");
    const layout = read("client/src/components/landing/LegalPageLayout.tsx");
    const eyebrowLine = layout.split("\n").find((line) => line.includes("{eyebrow}")) ?? "";
    expect(eyebrowLine).not.toMatch(/tracking-\[/);
  });

  it("gives icon-only operational buttons an accessible name", () => {
    // Heuristic: a <Button size="icon"> whose only child is a single icon element
    // must carry aria-label/title (screen readers otherwise announce "button").
    const offenders: string[] = [];
    const pattern = /<Button\b([^>]*\bsize="icon"[^>]*)>\s*<[A-Z][A-Za-z0-9]*\b[^>]*\/>\s*<\/Button>/g;
    for (const file of walk(join(root, "client/src"))) {
      if (file.includes("/components/ui/")) continue;
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(pattern)) {
        if (!/aria-label|title=|aria-labelledby/.test(match[1])) {
          offenders.push(`${file.replace(root, "")}:${source.slice(0, match.index).split("\n").length}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps HR employee row actions reachable without hover", () => {
    const employees = read("client/src/components/hr/HREmployees.tsx");
    expect(containsCode(employees, 'aria-label={uiCopy("إجراءات الموظف")}'), "localized employee actions accessible name").toBe(true);
    expect(containsCode(employees, "const uiCopy = useDisplayCopy();"), "real display-copy hook").toBe(true);
    expect(employees).not.toContain("opacity-0 group-hover:opacity-100");
  });

  it.each([ ["ar", "إجراءات الموظف"], ["ckb", "کردارەکانی کارمەند"] ] as const)("keeps a named, enabled HR action trigger in %s without a hover event", async (locale, label) => {
    await loadSorani();
    state.queries["hr.employees.list"] = {
      data: [{ id: "employee-4", name: "Synthetic employee", status: "active", employmentType: "full_time", baseSalary: 0 }],
      isLoading: false,
    };
    await render(createElement(HREmployees), locale);
    const trigger = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(trigger).not.toBeNull();
    expect(trigger!.disabled).toBe(false);
    expect(trigger!.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger!.className).not.toMatch(/opacity-0|invisible|(?:^|\s)hidden(?:\s|$)/);
    expect(trigger!.closest('[hidden], [aria-hidden="true"]')).toBeNull();
    state.manage = false;
    await render(createElement(HREmployees), locale);
    expect(container.querySelector('button[aria-haspopup="menu"]')).toBeNull();
  });
});
