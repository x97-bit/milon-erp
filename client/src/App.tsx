import { Spinner } from "@/components/ui/spinner";
import { Toaster } from "@/components/ui/sonner";
import "@/styles/counter-system.css";
import "@/styles/milon-unified-screen.css";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { DirectionProvider } from "@radix-ui/react-direction";
import { ProtectedRoute, StoreAccessBoundary } from "./components/ProtectedRoute";
import { PageTransition } from "./components/PageTransition";
import { GlobalPrefetcher } from "./components/GlobalPrefetcher";
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { PreloadableAppLayout as AppLayout } from "@/lib/routeWarming";
import { createStoreRoute } from "@/lib/instantStoreRoute";
import { AgentWorkspaceLocale } from "@/components/AgentWorkspaceLocale";
import { RouteLoader } from "@/components/WorkspaceRouteLoader";
import { readPresentationLocale, readWorkspaceLocale } from "@/contexts/WorkspaceLocale";
import { PUBLIC_LANGUAGE_KEY } from "@/components/public/PublicLocale";

const NotFound = lazy(() => import("@/pages/NotFound"));
const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));
const SuperAdminLayout = lazy(() => import("./components/SuperAdminLayout").then(module => ({ default: module.SuperAdminLayout })));

// Keep the public page split. Paint the same accessible loader on slow links,
// but commit the hero as soon as its module arrives, without a Suspense delay.
type LandingModule = typeof import("./pages/Landing");
let landingModule: LandingModule | undefined;
function Landing() {
  const [page, setPage] = useState(() => landingModule);
  const [failure, setFailure] = useState<{ error: unknown }>();
  useEffect(() => {
    if (page) return;
    let active = true;
    void import("./pages/Landing").then(module => {
      landingModule = module;
      if (active) setPage(module);
    }, error => { if (active) setFailure({ error }); });
    return () => { active = false; };
  }, [page]);
  if (failure) throw failure.error;
  if (!page) return <PageLoader />;
  const Content = page.default;
  return <Content />;
}

const lazyRoute = createStoreRoute(RouteLoader);
// Lazy load Home page (heavy with sales components)
const Sales = lazyRoute(() => import("./pages/Home"), ["/sales"]);
const StoreAppLauncher = lazyRoute(() => import("./pages/StoreAppLauncher"), ["/dashboard"]);

// Lazy load secondary pages for faster initial bundle
const Settings = lazyRoute(() => import("./pages/Settings"), ["/settings"]);
const Suppliers = lazyRoute(() => import("./pages/Suppliers"), ["/suppliers"]);
const Inventory = lazyRoute(() => import("./pages/Inventory"), ["/inventory"]);
const MigrateData = lazyRoute(() => import("./pages/MigrateData"), ["/migrate"]);

