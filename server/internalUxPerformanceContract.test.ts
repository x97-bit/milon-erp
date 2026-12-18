import { containsCode } from "./fixtures/sourceSyntaxContains";
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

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
    expect(containsCode(source, '{ enabled: activeTab === "overview" }'), '{ enabled: activeTab === "overview" }').toBe(true);
    expect(containsCode(source, '{ enabled: activeTab === "expenses" }'), '{ enabled: activeTab === "expenses" }').toBe(true);
    expect(containsCode(source, '{ enabled: activeTab === "reports" }'), '{ enabled: activeTab === "reports" }').toBe(true);
    expect(containsCode(source, "تعذر تحميل هذا القسم"), "تعذر تحميل هذا القسم").toBe(true);
    expect(containsCode(source, "retryActiveQuery"), "retryActiveQuery").toBe(true);
    expect(containsCode(source, "الفترة المختارة بلا حركة مالية"), "الفترة المختارة بلا حركة مالية").toBe(true);
    expect(containsCode(source, "لا توجد بيانات محاسبية لهذه الفترة"), "لا توجد بيانات محاسبية لهذه الفترة").toBe(true);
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
    expect(containsCode(source, "const canQuery = !permissionsLoading && rangeError === null;"), "no query before permissions or with an invalid range").toBe(true);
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

  it("uses one shell-owned page Return below the header without a persistent sidebar or page-local duplicates", () => {
    const source = clientFile("components/AppLayout.tsx");
    const navigationCss = clientFile("styles/workspace-navigation.css");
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
    expect(containsCode(source, '<PageReturnContext.Provider value={!isLauncher && location !== "/new-sale" ? handleBack : null}>')).toBe(true);
    expect(containsCode(source, '<div className="xm-page-context-rail print:hidden" hidden={!showPageReturn}>')).toBe(true);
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
    expect(containsCode(layout, '<WorkspaceDock'), 'the actual shell renders the extracted dock').toBe(true);
    expect(containsCode(layout, 'label={text("وجهات القسم", "Section destinations")}'), 'the parent owns the bilingual navigation landmark name').toBe(true);
    expect(containsCode(layout, 'items={currentGroup.items.map(item => ({ href: item.href, label: text(item.label, item.labelEn || item.label) }))}'), 'dock destinations come only from the permission-filtered current group').toBe(true);
    expect(containsCode(layout, 'activeHref={currentSection?.href}'), 'nested routes retain their matching section').toBe(true);
    expect(containsCode(layout, 'onWarm={prefetchRoute}'), 'the real route prefetcher is passed to the dock').toBe(true);
    expect(containsCode(layout, 'href="/dashboard"'), 'href="/dashboard"').toBe(true);
    expect(layout).not.toContain('className="counter-desktop-sidebar print:hidden"');
    expect(containsCode(layout, 'className="counter-store-drawer pearl-apps-drawer"'), 'className="counter-store-drawer pearl-apps-drawer"').toBe(true);
    expect(containsCode(layout, '<CounterStoreNavigation {...navigationProps} onNavigate={() => setMenuOpen(false)}'), '<CounterStoreNavigation {...navigationProps} onNavigate={() => setMenuOpen(false)}').toBe(true);
    expect(containsCode(layout, 'loading: permissionsLoading'), 'loading: permissionsLoading').toBe(true);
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
    expect(inventory).toMatch(/onCount=\{\(\) => \{\s*if \(!canManageInventory\) return;\s*setStockCountItem\(item\);/);
    expect(inventory).toMatch(/onMaintenance=\{\(\) =>\s*openSendToMaintenance\(item\)\s*\}/);
    expect(inventory).toMatch(/const canSendToMaintenance\s*=\s*canManageInventory && permissions\.purchasesManage;/);
    expect(containsCode(inventory, 'trpc.supplierPurchases.sendToMaintenance.useMutation'), 'trpc.supplierPurchases.sendToMaintenance.useMutation').toBe(true);
    expect(inventory).toMatch(/onDelete=\{\(\) => \{\s*if \(canManageInventory\)\s*setDeleteId\(item\.id\);\s*\}\}/);
    expect(containsCode(actions, 'aria-label={`${text("تعديل", "Edit")} ${name}`}'), 'aria-label={`${text("تعديل", "Edit")} ${name}`}').toBe(true);
    expect(containsCode(actions, 'aria-label={`${text("إجراءات", "Actions")} ${name}`}'), 'aria-label={`${text("إجراءات", "Actions")} ${name}`}').toBe(true);
    for (const action of ['جرد فعلي', 'إرسال للصيانة', '{text("حذف", "Delete")} {name}']) expect(containsCode(actions, action), action).toBe(true);
    for (const handler of ['onSelect={onCount}', 'onSelect={onMaintenance}', 'onClick={onEdit}', 'onSelect={onDelete}']) expect(containsCode(actions, handler), handler).toBe(true);
  });

  it("shows page-scoped sales and supplier purchases, not cached finance data on failed or pending requests", () => {
    const sales = clientFile("pages/Home.tsx");
    expect(containsCode(sales, 'registerView === "active" && !isError'), 'registerView === "active" && !isError').toBe(true);
    expect(containsCode(sales, 'if (isLoading && !isError && registerView === "active")')).toBe(true);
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
    expect(containsCode(purchases, 'createPayment.isPending || paymentsError || loadingPayments || refreshingPayments || !paymentSupplierId || paymentFormData.amountOriginal <= 0')).toBe(true);
    const actions = clientFile("components/purchases/PurchaseRowActions.tsx");
    expect(containsCode(actions, 'canSendToMaintenance &&'), 'canSendToMaintenance &&').toBe(true);
    expect(containsCode(actions, 'canDelete &&'), 'canDelete &&').toBe(true);
    expect(containsCode(actions, 'aria-label={`${text("تعديل سعر", "Edit price for")} ${name}`}'), 'aria-label={`${text("تعديل سعر", "Edit price for")} ${name}`}').toBe(true);
  });

  it("preserves permission-limited HR and two daily repair workspaces with optional reports", () => {
    // Financial sections moved verbatim from the retired ProfitReport page into Accounting → «التحليل المالي».
    const reports = clientFile("components/reports/FinancialAnalysis.tsx");
    for (const title of ["تعذر تحميل تقرير الأرباح والخسائر", "تعذر تحميل التدفق النقدي", "تعذر تحميل الذمم المدينة", "تعذر تحميل تقرير الصيانة الشهري"]) {
      expect(containsCode(reports, title), title).toBe(true);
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
    expect(containsCode(maintenance, 'milon-maintenance-workspace'), 'milon-maintenance-workspace').toBe(true);
    for (const section of ['"internal"', '"external"', '"analytics"', '"enterprise"']) {
      expect(containsCode(maintenance, section), section).toBe(true);
    }
    expect(maintenance).toMatch(/<CounterToolbar\s+label=\{text\(\s*"أقسام الصيانة اليومية",\s*"Daily maintenance workspaces"\s*\)\}/);
    expect(containsCode(maintenance, 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}'), 'title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}').toBe(true);
    expect(containsCode(maintenance, 'lazy(() =>'), 'lazy(() =>').toBe(true);
  });
});
