import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { MILON_APP_HUES } from "../client/src/lib/milonAppHues";
import { workspaceLauncherGroups } from "../client/src/config/workspaceLauncherGroups";
import { launcherGridCapacity, planLauncherGrid } from "../client/src/lib/launcherGrid";
import { containsCode } from "./fixtures/sourceSyntaxContains";
const clientFile = (relativePath: string) => fs.readFileSync(path.join(import.meta.dirname, "../client/src", relativePath), "utf8");

// Ignore whitespace tokens only. Never normalize identifiers, values, strings,
// operators, comments or route/permission literals when comparing source ASTs.
function codeTokens(source: string) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.JSX, source);
  const tokens: string[] = [];
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (kind !== ts.SyntaxKind.WhitespaceTrivia && kind !== ts.SyntaxKind.NewLineTrivia) tokens.push(scanner.getTokenText());
  }
  return tokens;
}
function jsxNodes(source: string) {
  const file = ts.createSourceFile("contract.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const nodes: (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[] = [];
  function visit(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) nodes.push(node);
    ts.forEachChild(node, visit);
  }
  visit(file); return nodes;
}
function attr(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) {
  return node.attributes.properties.find((property): property is ts.JsxAttribute => ts.isJsxAttribute(property) && property.name.getText() === name);
}
function initializer(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) {
  const value = attr(node, name)?.initializer;
  return value && ts.isJsxExpression(value) ? value.expression?.getText() : value?.getText();
}
function variableInitializer(source: string, name: string) {
  const file = ts.createSourceFile("contract.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: ts.VariableDeclaration[] = [];
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText() === name) found.push(node);
    ts.forEachChild(node, visit);
  }
  visit(file);
  expect(found, name).toHaveLength(1);
  expect(found[0].initializer, name).toBeDefined();
  return found[0].initializer!;
}

