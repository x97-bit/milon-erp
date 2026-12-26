import { historicBytes, releaseBytes } from "./fixtures/rc2/releaseProof";
import { execFileSync } from "node:child_process";

import { containsCode } from "./fixtures/sourceSyntaxContains";
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { evaluate, jsxCallbacks, namedFunction, nodes, parse, ReactTree, ts, variable } from "./fixtures/css/sourceBehavior";

// The archival proof remains pinned; live invariants below read clientFile independently.
const approvedRevision = "7f154359c07306d1fe6d5a0279b504bc3d820214";
const approvedBytes = (file: string) => execFileSync("git", ["show", `${approvedRevision}:${file}`], { maxBuffer: 2 * 1024 * 1024 });
const originalUi = (file: string) => historicBytes(file, approvedBytes(file)).toString("utf8");
const releaseUi = (file: string) => releaseBytes(file, approvedBytes(file)).toString("utf8");
const approvedUi = (file: string) => approvedBytes(file).toString("utf8");

const clientFile = (relativePath: string) => fs.readFileSync(
  path.join(import.meta.dirname, "../client/src", relativePath),
  "utf8",
);

describe("internal navigation and progressive loading contract", () => {
  it("groups financial destinations while preserving each direct route", () => {
    const source = clientFile("config/storeNavigation.ts");
    expect(containsCode(source, 'group?: "finance"'), 'group?: "finance"').toBe(true);
    for (const route of ["/installments", "/debts", "/cash-register", "/accounting", "/account-statements", "/journal", "/reports"]) {
      expect(containsCode(source, `href: "${route}"`), `href: "${route}"`).toBe(true);
    }
  });

  it("uses idle role-aware prefetching without globally loading operational lists", () => {
    const source = clientFile("components/GlobalPrefetcher.tsx");
    const scheduling = clientFile("lib/lazyRoute.ts");
    const layout = clientFile("components/AppLayout.tsx");
    expect(containsCode(scheduling, "requestIdleCallback")).toBe(true);
    expect(containsCode(scheduling, "connection.saveData")).toBe(true);
    expect(layout).toContain("prefetchRoutesWhenIdle");
    expect(layout).toContain("canView(item.permission)");
    expect(layout).toContain("!item.adminOnly || isAdmin");
    // No background financial summary even for admins: no private data warmup.
    expect(source).not.toMatch(/trpc|sessionStorage|accounting\.overview|\.prefetch\(/);
    expect(source).not.toContain("utils.sales.list.prefetch()");
    expect(source).not.toContain("utils.inventory.list.prefetch()");
    expect(source).not.toContain("utils.supplierPurchases.list.prefetch()");

    const launcher = clientFile("pages/StoreAppLauncher.tsx");
    expect(containsCode(launcher, '<LauncherAppIcon href={item.href} icon={item.icon} eager={index < 6} />'), 'only the first six visible icons load eagerly').toBe(true);
    expect(launcher).not.toContain('src={item.iconAsset}');
    expect(containsCode(launcher, 'const visibleItems = sections.flatMap(section => section.items)'), 'one permission-derived grid in original category order').toBe(true);
    const icon = clientFile("components/launcher/LauncherAppIcon.tsx");
    expect(icon).toContain('loading={eager ? "eager" : "lazy"}'); expect(icon).toContain('decoding="async"');
    expect(icon).toContain('width={160}'); expect(icon).toContain('height={160}');
    expect(icon).toContain('kind="application"'); expect(icon).toContain('onError={() => setImageFailed(true)}');
    expect(icon).not.toMatch(/fetch\s*\(|localStorage|sessionStorage|requestAnimationFrame|setInterval|setTimeout|framer-motion/);
    expect(launcher).not.toMatch(/requestAnimationFrame|setInterval|setTimeout|framer-motion/);
    expect(containsCode(launcher, 'onPointerEnter={() => prefetchRoute(item.href)}'), 'onPointerEnter={() => prefetchRoute(item.href)}').toBe(true);
    expect(containsCode(launcher, 'onFocus={() => prefetchRoute(item.href)}'), 'onFocus={() => prefetchRoute(item.href)}').toBe(true);
    expect(containsCode(launcher, 'onTouchStart={() => prefetchRoute(item.href)}'), 'onTouchStart={() => prefetchRoute(item.href)}').toBe(true);
  });

  it("loads only the active accounting section and renders a retryable error state", () => {
    const source = clientFile("pages/Accounting.tsx");
    const dataSource = clientFile("components/accounting/useAccountingData.ts");
    const overviewSource = clientFile("components/accounting/OverviewTab.tsx");
    expect(containsCode(dataSource, '{ enabled: activeTab === "overview" }'), '{ enabled: activeTab === "overview" }').toBe(true);
    expect(containsCode(dataSource, '{ enabled: activeTab === "expenses" && !sectionInvalid }'), 'expenses requires the active tab AND a valid financial date range').toBe(true);
    expect(containsCode(dataSource, '{ enabled: activeTab === "reports" && !sectionInvalid }'), 'reports requires the active tab AND a valid financial date range').toBe(true);
    const accounting = namedFunction(parse(dataSource), "useAccountingData");
    const queries = nodes(accounting, ts.isCallExpression).filter(call => call.expression.getText().endsWith(".useQuery"));
    const queryTabs = [
      ["trpc.accounting.overview.useQuery", "overview"],
      ["trpc.accounting.expenses.list.useQuery", "expenses"],
      ["trpc.accounting.reports.period.useQuery", "reports"],
      ["trpc.accounting.receivables.useQuery", "receivables"],
      ["trpc.accounting.periods.list.useQuery", "periods"],
      ["trpc.accounting.reports.consolidated.useQuery", null],
    ] as const;
    expect(queries).toHaveLength(queryTabs.length);
    for (const activeTab of ["overview", "expenses", "reports", "analysis", "receivables", "periods"]) {
      for (const sectionInvalid of [false, true]) {
        for (const [queryName, tab] of queryTabs) {
          const matches = queries.filter(call => call.expression.getText() === queryName);
          expect(matches, queryName).toHaveLength(1);
          const options = evaluate<{ enabled: boolean }>(matches[0].arguments[1], { activeTab, sectionInvalid });
          expect(options.enabled, `${queryName}: ${activeTab}, invalid=${sectionInvalid}`).toBe(tab !== null && activeTab === tab && (!(tab === "expenses" || tab === "reports") || !sectionInvalid));
        }
      }
      const refetches: string[] = [];
      const queryState = Object.fromEntries(["overview", "expensesList", "periodReport", "receivables", "accountingPeriods"].map(name => [name, {
        error: `${name}-error`, isLoading: false, isFetching: false,
        refetch: () => { refetches.push(name); },
      }]));
      const selectedQuery = { overview: "overview", expenses: "expensesList", reports: "periodReport", receivables: "receivables", periods: "accountingPeriods" }[activeTab];
      expect(evaluate(variable(accounting, "activeQueryError"), { activeTab, ...queryState })).toBe(selectedQuery ? `${selectedQuery}-error` : null);
      evaluate<() => void>(variable(accounting, "retryActiveQuery"), { activeTab, ...queryState })();
      expect(refetches).toEqual(selectedQuery ? [selectedQuery] : []);
      for (const name of Object.keys(queryState)) {
        for (const pending of ["isLoading", "isFetching"] as const) {
          const states = { ...queryState, [name]: { ...queryState[name], [pending]: true } };
          expect(evaluate(variable(accounting, "activeQueryLoading"), { activeTab, ...states })).toBe(selectedQuery === name);
        }
      }
    }
    expect(containsCode(source, "تعذر تحميل هذا القسم"), "تعذر تحميل هذا القسم").toBe(true);
    expect(containsCode(source, "retryActiveQuery"), "retryActiveQuery").toBe(true);
    expect(containsCode(overviewSource, "الفترة المختارة بلا حركة مالية"), "الفترة المختارة بلا حركة مالية").toBe(true);
    const overview = namedFunction(parse(overviewSource), "OverviewTab");
    const missingOverview = nodes(overview, ts.isIfStatement).find(node => node.expression.getText() === "!overview");
    expect(missingOverview).toBeDefined();
    const failure = evaluate(missingOverview!.thenStatement.statements[0].expression, {
      React: ReactTree, AccountingReportFailure: "AccountingReportFailure", onRetry: () => {},
    });
    expect(failure).toMatchObject({ type: "AccountingReportFailure", props: { path: "accounting.overview", onRetry: expect.any(Function) } });
    expect(containsCode(clientFile("components/accounting/ReceivablesTab.tsx"), "لا توجد بيانات ذمم مفتوحة"), "لا توجد بيانات ذمم مفتوحة").toBe(true);
  });

  it("groups report tabs and blocks temporary totals behind loading and error states", () => {
    // «الإحصائيات والأرباح» (/stats) was retired; its operational reports now live in /reports.
    const source = clientFile("pages/Reports.tsx");
    for (const group of ["المبيعات", "المشتريات", "المرتجعات", "المخزن والجرد"]) {
      expect(containsCode(source, `ar: "${group}"`), `ar: "${group}"`).toBe(true);
    }
    for (const key of ["sales", "purchases", "returns", "stock"]) {
      expect(containsCode(source, `enabled: canQuery && active === "${key}"`), `only the active ${key} report queries`).toBe(true);
    }
    expect(containsCode(source, "const canQuery = !permissionsLoading && !permissionsError && rangeError === null;"), "no query before permissions or with an invalid range").toBe(true);
    expect(containsCode(source, "تعذر تحميل تقرير"), "تعذر تحميل تقرير").toBe(true);
    expect(containsCode(source, "لم تُعرض أرقام جزئية."), "no partial figures on error").toBe(true);
    expect(source.indexOf("activeQuery?.isError")).toBeLessThan(source.indexOf("document.metrics.map"));
    expect(containsCode(source, 'navigate(`/reports?${next.toString()}`, { replace: true })'), "tab state stays in the URL").toBe(true);
    expect(containsCode(source, "لا توجد سجلات في هذه الفترة."), "لا توجد سجلات في هذه الفترة.").toBe(true);
    expect(containsCode(source, 'import("@/utils/reportsHubExports")'), "exports load lazily").toBe(true);
    const redirect = clientFile("pages/StatsRedirect.tsx");
    expect(containsCode(redirect, "navigate(resolveStatsRedirect(search), { replace: true })"), "old /stats links redirect").toBe(true);
  });
  it("applies the global request budget to API traffic rather than frontend assets", () => {
    const source = fs.readFileSync(path.join(import.meta.dirname, "index.ts"), "utf8");
    expect(containsCode(source, 'app.use("/api", globalLimiter)'), 'app.use("/api", globalLimiter)').toBe(true);
    expect(source).not.toContain("app.use(globalLimiter)");
  });

  it("keeps one shell-owned Return, from the historical rail to the current header, with no sidebar or duplicate", () => {
    const source = clientFile("components/AppLayout.tsx");
    const navigationCss = clientFile("styles/workspace-navigation.css");
    const rail = originalUi("client/src/components/AppLayout.tsx");
    expect(releaseUi("client/src/components/AppLayout.tsx")).toBe(approvedUi("client/src/components/AppLayout.tsx"));
    const pageReturn = clientFile("contexts/WorkspacePageReturn.tsx");
    const counterPage = clientFile("components/counter/CounterPage.tsx");
    expect(source).not.toContain("Sidebar"); expect(source).not.toContain("MobileBottomNav");
    const history = clientFile("lib/workspaceHistory.ts");
    expect(containsCode(source, 'const tracker = trackWorkspaceHistory()')).toBe(true);
    expect(containsCode(source, 'window.history.back()')).toBe(true);
    expect(containsCode(source, 'else setLocation(destination, { replace: true })')).toBe(true);
    expect(source).not.toMatch(/sessionStorage|saveStoreHistory|STORE_HISTORY_KEY/);
    expect(history).toContain('entries.get(index - 1) ?? null');
    expect(history).not.toMatch(/(?:window\.)?sessionStorage\s*\.|document\.referrer/);
    expect(containsCode(source, 'const showPageReturn = !isLauncher && location !== "/new-sale";')).toBe(true);
    expect((source.match(/<PageReturnButton\b/g) || [])).toHaveLength(1);
    expect(containsCode(rail, '<PageReturnContext.Provider value={!isLauncher && location !== "/new-sale" ? handleBack : null}>')).toBe(true);
    expect(containsCode(rail, '<div className="xm-page-context-rail print:hidden" hidden={!showPageReturn}>')).toBe(true);
    // 7509346 moved the same single, conditional action into the persistent header.
    const header = source.slice(source.indexOf('<header '), source.indexOf('</header>'));
    expect(containsCode(header, '{showPageReturn && <PageReturnContext.Provider value={handleBack}><PageReturnButton /></PageReturnContext.Provider>}')).toBe(true);
    expect(header).toContain('inert={location === "/new-sale"}');
    expect(source).not.toContain('xm-page-context-rail');
    expect(releaseUi("client/src/contexts/WorkspacePageReturn.tsx")).toBe(approvedUi("client/src/contexts/WorkspacePageReturn.tsx"));
    expect(releaseUi("client/src/lib/workspaceHistory.ts")).toBe(approvedUi("client/src/lib/workspaceHistory.ts"));
    expect(releaseUi("client/src/styles/workspace-navigation.css")).toBe(approvedUi("client/src/styles/workspace-navigation.css"));
    expect(releaseUi("client/src/styles/pearl-system.css")).toBe(approvedUi("client/src/styles/pearl-system.css"));
    expect(counterPage).not.toMatch(/PageReturnButton|PageReturnContext|xm-page-return/);
    expect(containsCode(pageReturn, 'const goBack = useContext(PageReturnContext)')).toBe(true);
    expect(containsCode(pageReturn, 'if (!goBack) return null')).toBe(true);
    expect(containsCode(pageReturn, "text('العودة إلى الصفحة السابقة', 'Back to previous page')")).toBe(true);
    expect(containsCode(pageReturn, 'onClick={goBack} aria-label={label} title={label}')).toBe(true);
    expect((pageReturn.match(/<button\b/g) || [])).toHaveLength(1);
    expect(pageReturn).toContain('type="button"'); expect(pageReturn).toContain('className="xm-page-return print:hidden"');
    expect(source).not.toContain('pearl-header-back'); expect(source).not.toContain('milon-v8-mobile-back');
    expect(navigationCss).toMatch(/\.xm-page-return\s*\{[^}]*min-height:\s*44px;/);
    expect(navigationCss).toContain('.xm-page-context-rail, .xm-page-return { display: none !important; }');
    expect(containsCode(clientFile("styles/pearl-system.css"), '.pearl-subnav { padding-inline: 16px; }')).toBe(true);
  });

  it("keeps permission-scoped section destinations without a duplicated work-group row, leaving history and logout intact", () => {
    const layout = clientFile("components/AppLayout.tsx");
    expect(containsCode(layout, 'allNavItems'), 'allNavItems').toBe(true);
    expect(containsCode(layout, '(!item.adminOnly || isAdmin)'), '(!item.adminOnly || isAdmin)').toBe(true);
    expect(containsCode(layout, '(!item.permission || canView(item.permission))'), '(!item.permission || canView(item.permission))').toBe(true);
    expect(containsCode(layout, '(!item.employeeOnly || !isAdmin)'), '(!item.employeeOnly || !isAdmin)').toBe(true);
    expect(containsCode(layout, 'permissionsLoading ? [] : allNavItems'), 'permissionsLoading ? [] : allNavItems').toBe(true);
    expect(containsCode(layout, 'pearlNavigationGroups(navigationItems)'), 'pearlNavigationGroups(navigationItems)').toBe(true);
    expect(layout).not.toContain('className="pearl-context"');
    expect(layout).not.toContain('groups.map(group => <Link');
    const dock = originalUi("client/src/components/AppLayout.tsx");
    expect(containsCode(dock, '<WorkspaceDock'), 'the archived shell rendered the extracted dock').toBe(true);
    expect(containsCode(dock, 'label={text("وجهات القسم", "Section destinations")}'), 'the parent owns the bilingual navigation landmark name').toBe(true);
    expect(containsCode(dock, 'items={currentGroup.items.map(item => ({ href: item.href, label: text(item.label, item.labelEn || item.label) }))}'), 'dock destinations come only from the permission-filtered current group').toBe(true);
    expect(containsCode(dock, 'activeHref={currentSection?.href}'), 'nested routes retain their matching section').toBe(true);
    expect(containsCode(dock, 'onWarm={prefetchRoute}'), 'the real route prefetcher is passed to the dock').toBe(true);
    // Current component renders only the items of the selected permitted family.
    const shortcuts = clientFile("components/WorkspaceShortcuts.tsx");
    expect(releaseUi("client/src/components/WorkspaceShortcuts.tsx")).toBe(approvedUi("client/src/components/WorkspaceShortcuts.tsx"));
    expect(releaseUi("client/src/components/AppLayout.tsx")).toBe(approvedUi("client/src/components/AppLayout.tsx"));
    expect(layout.match(/<WorkspaceShortcuts\b/g)).toHaveLength(1);
    expect(layout).not.toContain('<WorkspaceDock');
    expect(layout).toContain('<WorkspaceShortcuts groups={groups} current={currentSection?.href ?? location}');
    expect(layout).toContain('location.startsWith(`${item.href}/`)');
    expect(layout).toContain('second.href.length - first.href.length');
    expect(layout).toContain('{location !== "/new-sale" && shortcuts}');
    for (const invariant of ['groups.find((g) => g.items.some((it) => it.href === current))',
      'groups.find((g) => g.id === choice) ?? here', 'if (!groups.length) return null',
      'aria-label={text("اختصارات المتجر", "Store shortcuts")}', 'aria-labelledby={selected ? base + selected.id : undefined}',
      'selected?.items.map((it) =>', 'text(it.label, it.labelEn || it.label)', 'href={it.href}',
      'aria-current={it.href === current ? "page" : undefined}', 'onFocus={() => prefetchRoute(it.href)}',
      'onTouchStart={() => prefetchRoute(it.href)}', 'if (isPlainWorkspaceClick(e)) onIntent(it.href)']) {
      expect(shortcuts, invariant).toContain(invariant);
    }
    expect(shortcuts.match(/prefetchRoute\(it.href\)/g)).toHaveLength(3);
    expect(containsCode(layout, 'href="/dashboard"'), 'href="/dashboard"').toBe(true);
    expect(layout).not.toContain('className="counter-desktop-sidebar print:hidden"');
    expect(containsCode(dock, 'className="counter-store-drawer pearl-apps-drawer"'), 'className="counter-store-drawer pearl-apps-drawer"').toBe(true);
    expect(containsCode(dock, '<CounterStoreNavigation {...navigationProps} onNavigate={() => setMenuOpen(false)}'), '<CounterStoreNavigation {...navigationProps} onNavigate={() => setMenuOpen(false)}').toBe(true);
    expect(layout).toContain('className={`counter-store-drawer pearl-apps-drawer ${styles.appsDrawer}`}');
    expect(layout).toContain('<CounterStoreNavigation searchRef={drawerSearch} {...navigationProps} onNavigate={() => setMenuOpen(false)}');
    expect(containsCode(layout, 'loading: permissionsLoading' ), 'loading: permissionsLoading').toBe(true);
    expect(containsCode(layout, 'footer: <LogoutFooter isLoggingOut={isLoggingOut} onLogout={handleLogout} />'), 'footer: <LogoutFooter isLoggingOut={isLoggingOut} onLogout={handleLogout} />').toBe(true);
  });

  it("never presents a failed inventory summary as a real zero, and preserves every original row action", () => {
    const hook = clientFile("hooks/useInventoryStore.ts");
    const inventory = clientFile("pages/Inventory.tsx");
    const actions = clientFile("components/inventory/InventoryRowActions.tsx");
    expect(containsCode(hook, 'hasQueryError: listError || summaryError'), 'hasQueryError: listError || summaryError').toBe(true);
    expect(containsCode(hook, 'retryQueries: () => Promise.all([refetchList(), refetchSummary()])'), 'retryQueries: () => Promise.all([refetchList(), refetchSummary()])').toBe(true);
    expect(inventory).toMatch(/const isResultsPending\s*=\s*isLoading\s*\|\|\s*isSummaryLoading\s*\|\|\s*isRefreshing\s*\|\|\s*searchQuery !== debouncedSearchQuery;/);
    expect(containsCode(inventory, 'const canShowInventory = !isResultsPending && !hasQueryError;'), 'const canShowInventory = !isResultsPending && !hasQueryError;').toBe(true);
    expect(containsCode(inventory, 'const typeStats = canShowInventory ? summary : null;'), 'const typeStats = canShowInventory ? summary : null;').toBe(true);
    for (const field of ['phones', 'accessories', 'spareParts', 'totalItems']) {
      expect(containsCode(inventory, `typeStats?.${field} ?? "—"`), `typeStats?.${field} ?? "—"`).toBe(true);
    }
    expect(containsCode(inventory, '{hasQueryError ? ('), '{hasQueryError ? (').toBe(true);
    expect(containsCode(inventory, ') : isResultsPending ? ('), ') : isResultsPending ? (').toBe(true);
    expect(containsCode(inventory, '{canShowInventory && pagination && pagination.totalPages > 1 && ('), '{canShowInventory && pagination && pagination.totalPages > 1 && (').toBe(true);
    expect(inventory).not.toContain('<PageSkeleton');
    expect(containsCode(inventory, 'xl:grid-cols-4'), 'xl:grid-cols-4').toBe(true);
    expect(containsCode(inventory, 'قيم المخزون — الكلفة والبيع'), 'قيم المخزون — الكلفة والبيع').toBe(true);
    expect(containsCode(inventory, 'aria-expanded={showLowStockPanel}'), 'aria-expanded={showLowStockPanel}').toBe(true);
    expect(containsCode(inventory, 'const canManageInventory = permissions.inventoryManage;'), 'const canManageInventory = permissions.inventoryManage;').toBe(true);
    // The count workflow now clears stale damage/loss mode, error and notes.
    // Execute every real row/detail callback instead of requiring adjacency.
    const inventoryAst = parse(inventory);
    const countCallbacks = jsxCallbacks(inventoryAst, "onCount").filter(callback => callback.getText().includes("setStockCountItem"));
    expect(countCallbacks).toHaveLength(3); // mobile row, desktop row, selected detail
    for (const [index, callback] of countCallbacks.entries()) {
      for (const canManageInventory of [false, true]) {
        for (const quantity of [undefined, 0, 7]) {
          const item = { id: "synthetic-row", quantity };
          const selectedItem = { id: "synthetic-detail", quantity };
          const updates: unknown[] = [];
          const setters = Object.fromEntries(["setStockOperation", "setCountError", "setStockCountNotes", "setStockCountItem", "setPhysicalQuantity"].map(name => [name, (value: unknown) => updates.push([name, value])]));
          evaluate<() => void>(callback, { canManageInventory, item, selectedItem, ...setters })();
          expect(updates, `count callback ${index}, grant=${canManageInventory}`).toEqual(canManageInventory ? [
            ["setStockOperation", "count"], ["setCountError", ""], ["setStockCountNotes", ""],
            ["setStockCountItem", index === 2 ? selectedItem : item], ["setPhysicalQuantity", String(quantity ?? 0)],
          ] : []);
        }
      }
    }
    expect(inventory).toMatch(/onMaintenance=\{\(\) =>\s*openSendToMaintenance\(item\)\s*\}/);
    expect(inventory).toMatch(/const canSendToMaintenance\s*=\s*canManageInventory && permissions\.purchasesManage;/);
    const maintenanceDialog = clientFile("components/v4containerInventoryMaintenance.tsx");
    expect(containsCode(inventory, 'import { InventoryMaintenanceDialog } from "@/components/v4containerInventoryMaintenance"')).toBe(true);
    expect(inventory).toContain('<InventoryMaintenanceDialog');
    expect(containsCode(maintenanceDialog, 'trpc.supplierPurchases.sendToMaintenance.useMutation'), 'native maintenance write retains its extracted owner').toBe(true);
    expect(inventory).toMatch(/onDelete=\{\(\) => \{\s*if \(canManageInventory\)\s*setDeleteId\(item\.id\);\s*\}\}/);
    for (const canManageInventory of [false, true]) {
      for (const purchasesManage of [false, true]) {
        expect(evaluate(variable(inventoryAst, "canSendToMaintenance"), { canManageInventory, permissions: { purchasesManage } })).toBe(canManageInventory && purchasesManage);
      }
      const callbacks = jsxCallbacks(inventoryAst, "onDelete").filter(callback => callback.getText().includes("setDeleteId"));
      expect(callbacks).toHaveLength(3);
      for (const [index, callback] of callbacks.entries()) {
        const deleted: string[] = [];
        evaluate<() => void>(callback, { canManageInventory, item: { id: "row" }, selectedItem: { id: "detail" }, setDeleteId: (id: string) => deleted.push(id) })();
        expect(deleted).toEqual(canManageInventory ? [index === 2 ? "detail" : "row"] : []);
      }
    }
    const maintenanceCallbacks = jsxCallbacks(inventoryAst, "onMaintenance");
    expect(maintenanceCallbacks).toHaveLength(3);
    for (const [index, callback] of maintenanceCallbacks.entries()) {
      const opened: unknown[] = [];
      const item = { id: "synthetic-row" }; const selectedItem = { id: "synthetic-detail" };
      evaluate<() => void>(callback, { item, selectedItem, openSendToMaintenance: (value: unknown) => opened.push(value) })();
      expect(opened).toEqual([index === 2 ? selectedItem : item]);
    }
    expect(containsCode(inventory, 'if (!canSendToMaintenance)')).toBe(true);
    expect(containsCode(inventory, 'if (!canShowInventory)')).toBe(true);
    expect(containsCode(actions, 'aria-label={`${text("تعديل", "Edit")} ${name}`}'), 'aria-label={`${text("تعديل", "Edit")} ${name}`}').toBe(true);
    expect(containsCode(actions, 'aria-label={`${text("إجراءات", "Actions")} ${name}`}'), 'aria-label={`${text("إجراءات", "Actions")} ${name}`}').toBe(true);
    for (const action of ['جرد فعلي', 'إرسال للصيانة', '{text("حذف", "Delete")} {name}']) expect(containsCode(actions, action), action).toBe(true);
    for (const handler of ['onSelect={onCount}', 'onSelect={onMaintenance}', 'onClick={onEdit}', 'onSelect={onDelete}']) expect(containsCode(actions, handler), handler).toBe(true);
  });

  it("shows page-scoped sales and supplier purchases, not cached finance data on failed or pending requests", () => {
    const sales = clientFile("pages/Home.tsx");
    expect(containsCode(sales, 'registerView === "active" && !isError'), 'registerView === "active" && !isError').toBe(true);
    expect(containsCode(sales, 'if (isLoading && !registerHasLoaded.current && !salesDateInvalid && !isError && registerView === "active")'), 'cold start only; retained controls must not mask invalid dates or errors').toBe(true);
    const salesAst = parse(sales);
    const loadingGuards = nodes(salesAst, ts.isIfStatement).filter(statement => statement.expression.getText().includes("registerHasLoaded.current"));
    expect(loadingGuards).toHaveLength(1);
    const summaries = nodes(salesAst, ts.isJsxSelfClosingElement).filter(node => node.tagName.getText() === "SalesRegisterSummary1218");
    expect(summaries).toHaveLength(1);
    const summaryGate = summaries[0].parent;
    expect(ts.isBinaryExpression(summaryGate)).toBe(true);
    for (const isLoading of [false, true]) for (const loaded of [false, true])
    for (const salesDateInvalid of [false, true]) for (const isError of [false, true])
    for (const registerView of ["active", "archive"]) for (const isFetching of [false, true]) {
      const bindings = { isLoading, registerHasLoaded: { current: loaded }, salesDateInvalid, isError, registerView, isFetching };
      expect(evaluate(loadingGuards[0].expression, bindings)).toBe(isLoading && !loaded && !salesDateInvalid && !isError && registerView === "active");
      for (const summary of [null, { total: 90000 }]) {
        const rendered = evaluate(summaryGate, { ...bindings, summary, React: ReactTree, SalesRegisterSummary1218: "SalesRegisterSummary1218" });
        expect(Boolean(rendered), `summary: ${JSON.stringify({ ...bindings, summary })}`).toBe(registerView === "active" && !salesDateInvalid && !isError && !isFetching && summary !== null);
        if (rendered) expect(rendered).toMatchObject({ type: "SalesRegisterSummary1218", props: { summary } });
      }
    }
    expect(containsCode(sales, 'isLoading={isFetching}')).toBe(true);
    expect(containsCode(sales, '!isError && !isFetching')).toBe(true);
    // Page-scoped CSV/PDF exports moved to «التقارير»; the sales page links to the full report instead.
    expect(containsCode(sales, '<Link href="/reports?tab=sales" data-report-link="sales">'), 'sales report link').toBe(true);
    expect(sales).not.toMatch(/exportToCSV|exportToPDF|jspdf/);
    expect(containsCode(sales, 'hasActiveFilters={hasActiveSalesFilters}'), 'hasActiveFilters={hasActiveSalesFilters}').toBe(true);

    const purchases = clientFile("pages/SupplierPurchases.tsx");
    expect(containsCode(purchases, 'const hasPrimaryError = purchasesError || suppliersError'), 'const hasPrimaryError = purchasesError || suppliersError').toBe(true);
    expect(containsCode(purchases, 'if (hasPrimaryError)'), 'if (hasPrimaryError)').toBe(true);
    expect(purchases).toMatch(/const isLoading\s*=\s*loadingPurchases\s*\|\|\s*loadingSuppliers\s*\|\|\s*refreshingPurchases\s*\|\|\s*refreshingSuppliers;/);
    expect(purchases.indexOf('if (hasPrimaryError)')).toBeLessThan(purchases.indexOf('if (isLoading && !hasLoadedPrimary.current)'));
    expect(purchases).toMatch(/aria-label=\{text\(\s*"مؤشرات صفحة المشتريات الحالية",\s*"Current purchase page metrics"\s*\)\}/);
    expect(containsCode(purchases, 'purchaseActions(purchase)'), 'purchaseActions(purchase)').toBe(true);
    expect(containsCode(purchases, 'createPayment.isPending || paymentsError || loadingPayments || refreshingPayments || !paymentSupplierId || paymentFormData.amountOriginal <= 0 || paymentUnresolved || isLoading || hasPrimaryError || !selectedPaymentSupplier || !paymentAmountValid || !Number.isFinite(outstanding) || paymentFormData.amountOriginal > outstanding || (paymentFormData.paymentMethod === "bank_transfer" && paymentFormData.reference.trim().length < 3)'), 'retain original payment blockers and require the stronger current validation').toBe(true);
    const actions = clientFile("components/purchases/PurchaseRowActions.tsx");
    expect(containsCode(actions, 'canSendToMaintenance &&'), 'canSendToMaintenance &&').toBe(true);
    expect(containsCode(actions, 'canDelete &&'), 'canDelete &&').toBe(true);
    expect(containsCode(actions, 'aria-label={`${text("تعديل سعر", "Edit price for")} ${name}`}'), 'aria-label={`${text("تعديل سعر", "Edit price for")} ${name}`}').toBe(true);
  });

  it("preserves permission-limited HR and two daily repair workspaces with optional reports", () => {
    // Financial sections moved verbatim from the retired ProfitReport page into Accounting → «التحليل المالي».
    const reports = clientFile("components/reports/FinancialAnalysis.tsx");
    for (const title of ["تعذر تحميل التدفق النقدي", "تعذر تحميل الذمم المدينة", "تعذر تحميل تقرير الصيانة الشهري"]) {
      expect(containsCode(reports, title), title).toBe(true);
    }
    const profit = namedFunction(parse(reports), "ProfitAndLossSection");
    for (const guard of ["isError", "!data"]) {
      const failure = nodes(profit, ts.isIfStatement).find(node => node.expression.getText() === guard);
      expect(failure, guard).toBeDefined();
      const onRetry = () => {};
      expect(evaluate(failure!.thenStatement.expression, {
        React: ReactTree, AccountingReportFailure: "AccountingReportFailure", dateFrom: "2026-11-01", dateTo: "2026-11-30", error: null, isFetching: false, refetch: onRetry,
      })).toMatchObject({ type: "AccountingReportFailure", props: { path: "accounting.profitAndLoss", onRetry: expect.any(Function) } });
    }
    expect(containsCode(reports, 'isLoading || isFetching'), 'isLoading || isFetching').toBe(true);
    const hr = clientFile("pages/HRManagement.tsx");
    const hrNavigation = clientFile("lib/hrWorkspaceNavigation.ts");
    expect(containsCode(hrNavigation, 'canView("hrEmployees") === true'), 'canView("hrEmployees") === true').toBe(true);
    expect(containsCode(hrNavigation, 'canView("hrPayroll") === true'), 'canView("hrPayroll") === true').toBe(true);
    expect(containsCode(hr, 'canOpenHRDestination(item.id, canView, canManage)'), 'canOpenHRDestination(item.id, canView, canManage)').toBe(true);
    expect(containsCode(hr, 'aria-label={text("وجهات الموارد البشرية", "Human resources destinations")}'), 'aria-label={text("وجهات الموارد البشرية", "Human resources destinations")}').toBe(true);
    expect(hr).not.toContain('ملخص الموارد البشرية');
    expect(containsCode(hr, '!isLoading && !isError && visibleDestinations.length > 0'), '!isLoading && !isError && visibleDestinations.length > 0').toBe(true);
    expect(hr).not.toContain('trpc.hr.');
    expect(hr).not.toContain('sticky top-0 z-40');
    const maintenance = clientFile("pages/Maintenance.tsx");
    const maintenanceScope = clientFile("hooks/v4containerMaintenanceScope.ts");
    const maintenanceWorkflow = clientFile("pages/v6GMaintenanceWorkflow.ts");
    const maintenanceAdvanced = clientFile("pages/v6GMaintenanceAdvanced.tsx");
    // The frozen pre-V6G page proves this is a relocation, not a substitute scope.
    const preSplit = execFileSync("git", ["show", "559a5349efe9136f6c028d8be1feea69fe5b33b9:client/src/pages/Maintenance.tsx"], { encoding: "utf8" });
    expect(containsCode(preSplit, 'import { useV4containerMaintenanceScope } from "@/hooks/v4containerMaintenanceScope"')).toBe(true);
    expect(containsCode(preSplit, 'useV4containerMaintenanceScope()')).toBe(true);
    expect(containsCode(maintenance, 'import { useV6GMaintenanceWorkflow } from "./v6GMaintenanceWorkflow"')).toBe(true);
    expect(containsCode(maintenance, 'useV6GMaintenanceWorkflow()')).toBe(true);
    expect(containsCode(maintenanceWorkflow, 'import { useV4containerMaintenanceScope } from "@/hooks/v4containerMaintenanceScope"')).toBe(true);
    expect(containsCode(maintenanceWorkflow, 'const scope = useV4containerMaintenanceScope()')).toBe(true);
    expect(containsCode(maintenanceWorkflow, 'return { ...scope, setAdvanced, toggleAdvanced, selectWorkspace }')).toBe(true);
    const workflowAst = parse(maintenanceWorkflow);
    const scopeCalls = nodes(workflowAst, ts.isCallExpression).filter(call => call.expression.getText() === "useV4containerMaintenanceScope");
    expect(scopeCalls).toHaveLength(1);
    expect(scopeCalls[0].arguments).toHaveLength(0);
    expect(containsCode(maintenance, 'import { V6GMaintenanceAdvanced } from "./v6GMaintenanceAdvanced"')).toBe(true);
    const mounted = nodes(parse(maintenance), ts.isJsxSelfClosingElement).filter(node => node.tagName.getText() === "V6GMaintenanceAdvanced");
    expect(mounted).toHaveLength(1);
    const text = (ar: string) => ar, loading = {}, toggleAdvanced = () => {}, setAdvanced = () => true;
    for (const advanced of [null, "analytics", "enterprise"]) {
      const rendered = evaluate(mounted[0], { React: ReactTree, V6GMaintenanceAdvanced: "V6GMaintenanceAdvanced", text, loading, advanced, toggleAdvanced, setAdvanced });
      expect(rendered).toMatchObject({ type: "V6GMaintenanceAdvanced", props: { text, loading, advanced, toggleAdvanced, closeAdvanced: expect.any(Function) } });
    }
    expect(containsCode(maintenanceAdvanced, 'closeAdvanced()')).toBe(true);
    expect(containsCode(maintenanceAdvanced, 'event.currentTarget.open = true')).toBe(true);
    expect(containsCode(maintenanceScope, 'milon-maintenance-workspace'), 'persisted workspace preference retains its extracted owner').toBe(true);
    for (const section of ['"internal"', '"external"', '"analytics"', '"enterprise"']) {
      const owner = section === '"analytics"' || section === '"enterprise"' ? maintenanceAdvanced : maintenance;
      expect(containsCode(preSplit, section), `historic ${section}`).toBe(true);
      expect(containsCode(owner, section), section).toBe(true);
    }
    expect(maintenance).toMatch(/<CounterToolbar\s+label=\{text\(\s*"أقسام الصيانة اليومية",\s*"Daily maintenance workspaces"\s*\)\}/);
    expect(containsCode(maintenanceAdvanced, 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}'), 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}').toBe(true);
    expect(containsCode(maintenance, 'lazy(() =>'), 'lazy(() =>').toBe(true);
  });
});