const Reports = lazyRoute(() => import("./pages/Reports"), ["/reports"]);
const StatsRedirect = lazy(() => import("./pages/StatsRedirect"));
const Profile = lazyRoute(() => import("./pages/Profile"), ["/profile"]);
const SupplierPurchases = lazyRoute(() => import("./pages/SupplierPurchases"), ["/purchases"]);
const SupplierAccountStatement = lazyRoute(() => import("./pages/SupplierAccountStatement"), ["/purchases/account-statement"]);
const Maintenance = lazyRoute(() => import("./pages/Maintenance"), ["/maintenance"]);
const Trash = lazyRoute(() => import("./pages/Trash"), ["/trash"]);
const Accounting = lazyRoute(() => import("./pages/Accounting"), ["/accounting"]);
const Debts = lazyRoute(() => import("./pages/Debts"), ["/debts"]);
const Installments = lazyRoute(() => import("./pages/Installments"), ["/installments"]);
const Delivery = lazyRoute(() => import("./pages/Delivery"), ["/delivery"]);
const CashRegister = lazyRoute(() => import("./pages/CashRegister"), ["/cash-register"]);
const AccountStatements = lazyRoute(() => import("./pages/AccountStatements"), ["/account-statements"]);
const Journal = lazyRoute(() => import("./pages/Journal"), ["/journal"]);
const InventoryMovements = lazyRoute(() => import("./pages/InventoryMovements"), ["/inventory/movements"]);
const NewSale = lazyRoute(() => import("./pages/NewSale"), ["/new-sale"]);
const Loyalty = lazyRoute(() => import("./pages/Loyalty"), ["/loyalty"]);
const Warranties = lazyRoute(() => import("@/pages/Warranties"), ["/warranties"]);
const WarrantyVerify = lazy(() => import("@/pages/WarrantyVerify"));
const AttendanceEnroll = lazy(() => import("@/pages/AttendanceEnroll"));
const AttendancePunch = lazyRoute(() => import("./pages/AttendancePunch"), ["/attendance"]);
const Play = lazy(() => import("./pages/Play"));
const SuperAdminOverview = lazy(() => import("./pages/SuperAdminOverview"));
const SuperAdminManagement = lazy(() => import("./pages/SuperAdminManagement"));
const SuperAdminAuditLog = lazy(() => import("./pages/SuperAdminAuditLog"));
const SuperAdminUsage = lazy(() => import("./pages/SuperAdminUsage"));
const SuperAdminMonitoring = lazy(() => import("./pages/SuperAdminMonitoring"));
const SuperAdminBackups = lazy(() => import("./pages/SuperAdminBackups"));
const SuperAdminAgents = lazy(() => import("./pages/SuperAdminAgents"));
const SuperAdminSubscriptionPlans = lazy(() => import("./pages/SuperAdminSubscriptionPlans"));
const AuditLogViewer = lazyRoute(() => import("./pages/AuditLogViewer"), ["/admin/audit-log"]);
const AgentLogin = lazy(() => import("./pages/AgentLogin"));
const AgentDashboard = lazy(() => import("./pages/AgentDashboard"));
const Referral = lazy(() => import("./pages/Referral"));
const Blog = lazy(() => import("./pages/Blog"));
const About = lazy(() => import("./pages/About"));
const HRManagement = lazyRoute(() => import("./pages/HRManagement"), ["/hr"]);
const Support = lazyRoute(() => import("./pages/Support"), ["/support"]);
const Terms = lazy(() => import("./pages/Terms"));
const Privacy = lazy(() => import("./pages/Privacy"));
const RepairTracking = lazy(() => import("./pages/RepairTracking"));
const SuperAdminSupport = lazy(() => import("./pages/SuperAdminSupport"));
const PlatformAccess = lazy(() => import("./pages/PlatformAccess"));
import { SuperAdminRoute } from "./components/SuperAdminRoute";

// Minimal inline loader - non-blocking, appears only for lazy chunks
export function PageLoader() {
  const [path] = useLocation();
  const internal = !PUBLIC_UNDER_STORE_PREFIX.some(prefix => path.startsWith(prefix)) &&
    (STORE_ROUTES.some(route => path === route || path.startsWith(`${route}/`)) || /^\/super-admin(?:\/|$)/.test(path) || path === "/agent/dashboard");
  // This fallback may be above either locale provider. Read presentation keys
  // only; never mount a provider or change the public/workspace preference.
  const language = internal ? readWorkspaceLocale() : readPresentationLocale(PUBLIC_LANGUAGE_KEY);
  const label = language === "ckb" ? "Milon بار دەکرێت" : language === "en" ? "Loading Milon" : "جاري تحميل Milon";
  return (
    <div className="xm-access-surface flex min-h-[100dvh] items-center justify-center" role="status" aria-live="polite" aria-busy="true" aria-label={label} lang={language} dir={language === "en" ? "ltr" : "rtl"}>
      <div className="flex flex-col items-center gap-3">
        <Spinner className="xm-transit-spinner" size={80} aria-hidden="true" />
        <span className="xm-transit-caption text-sm">{label}…</span>
      </div>
    </div>
  );
}