describe("store application launcher navigation contract", () => {
  const app = clientFile("App.tsx");
  const launcher = clientFile("pages/StoreAppLauncher.tsx");
  const layout = clientFile("components/AppLayout.tsx");
  const navigation = clientFile("config/storeNavigation.ts");
  const guard = clientFile("components/ProtectedRoute.tsx");
  const login = clientFile("pages/Login.tsx");
  const styles = clientFile("styles/launcher-quiet.css");
  const composition = clientFile("styles/pearl-01-workspace.css");
  const workspaceLocale = clientFile("contexts/WorkspaceLocale.tsx");
  const languageChoice = clientFile("components/LanguageChoice.tsx");
  const theme = clientFile("contexts/ThemeContext.tsx");
  const headerTheme = clientFile("components/launcher/LauncherHeaderThemeToggle.tsx");

  it("uses dashboard as a permission-neutral authenticated launcher and moves sales to its own route", () => {
    expect(app).toContain('const StoreAppLauncher = lazyRoute(() => import("./pages/StoreAppLauncher"), ["/dashboard"])');
    expect(app).toContain('const Sales = lazyRoute(() => import("./pages/Home"), ["/sales"])');
    expect(app).toMatch(/<Route path="\/dashboard">[\s\S]*?<ProtectedRoute>[\s\S]*?<StoreAppLauncher/);
    expect(app).toMatch(/<Route path="\/sales">[\s\S]*?<ProtectedRoute requiredPermission="sales">[\s\S]*?<Sales/);
    expect(guard).toContain('{ path: "/dashboard", permission: "home" }');
    expect(guard).toContain('{ path: "/sales", permission: "sales" }');
    expect(login).toContain('setLocation("/dashboard")');
  });
  it("preserves the permission-scoped Counter navigation, back and logout actions", () => {
    expect(layout).toContain('const isLauncher = location === "/dashboard"');
    expect(layout).not.toContain('className="counter-desktop-sidebar print:hidden"');
    expect(layout).toContain('<CounterStoreNavigation searchRef={drawerSearch} {...navigationProps} onNavigate={() => setMenuOpen(false)}');
    expect(layout).toContain('className={`counter-store-drawer pearl-apps-drawer ${styles.appsDrawer}`}');
    expect(layout).toContain('permissionsLoading ? [] : allNavItems');
    expect(layout).toContain('(!item.adminOnly || isAdmin) && (!item.employeeOnly || !isAdmin) && (!item.permission || canView(item.permission))');
    expect(layout).toContain('const navigationProps = { items: navigationItems, utilityItems, location, loading: permissionsLoading,');
    expect(layout).toContain('pearlNavigationGroups(navigationItems)');
    const docks = jsxNodes(layout).filter(node => node.tagName.getText() === 'WorkspaceDock');
    expect(docks).toHaveLength(0);
    const shortcuts = jsxNodes(layout).filter(node => node.tagName.getText() === 'WorkspaceShortcuts');
    expect(shortcuts).toHaveLength(1);
    expect(initializer(shortcuts[0], 'groups')).toBe('groups');
    expect(layout).toContain('const groups = useMemo(() => pearlNavigationGroups(navigationItems), [navigationItems])');
    expect(initializer(shortcuts[0], 'current')).toBe('currentSection?.href ?? location');
    expect(layout).toContain('data-xm-dock-present="false"');
    expect(layout).not.toContain("<Sidebar />");
    expect(layout).not.toContain("<MobileBottomNav />");
    const pageReturn = clientFile('contexts/WorkspacePageReturn.tsx');
    expect(containsCode(pageReturn, "text('العودة إلى الصفحة السابقة', 'Back to previous page')")).toBe(true);
    expect(containsCode(pageReturn, 'onClick={goBack} aria-label={label} title={label}')).toBe(true);
    expect(jsxNodes(layout).filter(node => node.tagName.getText() === 'PageReturnButton')).toHaveLength(1);
    expect(containsCode(layout, '{showPageReturn && <PageReturnContext.Provider value={handleBack}><PageReturnButton /></PageReturnContext.Provider>}')).toBe(true);
    expect(containsCode(layout, 'const showPageReturn = !isLauncher && location !== "/new-sale";')).toBe(true);
    expect(clientFile('components/counter/CounterPage.tsx')).not.toMatch(/PageReturnButton|PageReturnContext|xm-page-return/);
    expect(layout).not.toContain('pearl-header-back');
    expect(containsCode(layout, 'const previous = historyRef.current?.previousHref() ?? null')).toBe(true);
    expect(containsCode(layout, 'const destination = previous ?? "/dashboard"')).toBe(true);
    expect(containsCode(layout, `backMotion.leave(() => {
      if (!confirmWorkspaceLeave(workspaceHref(), destination)) return;
      if (previous) { approveNextWorkspacePop(workspaceHref(), destination); window.history.back(); }
      else setLocation(destination, { replace: true });
    }, destination)`)).toBe(true);
    expect(layout).not.toMatch(/saveStoreHistory|sessionStorage|history\.length/);
    expect(layout).toContain('footer: <LogoutFooter isLoggingOut={isLoggingOut} onLogout={handleLogout} />');
    expect(layout).toContain('const handleLogout = () => { if (isLoggingOut) return; void logout().catch(() => undefined); };');
    expect(layout).toContain('onClick={onLogout} disabled={isLoggingOut}');
  });
  it("keeps All apps a distinct bilingual dialog button beside the fixed platform signature", () => {
    const controls = jsxNodes(layout).filter(node => initializer(node, 'className') === '"pearl-apps-trigger xm-all-apps"');
    expect(controls).toHaveLength(1);
    const apps = controls[0];
    expect(apps.tagName.getText()).toBe('button'); expect(initializer(apps, 'type')).toBe('"button"');
    expect(codeTokens(initializer(apps, 'onClick')!)).toEqual(codeTokens('() => { openedByKeys.current = false; menuOpeningHref.current = currentHref; menuDestination.current = null; setMenuOpen(true); }'));
    expect(codeTokens(initializer(apps, 'aria-label')!)).toEqual(codeTokens('text("فتح كل التطبيقات", "Open all apps")'));
    expect(codeTokens(initializer(apps, 'title')!)).toEqual(codeTokens('text("كل التطبيقات", "All apps") + (showPageReturn ? " · Ctrl K" : "")'));
    expect(initializer(apps, 'aria-controls')).toBe('"counter-store-nav-dialog"');
    expect(initializer(apps, 'aria-haspopup')).toBe('"dialog"'); expect(initializer(apps, 'aria-expanded')).toBe('menuOpen');
    const titles = jsxNodes(layout).filter(node => node.tagName.getText() === 'DialogPrimitive.Title');
    expect(titles).toHaveLength(1);
    expect(layout).toContain('<DialogPrimitive.Title className="sr-only">{text("تطبيقات المتجر", "Store apps")}</DialogPrimitive.Title>');
    expect(containsCode(layout, 'aria-label={text("إغلاق قائمة المتجر", "Close store apps")}')).toBe(true);
    expect(containsCode(layout, `onCloseAutoFocus={event => {
      event.preventDefault();
      if (workspaceHref() === menuOpeningHref.current && (!menuDestination.current || menuDestination.current === workspaceHref())) menuTriggerRef.current?.focus({ preventScroll: true });
      else if (document.activeElement === document.body) contentRef.current?.focus({ preventScroll: true });
    }}`)).toBe(true);
    const signatures = jsxNodes(layout).filter(node => node.tagName.getText() === 'BrandLogo');
    expect(signatures).toHaveLength(1);
    expect(initializer(signatures[0], 'variant')).toBe('"full"'); expect(initializer(signatures[0], 'tone')).toBe('"dark"');
    expect(initializer(signatures[0], 'width')).toBe('104'); expect(initializer(signatures[0], 'height')).toBe('28');
    expect(initializer(signatures[0], 'alt')).toBe('""');
    expect(layout).not.toContain('فتح تطبيقات المتجر'); expect(layout).not.toContain('Open store apps');
  });
  it("filters destinations through the same permission source and retires standalone staff accounts", () => {
    expect(navigation).toContain("export const allNavItems");
    expect(navigation).toContain('href: "/sales"');
    expect(navigation).not.toContain('href: "/admin"');
    expect(launcher).toContain("item.adminOnly && !isAdmin");
    expect(launcher).toContain("item.employeeOnly && isAdmin");
    expect(launcher).toContain("item.permission && !canView(item.permission)");
    expect(launcher).toContain('if (item.href === "/dashboard") return false');
  });
  it("keeps bilingual discovery and every operational destination with native 3D icons and exact vector fallbacks", () => {
    expect(workspaceLauncherGroups.map(({ id, title, titleEn }) => ({ id, title, titleEn }))).toEqual([
      { id: "daily", title: "العمل اليومي", titleEn: "Daily work" },
      { id: "finance", title: "المالية والتحصيل", titleEn: "Finance & collection" },
      { id: "service", title: "الخدمة والفريق", titleEn: "Service & people" },
      { id: "system", title: "التحليل والإدارة", titleEn: "Insights & system" },
    ]);
    const routes = workspaceLauncherGroups.flatMap(section => section.hrefs);
    expect(new Set(routes).size).toBe(routes.length);
    expect([...routes].sort()).toEqual(["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery", "/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal", "/reports", "/maintenance", "/warranties", "/hr", "/loyalty", "/settings", "/trash", "/support", "/attendance"].sort());
    expect(containsCode(launcher, 'import { workspaceLauncherGroups, type WorkspaceLauncherGroup } from "@/config/workspaceLauncherGroups";')).toBe(true);
    expect(launcher).toContain("titleEn");
    expect(launcher).toContain("labelEn");
    expect((navigation.match(/iconAsset:/g) || [])).toHaveLength(20);
    expect(navigation).toContain('/manus-storage/new-sale_a0366a9e.webp');
    const icons = jsxNodes(launcher).filter(node => node.tagName.getText() === 'CounterIcon');
    expect(icons).toHaveLength(1);
    expect(initializer(icons[0], 'icon')).toBe('Icon');
    expect(codeTokens(initializer(icons[0], 'style')!)).toEqual(codeTokens('{ color: getMilonAppHue(item.href) }'));
    const tileIcons = jsxNodes(launcher).filter(node => node.tagName.getText() === 'LauncherAppIcon');
    expect(tileIcons).toHaveLength(1);
    expect(initializer(tileIcons[0], 'href')).toBe('item.href'); expect(initializer(tileIcons[0], 'icon')).toBe('item.icon');
    expect(initializer(tileIcons[0], 'eager')).toBe('index < 6');
    const iconSource = clientFile('components/launcher/LauncherAppIcon.tsx');
    const fallbacks = jsxNodes(iconSource).filter(node => node.tagName.getText() === 'CounterIcon');
    expect(fallbacks).toHaveLength(1);
    const tileIcon = fallbacks[0];
    expect(initializer(tileIcon, 'kind')).toBe('"application"'); expect(initializer(tileIcon, 'icon')).toBe('icon');
    expect(initializer(tileIcon, 'className')).toBe('"launcher-icon-fallback"');
    expect(codeTokens(initializer(tileIcon, 'style')!)).toEqual(codeTokens('{ color: getMilonAppHue(href) }'));
    const images = jsxNodes(iconSource).filter(node => node.tagName.getText() === 'img'); expect(images).toHaveLength(1);
    expect(initializer(images[0], 'src')).toBe('imageUrl'); expect(initializer(images[0], 'alt')).toBe('""');
    expect(initializer(images[0], 'aria-hidden')).toBe('"true"'); expect(initializer(images[0], 'decoding')).toBe('"async"');
    expect(initializer(images[0], 'width')).toBe('160'); expect(initializer(images[0], 'height')).toBe('160');
    expect(initializer(images[0], 'loading')).toBe('eager ? "eager" : "lazy"');
    expect(codeTokens(initializer(images[0], 'onError')!)).toEqual(codeTokens('() => setImageFailed(true)'));
    expect(iconSource).toContain('MILON_APP_ICONS_3D'); expect(iconSource).toContain('imageUrl && !imageFailed');
    expect(iconSource).not.toMatch(/fetch\s*\(|localStorage|sessionStorage|requestAnimationFrame|setInterval|framer-motion/);
    expect(launcher).toContain('"--launcher-app-hue": getMilonAppHue(item.href)');
    expect(launcher).not.toContain('launcher-tile-en');
    expect(launcher).not.toContain('src={item.iconAsset}');
  });
  it("keeps the exact historical 22 hue values and all active route identities and permission flags", () => {
    const expected = {
      '/new-sale': ['#265EDD', 'PlusCircle', 'newSale'], '/sales': ['#0B73A7', 'LayoutDashboard', 'sales'],
      '/inventory': ['#19867B', 'Package', 'inventory'], '/purchases': ['#A96922', 'ShoppingBag', 'purchases'],
      '/suppliers': ['#8160B5', 'Truck', 'suppliers'], '/delivery': ['#347895', 'Truck', 'sales'],
      '/cash-register': ['#41794D', 'Wallet', 'cashRegister'], '/debts': ['#BC5276', 'BookOpen', 'debts'],
      '/installments': ['#6C58A6', 'CreditCard', 'installments'], '/accounting': ['#916830', 'Receipt', 'accounting'],
      '/account-statements': ['#4379B7', 'FileText', 'accounting'], '/journal': ['#607184', 'BookOpen', 'journal'],
      '/maintenance': ['#AF724F', 'Wrench', 'maintenance'], '/warranties': ['#65843C', 'ShieldCheck', 'maintenance'],
      '/hr': ['#906896', 'UsersRound', 'hr'], '/admin': ['#59679D', 'UserCog', 'users'],
      '/loyalty': ['#B46B81', 'Gift', 'loyalty'], '/reports': ['#4073CF', 'TrendingUp', 'reports'],
      '/settings': ['#6C757D', 'Settings', 'settings'], '/trash': ['#7E6076', 'Trash2', 'trash'],
      '/support': ['#3A8A84', 'LifeBuoy', undefined], '/attendance': ['#6E89A6', 'Fingerprint', undefined],
    };
    expect(MILON_APP_HUES).toEqual(Object.fromEntries(Object.entries(expected).map(([href, values]) => [href, values[0]])));
    expect(Object.keys(MILON_APP_HUES)).toHaveLength(22);
    expect(new Set(Object.values(MILON_APP_HUES)).size).toBe(22);
    const file = ts.createSourceFile('storeNavigation.ts', navigation, ts.ScriptTarget.Latest, true);
    const declaration = file.statements.filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations]).find(declaration => declaration.name.getText() === 'allNavItems')!;
    expect(declaration).toBeDefined(); expect(ts.isArrayLiteralExpression(declaration.initializer!)).toBe(true);
    const routes = (declaration.initializer as ts.ArrayLiteralExpression).elements.map(element => {
      expect(ts.isObjectLiteralExpression(element)).toBe(true);
      return Object.fromEntries((element as ts.ObjectLiteralExpression).properties.map(property => {
        expect(ts.isPropertyAssignment(property)).toBe(true);
        const assignment = property as ts.PropertyAssignment;
        const value = assignment.initializer;
        return [assignment.name.getText(), ts.isStringLiteral(value) ? value.text : value.getText()];
      }));
    });
    expect(routes).toHaveLength(22); // Dashboard plus 21 active applications, including employee attendance.
    for (const [href, [, icon, permission]] of Object.entries(expected)) {
      const route = routes.find(route => route.href === href)!;
      if (href === "/admin") { expect(route).toBeUndefined(); continue; }
      expect(route, href).toBeDefined(); expect(route.icon, href).toBe(icon); expect(route.permission, href).toBe(permission);
      expect(route.adminOnly, href).toBe(href === '/admin' ? 'true' : undefined);
      expect(route.employeeOnly, href).toBe(href === '/attendance' ? 'true' : undefined);
    }
  });
  it("keeps operational navigation unchanged while ordering the workspace from the four shared group arrays", () => {
    const order = [...navigation.matchAll(/href: "(\/[a-z-]+)"/g)].map((match) => match[1]);
    expect(order.indexOf("/reports")).toBe(order.indexOf("/settings") - 1);
    expect(navigation).toContain('label: "التقارير", labelEn: "Reports", href: "/reports"');
    expect(navigation).not.toContain('href: "/stats"');
    expect(order.filter(href => ["/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal"].includes(href))).toEqual(["/installments", "/debts", "/cash-register", "/accounting", "/account-statements", "/journal"]);
    expect(workspaceLauncherGroups.map(section => [section.id, section.hrefs])).toEqual([
      ["daily", ["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"]],
      ["finance", ["/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal"]],
      // Attendance retains its existing employee-only permission; managers now see 20 apps.
      ["service", ["/maintenance", "/warranties", "/attendance", "/hr", "/loyalty"]],
      ["system", ["/reports", "/settings", "/trash", "/support"]],
    ]);
    expect(codeTokens(variableInitializer(launcher, "availableSections").getText())).toEqual(codeTokens(`useMemo<VisibleSection[]>(
      () => workspaceLauncherGroups.map(section => ({
        ...section,
        items: section.hrefs.map(href => accessibleItems.find(item => item.href === href))
          .filter((item): item is NavItem => Boolean(item)),
      })).filter(section => section.items.length > 0),
      [accessibleItems]
    )`));
  });
  it("keeps accessible touch targets, named search, empty state and keyboard navigation", () => {
    expect(launcher).toContain('id="app-launcher-search"');
    expect(launcher).toContain('"البحث في تطبيقات Milon"');
    expect(styles).toContain("min-height: 44px");
    expect(styles).toContain(".launcher-tile:focus-visible");
    expect(launcher).toContain('event.key.toLowerCase() === "k"');
    expect(launcher).toContain('event.key === "Escape"');
    expect(launcher).toContain("لا توجد تطبيقات مطابقة");
  });
  it("has one locally-scoped page with labelled, permission-derived group grids in data and Tab order", () => {
    expect(containsCode(launcher, '<CounterPage page="store-launcher"')).toBe(true);
    const page = jsxNodes(launcher).find(node => node.tagName.getText() === 'CounterPage')!;
    expect(page).toBeDefined(); expect(initializer(page, 'page')).toBe('"store-launcher"');
    expect(initializer(page, 'className')).toBe('"launcher-page counter-launcher-page milon-v8-page"');
    expect(jsxNodes(launcher).filter(node => node.tagName.getText() === 'main')).toHaveLength(0);
    expect(jsxNodes(layout).filter(node => node.tagName.getText() === 'main')).toHaveLength(1);
    expect(launcher).toContain('import "@/styles/launcher-quiet.css"');
    expect(launcher).not.toContain('import "@/styles/launcher.css"');
    expect(launcher).not.toContain('import "@/styles/launcher-discovery.css"');
    expect(launcher).not.toContain("launcherCounterStyles");
    expect(launcher).toContain('import "@/styles/pearl-01-workspace.css"');
    expect(launcher).not.toContain("CounterPanel");
    expect(launcher).not.toContain("BrandLogo");
    expect(launcher).toContain('import "@/styles/workspace-launcher-layout.css"');
    const containers = jsxNodes(launcher).filter(node => initializer(node, 'className') === '"launcher-container"');
    expect(containers).toHaveLength(1);
    expect(initializer(containers[0], 'data-workspace-launcher-layout')).toBe('"grouped"');
    const groupSections = jsxNodes(launcher).filter(node => node.tagName.getText() === 'section');
    expect(groupSections).toHaveLength(1);
    const section = groupSections[0];
    expect(initializer(section, 'key')).toBe('section.id');
    expect(initializer(section, 'data-launcher-group')).toBe('section.id');
    expect(initializer(section, 'aria-labelledby')).toBe('`launcher-group-${section.id}`');
    const sectionNodes = jsxNodes(section.parent.getText());
    const headings = sectionNodes.filter(node => node.tagName.getText() === 'h3');
    expect(headings).toHaveLength(1);
    expect(initializer(headings[0], 'id')).toBe('`launcher-group-${section.id}`');
    expect(containsCode(headings[0].parent.getText(), '{text(section.title, section.titleEn)}')).toBe(true);
    const grids = sectionNodes.filter(node => node.tagName.getText() === 'LauncherGrid');
    expect(grids).toHaveLength(1);
    expect(initializer(grids[0], 'items')).toBe('section.items');
    expect(initializer(grids[0], 'locale')).toBe('locale');
    expect(initializer(grids[0], 'labelledBy')).toBe('`launcher-group-${section.id}`');
    expect(codeTokens(initializer(grids[0], 'indexOffset')!)).toEqual(codeTokens('sections.slice(0, index).reduce((count, group) => count + group.items.length, 0)'));
    const nativeGrids = jsxNodes(launcher).filter(node => initializer(node, 'className') === '"launcher-grid"');
    expect(nativeGrids).toHaveLength(1);
    expect(initializer(nativeGrids[0], 'role')).toBe('"group"');
    expect(initializer(nativeGrids[0], 'aria-labelledby')).toBe('labelledBy');
    expect(initializer(nativeGrids[0], 'data-card-count')).toBe('items.length');
    expect(containsCode(nativeGrids[0].parent.getText(), 'items.map((item, index) => (<AppTile key={item.href} item={item} locale={locale} index={indexOffset + index} />))')).toBe(true);
    expect(containsCode(launcher, 'sections.map((section, index) => (')).toBe(true);
    expect(launcher).toContain("const visibleItems = sections.flatMap(section => section.items)");
    // CSS now owns fixed 7/4/3 tracks from first paint, not a measured JS planner.
    expect(launcher).not.toMatch(/planLauncherPresentationGrid|ResizeObserver|data-row-columns|gridColumnStart/);
    expect(styles).toContain("background: var(--counter-window)");
    expect(composition).toMatch(/\.counter-launcher-page \.launcher-grid\s*\{[^}]*display: grid;[^}]*grid-template-columns: repeat\(calc\(var\(--launcher-columns, 1\) \* 2\), minmax\(0, 1fr\)\);[^}]*gap: 16px;[^}]*row-gap: 8px;/);
    expect(launcher).not.toMatch(/flexBasis|--launcher-motion-delay/);
    expect(composition).not.toMatch(/rotate(?:X|Y|Z)?\(|perspective\s*:/);
    expect(styles).toContain("@media (prefers-reduced-motion: reduce)");
    expect(composition).toContain(".counter-launcher-page .launcher-icon-fallback { width: 52px; height: 52px;");
    expect(launcher).not.toContain('from "framer-motion"');
    expect(launcher).toContain('aria-busy={isLoading}');
    expect(launcher).toContain('aria-live="polite"');
    expect(launcher).toContain('"مسح البحث"');
    expect(layout).toContain('counter-shell pearl-scope pure-store-shell ${isLauncher ? "launcher-shell" : "store-workspace"}');
    expect(styles).not.toMatch(/\bbg-gradient|\b(?:linear|radial)-gradient\(/);
    expect(composition).not.toMatch(/\b(?:linear|radial)-gradient\(/);
  });
  it("balances complete rows without placeholders, reordered cards or width-unsafe capacity", () => {
    expect(planLauncherGrid(5, 1000)).toEqual({ columns: 5, rowCounts: [5], rowColumns: [5, 5, 5, 5, 5] });
    expect(planLauncherGrid(5, 768)).toEqual({ columns: 3, rowCounts: [3, 2], rowColumns: [3, 3, 3, 2, 2] });
    expect(planLauncherGrid(6, 1000)).toEqual({ columns: 3, rowCounts: [3, 3], rowColumns: [3, 3, 3, 3, 3, 3] });
    expect(planLauncherGrid(6, 1440)).toEqual({ columns: 6, rowCounts: [6], rowColumns: [6, 6, 6, 6, 6, 6] });
    for (const width of [0, 320, 768, 1000, 1001, 1440]) {
      for (let count = 0; count <= 22; count++) {
        const plan = planLauncherGrid(count, width);
        expect(plan.rowColumns).toHaveLength(count);
        expect(plan.rowCounts.reduce((sum, row) => sum + row, 0)).toBe(count);
        expect(plan.rowColumns).toEqual(plan.rowCounts.flatMap(row => Array(row).fill(row)));
        expect(plan.rowCounts.every(row => row >= 1 && row <= launcherGridCapacity(width))).toBe(true);
        if (count > 0) expect(Math.max(...plan.rowCounts) - Math.min(...plan.rowCounts)).toBeLessThanOrEqual(1);
      }
    }
  });
  it("preserves the saved theme provider and keeps colors token-scoped", () => {
    expect(app).toContain('<ThemeProvider defaultTheme="light" switchable={true}>');
    expect(theme).toContain('localStorage.setItem("theme", theme)');
    expect(headerTheme).toContain('useTheme()');
    const themeControls = jsxNodes(headerTheme).filter(node => node.tagName.getText() === 'button');
    expect(themeControls).toHaveLength(1);
    expect(initializer(themeControls[0], 'type')).toBe('"button"');
    expect(initializer(themeControls[0], 'onClick')).toBe('toggleTheme');
    expect(initializer(themeControls[0], 'aria-pressed')).toBe('theme === "dark"');
    expect(codeTokens(initializer(themeControls[0], 'aria-label')!)).toEqual(codeTokens('theme === "dark" ? text("تفعيل الوضع النهاري", "Enable light mode") : text("تفعيل الوضع الليلي", "Enable dark mode")'));
    expect(jsxNodes(launcher).filter(node => /LauncherHeaderThemeToggle/.test(node.tagName.getText()) || initializer(node, 'onClick') === 'toggleTheme')).toHaveLength(0);
    const shellThemeControls = jsxNodes(layout).filter(node => initializer(node, 'className') === '"pure-theme-toggle launcher-theme-toggle"');
    expect(shellThemeControls).toHaveLength(1);
    expect(shellThemeControls[0].tagName.getText()).toBe('button');
    expect(initializer(shellThemeControls[0], 'type')).toBe('"button"');
    expect(codeTokens(initializer(shellThemeControls[0], 'onClick')!)).toEqual(codeTokens('() => setTheme(theme === "dark" ? "light" : "dark")'));
    expect(initializer(shellThemeControls[0], 'aria-pressed')).toBe('theme === "dark"');
    expect(codeTokens(initializer(shellThemeControls[0], 'aria-label')!)).toEqual(codeTokens('theme === "dark" ? text("تفعيل الوضع النهاري", "Enable light mode") : text("تفعيل الوضع الليلي", "Enable dark mode")'));
    expect(containsCode(layout, '<div className="pure-topbar-utilities">')).toBe(true);
    expect(layout).not.toContain('xm-header-dock-slot');
    expect(styles).not.toMatch(/^\.dark\s*\{/m);
    expect(layout).not.toContain('restoreTheme');
    expect(layout).not.toContain('setTemporaryTheme');
  });
  it("derives filters and keyboard suggestions only from permission-filtered destinations", () => {
    expect(containsCode(launcher, 'accessibleItems.find((item) => item.href === href)')).toBe(true);
    expect(containsCode(launcher, 'const eligibleItems = [...categorySections.flatMap(section => section.items), ...(effectiveCategory === "all" ? accessibleUtilities : [])]')).toBe(true);
    expect(containsCode(launcher, 'const accessibleUtilities = accessibleItems.filter(item => workspaceUtilityItems.some(utility => utility.href === item.href))')).toBe(true);
    expect(containsCode(launcher, 'const matchingUtilities = effectiveCategory === "all" && normalizedQuery ? accessibleUtilities.filter(item => Number.isFinite(rankAppMatch(item, normalizedQuery))) : []')).toBe(true);
    expect(launcher).toContain('if (item.adminOnly && !isAdmin) return false');
    expect(navigation).toContain('href: "/profile"');
    expect(navigation).toMatch(/href: "\/migrate"[^}]*adminOnly: true/);
    expect(navigation).toMatch(/href: "\/admin\/audit-log"[^}]*adminOnly: true/);
    expect(launcher).toContain('suggestApps(eligibleItems, query)');
    expect(launcher).toContain('"تصفية التطبيقات حسب الفئة"');
    const selects = jsxNodes(launcher).filter(node => node.tagName.getText() === 'select');
    expect(selects).toHaveLength(1);
    expect(initializer(selects[0], 'id')).toBe('"launcher-category"');
    expect(initializer(selects[0], 'value')).toBe('effectiveCategory');
    expect(launcher).toContain('htmlFor="launcher-category"');
    expect(containsCode(launcher, 'availableSections.map(section => (<option key={section.id} value={section.id}>{text(section.title, section.titleEn)}</option>))')).toBe(true);
    expect(launcher).not.toContain('launcher-filter-chip');
    for (const role of ["combobox", "listbox", "option"]) expect(launcher).toContain(`role="${role}"`);
    expect(launcher).toContain('aria-activedescendant=');
    for (const key of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) expect(launcher).toContain(`event.key === "${key}"`);
    expect(styles).toContain("min-height: 48px");
  });
  it("consumes the single shell locale without page-local controls and preserves HR/report route permissions", () => {
    expect(containsCode(launcher, 'import { useWorkspaceLanguage, } from "@/contexts/WorkspaceLocale";')).toBe(true);
    expect(containsCode(launcher, 'type Locale = ReturnType<typeof useWorkspaceLanguage>["locale"];')).toBe(true);
    const file = ts.createSourceFile('StoreAppLauncher.tsx', launcher, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const declarations: ts.VariableDeclaration[] = [];
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && node.initializer?.getText() === 'useWorkspaceLanguage()' && ts.isObjectBindingPattern(node.name) && node.name.elements.some(element => element.name.getText() === 'locale')) declarations.push(node);
      ts.forEachChild(node, visit);
    }
    visit(file); expect(declarations).toHaveLength(1);
    expect(codeTokens(declarations[0].getText())).toEqual(codeTokens('{ locale, language, isRtl, text } = useWorkspaceLanguage()'));
    expect(containsCode(launcher, 'const label = text(item.label, item.labelEn || item.label);')).toBe(true);
    const trialBanners = jsxNodes(launcher).filter(node => node.tagName.getText() === 'TrialBanner');
    expect(trialBanners).toHaveLength(1);
    expect(initializer(trialBanners[0], 'enabled')).toBe('isAdmin');
    expect(initializer(trialBanners[0], 'locale')).toBe('language');
    expect(launcher).not.toContain('setLanguage'); expect(launcher).not.toContain('changeLocale');
    expect(launcher).not.toContain('launcher-language-toggle'); expect(launcher).not.toContain('localStorage');
    const controls = jsxNodes(layout).filter(node => initializer(node, 'className') === '"pearl-locale-trigger"');
    expect(controls).toHaveLength(1);
    expect(controls[0].tagName.getText()).toBe('LanguageChoice');
    expect(initializer(controls[0], 'locale')).toBe('locale');
    expect(initializer(controls[0], 'onChange')).toBe('setLanguage');
    expect(codeTokens(initializer(controls[0], 'label')!)).toEqual(codeTokens('text("لغة مساحة العمل", "Workspace language")'));
    const languageSelects = jsxNodes(languageChoice).filter(node => node.tagName.getText() === 'select');
    expect(languageSelects).toHaveLength(1);
    expect(initializer(languageSelects[0], 'value')).toBe('locale');
    expect(initializer(languageSelects[0], 'aria-label')).toBe('label');
    expect(initializer(languageSelects[0], 'disabled')).toBe('disabled || pending');
    expect(containsCode(languageChoice, '{ value: "ckb", label: "کوردی (سۆرانی)", dir: "rtl" }')).toBe(true);
    expect(containsCode(languageChoice, '{ value: "ar", label: "العربية", dir: "rtl" }')).toBe(true);
    expect(containsCode(languageChoice, '{ value: "en", label: "English", dir: "ltr" }')).toBe(true);
    expect(workspaceLocale).toContain('export const WORKSPACE_LOCALE_KEY = "milon-workspace-locale";');
    expect(workspaceLocale).toContain('export const SHARED_LOCALE_KEY = "milon-shared-locale";');
    expect(workspaceLocale).toContain('export type WorkspaceLanguage = "ar" | "en";');
    expect(workspaceLocale).toContain('export type Locale = "ckb" | "ar" | "en";');
    expect(containsCode(workspaceLocale, 'return value === "ckb" || value === "ar" || value === "en";')).toBe(true);
    expect(containsCode(workspaceLocale, 'if (!isLocale(next)) return;')).toBe(true);
    expect(containsCode(workspaceLocale, 'window.localStorage.setItem(key, next)')).toBe(true);
    expect(containsCode(workspaceLocale, 'if (sharedSorani) window.localStorage.setItem(SHARED_LOCALE_KEY, "ckb");')).toBe(true);
    expect(containsCode(workspaceLocale, 'const language: WorkspaceLanguage = locale === "en" ? "en" : "ar";')).toBe(true);
    expect(workspaceLocale).toContain('if (originalLang === null) root.removeAttribute("lang"); else root.setAttribute("lang", originalLang);');
    expect(workspaceLocale).toContain('if (originalDir === null) root.removeAttribute("dir"); else root.setAttribute("dir", originalDir);');
    expect(workspaceLocale).not.toMatch(/authOpenId|authToken|trpc\.|usePermissions|canView\(/);
    expect(layout).toContain('<WorkspaceLocaleProvider><WorkspaceFrame>{children}</WorkspaceFrame></WorkspaceLocaleProvider>');
    expect(launcher).toContain('lang={locale}');
    // Initial autofocus may compare the active root; it must never mutate the
    // document locale, classes, attributes or styles owned by the shell provider.
    const documentRoots: ts.PropertyAccessExpression[] = [];
    function visitDocumentRoots(node: ts.Node) {
      if (ts.isPropertyAccessExpression(node) && node.expression.getText() === 'document' && node.name.text === 'documentElement') documentRoots.push(node);
      ts.forEachChild(node, visitDocumentRoots);
    }
    visitDocumentRoots(file);
    expect(documentRoots).toHaveLength(1);
    const activeRootComparison = documentRoots[0].parent;
    expect(ts.isBinaryExpression(activeRootComparison)).toBe(true);
    expect(codeTokens(activeRootComparison.getText())).toEqual(codeTokens('active !== document.documentElement'));
    expect(launcher).not.toContain("permissionLanguage");
    expect(app).toContain('"/dashboard", "/sales", "/reports", "/stats", "/settings", "/suppliers", "/hr"');
    expect(app).toMatch(/<Route path=\{"\/hr"\}>[\s\S]*?<ProtectedRoute requiredPermission="hr">/);
    expect(app).toMatch(/<Route path=\{"\/installments"\}>[\s\S]*?<ProtectedRoute requiredPermission="installments">/);
    expect(navigation).toContain('href: "/accounting", icon: Receipt, iconAsset: "/manus-storage/accounting_bdff7ea9.webp", permission: "accounting"');
    expect(app).toMatch(/<Route path=\{"\/accounting"\}>\s*<ProtectedRoute requiredPermission="accounting">/);
    expect(navigation).toContain('href: "/reports", icon: TrendingUp, iconAsset: "/manus-storage/stats_067d0e8b.webp", permission: "reports"');
  });
  it("keeps search clearing category-preserving and reserves category reset for Show all applications", () => {
    const source = ts.createSourceFile('StoreAppLauncher.tsx', launcher, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let clearSearch: ts.VariableDeclaration | undefined;
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && node.name.getText() === 'clearSearch') clearSearch = node;
      ts.forEachChild(node, visit);
    }
    visit(source); expect(clearSearch).toBeDefined();
    expect(codeTokens(clearSearch!.initializer!.getText())).toEqual(codeTokens('() => { setQuery(""); setSuggestionsOpen(false); setActiveSuggestionHref(null); searchRef.current?.focus(); }'));
    const buttons = jsxNodes(launcher).filter(node => initializer(node, 'className') === '"launcher-reset-button"');
    expect(buttons).toHaveLength(2); expect(initializer(buttons[0], 'onClick')).toBe('clearSearch');
    expect(codeTokens(initializer(buttons[1], 'onClick')!)).toEqual(codeTokens('() => { setQuery(""); setCategory("all"); setSuggestionsOpen(false); setActiveSuggestionHref(null); searchRef.current?.focus(); }'));
    expect(containsCode(launcher, 'text("مسح البحث مع إبقاء الفئة", "Clear search, keep category")')).toBe(true);
    expect(launcher).toContain('text("عرض جميع التطبيقات", "Show all applications")');
  });
});