// Routes that use AppLayout (store dashboard pages)
const STORE_ROUTES = [
  "/dashboard", "/sales", "/reports", "/stats", "/settings", "/suppliers", "/hr",
  "/inventory", "/inventory/movements", "/migrate",
  "/purchases", "/purchases/account-statement",
  "/maintenance", "/profile", "/admin/audit-log",
  "/accounting", "/debts", "/installments", "/warranties",
  "/loyalty", "/delivery", "/cash-register", "/trash", "/support",
  "/account-statements", "/journal", "/new-sale", "/attendance",
];
// Public pages that live under a store route prefix (no store layout, no login).
const PUBLIC_UNDER_STORE_PREFIX = ["/attendance/enroll/"];

// Routes that use SuperAdminLayout
const SUPER_ADMIN_ROUTES = [
  "/super-admin", "/super-admin/management", "/super-admin/audit-log",
  "/super-admin/usage", "/super-admin/monitoring", "/super-admin/backups", "/super-admin/agents", "/super-admin/subscription-plans",
  "/super-admin/support",
];

function useLayoutType() {
  const [location] = useLocation();
  return useMemo(() => {
    if (PUBLIC_UNDER_STORE_PREFIX.some(p => location.startsWith(p))) return "none";
    if (STORE_ROUTES.some(r => location === r || (r !== "/inventory" && r !== "/attendance" && location.startsWith(r + "/")))) {
      return "store";
    }
    if (SUPER_ADMIN_ROUTES.some(r => location === r || location.startsWith(r + "/"))) {
      return "super-admin";
    }
    return "none";
  }, [location]);
}

/** Store pages content - only the inner content, no layout wrapper */
function StoreRoutes() {
  return (
    <Switch>
      <Route path="/dashboard">
        <ProtectedRoute>
          <Suspense fallback={<RouteLoader />}><StoreAppLauncher /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path="/sales">
        <ProtectedRoute requiredPermission="sales">
          <Suspense fallback={<RouteLoader />}><Sales /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/reports"}>
        <ProtectedRoute requiredPermission="reports">
          <Suspense fallback={<RouteLoader />}><Reports /></Suspense>
        </ProtectedRoute>
      </Route>
      {/* Retired «الإحصائيات والأرباح»: old links redirect to Reports or Accounting analysis. */}
      <Route path={"/stats"}>
        <ProtectedRoute>
          <Suspense fallback={<RouteLoader />}><StatsRedirect /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/settings"}>
        <ProtectedRoute requiredPermission="settings">
          <Suspense fallback={<RouteLoader />}><Settings /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/suppliers"}>
        <ProtectedRoute requiredPermission="suppliers">
          <Suspense fallback={<RouteLoader />}><Suppliers /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/inventory/movements"}>
        <ProtectedRoute requiredPermission="inventory">
          <Suspense fallback={<RouteLoader />}><InventoryMovements /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/inventory"}>
        <ProtectedRoute requiredPermission="inventory">
          <Suspense fallback={<RouteLoader />}><Inventory /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/migrate"}>
        <ProtectedRoute storeAdminOnly>
          <Suspense fallback={<RouteLoader />}><MigrateData /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/purchases/account-statement"}>
        <ProtectedRoute requiredPermission="purchases">
          <Suspense fallback={<RouteLoader />}><SupplierAccountStatement /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/purchases"}>
        <ProtectedRoute requiredPermission="purchases">
          <Suspense fallback={<RouteLoader />}><SupplierPurchases /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/maintenance"}>
        <ProtectedRoute requiredPermission="maintenance">
          <Suspense fallback={<RouteLoader />}><Maintenance /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/profile"}>
        <ProtectedRoute>
          <Suspense fallback={<RouteLoader />}><Profile /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/admin/audit-log"}>
        <ProtectedRoute storeAdminOnly>
          <Suspense fallback={<RouteLoader />}><AuditLogViewer /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/accounting"}>
        <ProtectedRoute requiredPermission="accounting">
          <Suspense fallback={<RouteLoader />}><Accounting /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/debts"}>
        <ProtectedRoute requiredPermission="debts">
          <Suspense fallback={<RouteLoader />}><Debts /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/installments"}>
        <ProtectedRoute requiredPermission="installments">
          <Suspense fallback={<RouteLoader />}><Installments /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/delivery"}>
        <ProtectedRoute requiredPermission="sales">
          <Suspense fallback={<RouteLoader />}><Delivery /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/attendance"}>
        <ProtectedRoute>
          <Suspense fallback={<RouteLoader />}><AttendancePunch /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/cash-register"}>
        <ProtectedRoute requiredPermission="cashRegister">
          <Suspense fallback={<RouteLoader />}><CashRegister /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/account-statements"}>
        <ProtectedRoute requiredPermission="accounting">
          <Suspense fallback={<RouteLoader />}><AccountStatements /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/journal"}>
        <ProtectedRoute requiredPermission="journal">
          <Suspense fallback={<RouteLoader />}><Journal /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/new-sale"}>
        <ProtectedRoute requiredPermission="newSale">
          <Suspense fallback={<RouteLoader />}><NewSale /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/warranties"}>
        <ProtectedRoute requiredPermission="maintenance">
          <Suspense fallback={<RouteLoader />}><Warranties /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/loyalty"}>
        <ProtectedRoute requiredPermission="loyalty">
          <Suspense fallback={<RouteLoader />}><Loyalty /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/trash"}>
        <ProtectedRoute requiredPermission="trash">
          <Suspense fallback={<RouteLoader />}><Trash /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/support"}>
        <ProtectedRoute>
          <Suspense fallback={<RouteLoader />}><Support /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/hr"}>
        <ProtectedRoute requiredPermission="hr">
          <Suspense fallback={<RouteLoader />}><HRManagement /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route>
        <NotFound />
      </Route>
    </Switch>
  );
}

/** Super Admin pages content - only the inner content, no layout wrapper */
function SuperAdminRoutes() {
  return (
    <Switch>
      <Route path="/super-admin">
        <Suspense fallback={<RouteLoader />}><SuperAdminOverview /></Suspense>
      </Route>
      <Route path="/super-admin/management">
        <Suspense fallback={<RouteLoader />}><SuperAdminManagement /></Suspense>
      </Route>
      <Route path="/super-admin/audit-log">
        <Suspense fallback={<RouteLoader />}><SuperAdminAuditLog /></Suspense>
      </Route>
      <Route path="/super-admin/usage">
        <Suspense fallback={<RouteLoader />}><SuperAdminUsage /></Suspense>
      </Route>
      <Route path="/super-admin/monitoring">
        <Suspense fallback={<RouteLoader />}><SuperAdminMonitoring /></Suspense>
      </Route>
      <Route path="/super-admin/backups">
        <Suspense fallback={<RouteLoader />}><SuperAdminBackups /></Suspense>
      </Route>
      <Route path="/super-admin/agents">
        <Suspense fallback={<RouteLoader />}><SuperAdminAgents /></Suspense>
      </Route>
      <Route path="/super-admin/subscription-plans">
        <Suspense fallback={<RouteLoader />}><SuperAdminSubscriptionPlans /></Suspense>
      </Route>
      <Route path="/super-admin/support">
        <Suspense fallback={<RouteLoader />}><SuperAdminSupport /></Suspense>
      </Route>
      <Route>
        <NotFound />
      </Route>
    </Switch>
  );
}

/** Public/standalone routes that don't use any persistent layout */
function PublicRoutes() {
  return (
    <Switch>
      <Route path="/platform-access">
        <Suspense fallback={<PageLoader />}><PlatformAccess /></Suspense>
      </Route>
      <Route path="/landing">
        <Suspense fallback={<PageLoader />}><Landing /></Suspense>
      </Route>
      <Route path="/">
        <Suspense fallback={<PageLoader />}><Landing /></Suspense>
      </Route>
      <Route path="/login">
        <Login />
      </Route>
      <Route path="/register">
        <Suspense fallback={<PageLoader />}><Register /></Suspense>
      </Route>
      <Route path="/play/:token?">
        <Suspense fallback={<PageLoader />}><Play /></Suspense>
      </Route>
      <Route path="/warranty/verify">
        <Suspense fallback={<PageLoader />}><WarrantyVerify /></Suspense>
      </Route>
      <Route path="/attendance/enroll/:token">
        <Suspense fallback={<PageLoader />}><AttendanceEnroll /></Suspense>
      </Route>
      <Route path="/repair-tracking">
        <Suspense fallback={<PageLoader />}><RepairTracking /></Suspense>
      </Route>
      <Route path="/blog/:slug">
        <Suspense fallback={<PageLoader />}><Blog /></Suspense>
      </Route>
      <Route path="/blog">
        <Suspense fallback={<PageLoader />}><Blog /></Suspense>
      </Route>
      <Route path="/about">
        <Suspense fallback={<PageLoader />}><About /></Suspense>
      </Route>
      <Route path="/terms">
        <Suspense fallback={<PageLoader />}><Terms /></Suspense>
      </Route>
      <Route path="/privacy">
        <Suspense fallback={<PageLoader />}><Privacy /></Suspense>
      </Route>
      {/* Agent Routes */}
      <Route path="/agent/login">
        <Suspense fallback={<PageLoader />}><AgentLogin /></Suspense>
      </Route>
      <Route path="/agent/dashboard">
        <AgentWorkspaceLocale><Suspense fallback={<PageLoader />}><AgentDashboard /></Suspense></AgentWorkspaceLocale>
      </Route>
      {/* Referral Route */}
      <Route path="/ref/:code">
        <Suspense fallback={<PageLoader />}><Referral /></Suspense>
      </Route>
      <Route path={"/404"}>
        <Suspense fallback={<PageLoader />}><NotFound /></Suspense>
      </Route>
      <Route>
        <Suspense fallback={<PageLoader />}><NotFound /></Suspense>
      </Route>
    </Switch>
  );
}

function Router() {
  const layoutType = useLayoutType();

  return (
    <PageTransition disabled={layoutType === "store"}>
      {layoutType === "store" && (
        <StoreAccessBoundary>
          <Suspense fallback={<PageLoader />}>
            <GlobalPrefetcher />
            <AppLayout>
              <StoreRoutes />
            </AppLayout>
          </Suspense>
        </StoreAccessBoundary>
      )}
      {layoutType === "super-admin" && (
        <SuperAdminRoute>
          <Suspense fallback={<PageLoader />}>
            <SuperAdminLayout>
              <SuperAdminRoutes />
            </SuperAdminLayout>
          </Suspense>
        </SuperAdminRoute>
      )}
      {layoutType === "none" && (
        <PublicRoutes />
      )}
    </PageTransition>
  );
}

function App() {
  // One visual scope for every role and portalled control; no auth/data logic.
  useEffect(() => {
    document.body.classList.add("milon-counter-active", "milon-unified-screen");
    return () => document.body.classList.remove("milon-counter-active", "milon-unified-screen");
  }, []);
  return (
    <ErrorBoundary>
      {/* Arabic-first product: Radix primitives (Tabs, Select, menus) otherwise
          default to dir="ltr" and lay tab rows and keyboard order out backwards. */}
      <DirectionProvider dir="rtl">
      <ThemeProvider defaultTheme="light" switchable={true}>
        <Toaster
          position="top-center"
          toastOptions={{
            duration: 2000,
            className: 'shadow-lg border border-border',
          }}
        />
        <Router />
      </ThemeProvider>
      </DirectionProvider>
    </ErrorBoundary>
  );
}

export default App;
