import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { PageTransition } from "./components/PageTransition";
import { GlobalPrefetcher } from "./components/GlobalPrefetcher";
import { AppLayout } from "./components/AppLayout";
import { SuperAdminLayout } from "./components/SuperAdminLayout";
import { Suspense, lazy, useMemo } from "react";

// Eager load critical page (login)
import Login from "./pages/Login";

// Lazy load Landing page (heavy with framer-motion animations)
const Landing = lazy(() => import("./pages/Landing"));

// Lazy load Home page (heavy with sales components)
const Home = lazy(() => import("./pages/Home"));

// Lazy load secondary pages for faster initial bundle
const Settings = lazy(() => import("./pages/Settings"));
const Suppliers = lazy(() => import("./pages/Suppliers"));
const Inventory = lazy(() => import("./pages/Inventory"));
const MigrateData = lazy(() => import("./pages/MigrateData"));

const ProfitReport = lazy(() => import("./pages/ProfitReport"));
const Profile = lazy(() => import("./pages/Profile"));
const SupplierPurchases = lazy(() => import("./pages/SupplierPurchases"));
const SupplierAccountStatement = lazy(() => import("./pages/SupplierAccountStatement"));
const Maintenance = lazy(() => import("./pages/Maintenance"));
const Admin = lazy(() => import("./pages/Admin"));
const Trash = lazy(() => import("./pages/Trash"));
const Accounting = lazy(() => import("./pages/Accounting"));
const Debts = lazy(() => import("./pages/Debts"));
const Installments = lazy(() => import("./pages/Installments"));
const Delivery = lazy(() => import("./pages/Delivery"));
const CashRegister = lazy(() => import("./pages/CashRegister"));
const AccountStatements = lazy(() => import("./pages/AccountStatements"));
const Journal = lazy(() => import("./pages/Journal"));
const InventoryMovements = lazy(() => import("./pages/InventoryMovements"));
const NewSale = lazy(() => import("./pages/NewSale"));
const Loyalty = lazy(() => import("./pages/Loyalty"));
const Warranties = lazy(() => import("@/pages/Warranties"));
const WarrantyVerify = lazy(() => import("@/pages/WarrantyVerify"));
const Play = lazy(() => import("./pages/Play"));
const SuperAdminOverview = lazy(() => import("./pages/SuperAdminOverview"));
const SuperAdminManagement = lazy(() => import("./pages/SuperAdminManagement"));
const SuperAdminAuditLog = lazy(() => import("./pages/SuperAdminAuditLog"));
const SuperAdminUsage = lazy(() => import("./pages/SuperAdminUsage"));
const SuperAdminMonitoring = lazy(() => import("./pages/SuperAdminMonitoring"));
const SuperAdminAgents = lazy(() => import("./pages/SuperAdminAgents"));
const AuditLogViewer = lazy(() => import("./pages/AuditLogViewer"));
const AgentLogin = lazy(() => import("./pages/AgentLogin"));
const AgentDashboard = lazy(() => import("./pages/AgentDashboard"));
const Referral = lazy(() => import("./pages/Referral"));
const Blog = lazy(() => import("./pages/Blog"));
const About = lazy(() => import("./pages/About"));
const Pricing = lazy(() => import("./pages/Pricing"));
const HRManagement = lazy(() => import("./pages/HRManagement"));
const Support = lazy(() => import("./pages/Support"));
const Terms = lazy(() => import("./pages/Terms"));
const Privacy = lazy(() => import("./pages/Privacy"));
const SuperAdminSupport = lazy(() => import("./pages/SuperAdminSupport"));
import { SuperAdminRoute } from "./components/SuperAdminRoute";

// Minimal inline loader - non-blocking, appears only for lazy chunks
function PageLoader() {
  return (
    <div className="flex items-center justify-center min-h-[200px]">
      <div className="w-6 h-6 border-2 border-primary/20 border-t-primary rounded-full animate-spin" />
    </div>
  );
}

// Routes that use AppLayout (store dashboard pages)
const STORE_ROUTES = [
  "/dashboard", "/stats", "/settings", "/suppliers",
  "/inventory", "/inventory/movements", "/migrate",
  "/purchases", "/purchases/account-statement",
  "/maintenance", "/profile", "/admin", "/admin/audit-log",
  "/accounting", "/debts", "/installments", "/warranties",
  "/loyalty", "/delivery", "/cash-register", "/trash", "/support",
  "/account-statements", "/journal", "/new-sale",
];

// Routes that use SuperAdminLayout
const SUPER_ADMIN_ROUTES = [
  "/super-admin", "/super-admin/management", "/super-admin/audit-log",
  "/super-admin/usage", "/super-admin/monitoring", "/super-admin/agents",
  "/super-admin/support",
];

function useLayoutType() {
  const [location] = useLocation();
  return useMemo(() => {
    if (STORE_ROUTES.some(r => location === r || (r !== "/inventory" && location.startsWith(r + "/")))) {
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
        <ProtectedRoute requiredPermission="sales">
          <Suspense fallback={<PageLoader />}><Home /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/stats"}>
        <ProtectedRoute requiredPermission="reports">
          <Suspense fallback={<PageLoader />}><ProfitReport /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/settings"}>
        <ProtectedRoute requiredPermission="settings">
          <Suspense fallback={<PageLoader />}><Settings /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/suppliers"}>
        <ProtectedRoute requiredPermission="suppliers">
          <Suspense fallback={<PageLoader />}><Suppliers /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/inventory/movements"}>
        <ProtectedRoute requiredPermission="inventory">
          <Suspense fallback={<PageLoader />}><InventoryMovements /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/inventory"}>
        <ProtectedRoute requiredPermission="inventory">
          <Suspense fallback={<PageLoader />}><Inventory /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/migrate"}>
        <ProtectedRoute>
          <Suspense fallback={<PageLoader />}><MigrateData /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/purchases/account-statement"}>
        <ProtectedRoute requiredPermission="purchases">
          <Suspense fallback={<PageLoader />}><SupplierAccountStatement /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/purchases"}>
        <ProtectedRoute requiredPermission="purchases">
          <Suspense fallback={<PageLoader />}><SupplierPurchases /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/maintenance"}>
        <ProtectedRoute requiredPermission="maintenance">
          <Suspense fallback={<PageLoader />}><Maintenance /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/profile"}>
        <ProtectedRoute>
          <Suspense fallback={<PageLoader />}><Profile /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/admin"}>
        <ProtectedRoute storeAdminOnly>
          <Suspense fallback={<PageLoader />}><Admin /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/admin/audit-log"}>
        <ProtectedRoute storeAdminOnly>
          <Suspense fallback={<PageLoader />}><AuditLogViewer /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/accounting"}>
        <ProtectedRoute requiredPermission="reports">
          <Suspense fallback={<PageLoader />}><Accounting /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/debts"}>
        <ProtectedRoute requiredPermission="debts">
          <Suspense fallback={<PageLoader />}><Debts /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/installments"}>
        <ProtectedRoute requiredPermission="sales">
          <Suspense fallback={<PageLoader />}><Installments /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/delivery"}>
        <ProtectedRoute requiredPermission="sales">
          <Suspense fallback={<PageLoader />}><Delivery /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/cash-register"}>
        <ProtectedRoute requiredPermission="accounting">
          <Suspense fallback={<PageLoader />}><CashRegister /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/account-statements"}>
        <ProtectedRoute requiredPermission="accounting">
          <Suspense fallback={<PageLoader />}><AccountStatements /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/journal"}>
        <ProtectedRoute requiredPermission="accounting">
          <Suspense fallback={<PageLoader />}><Journal /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/new-sale"}>
        <ProtectedRoute requiredPermission="sales">
          <Suspense fallback={<PageLoader />}><NewSale /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/warranties"}>
        <ProtectedRoute requiredPermission="maintenance">
          <Suspense fallback={<PageLoader />}><Warranties /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/loyalty"}>
        <ProtectedRoute requiredPermission="loyalty">
          <Suspense fallback={<PageLoader />}><Loyalty /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/trash"}>
        <ProtectedRoute requiredPermission="trash">
          <Suspense fallback={<PageLoader />}><Trash /></Suspense>
        </ProtectedRoute>
      </Route>
      <Route path={"/support"}>
        <ProtectedRoute>
          <Suspense fallback={<PageLoader />}><Support /></Suspense>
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
        <SuperAdminRoute><Suspense fallback={<PageLoader />}><SuperAdminOverview /></Suspense></SuperAdminRoute>
      </Route>
      <Route path="/super-admin/management">
        <SuperAdminRoute><Suspense fallback={<PageLoader />}><SuperAdminManagement /></Suspense></SuperAdminRoute>
      </Route>
      <Route path="/super-admin/audit-log">
        <SuperAdminRoute><Suspense fallback={<PageLoader />}><SuperAdminAuditLog /></Suspense></SuperAdminRoute>
      </Route>
      <Route path="/super-admin/usage">
        <SuperAdminRoute><Suspense fallback={<PageLoader />}><SuperAdminUsage /></Suspense></SuperAdminRoute>
      </Route>
      <Route path="/super-admin/monitoring">
        <SuperAdminRoute><Suspense fallback={<PageLoader />}><SuperAdminMonitoring /></Suspense></SuperAdminRoute>
      </Route>
      <Route path="/super-admin/agents">
        <SuperAdminRoute><Suspense fallback={<PageLoader />}><SuperAdminAgents /></Suspense></SuperAdminRoute>
      </Route>
      <Route path="/super-admin/support">
        <SuperAdminRoute><Suspense fallback={<PageLoader />}><SuperAdminSupport /></Suspense></SuperAdminRoute>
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
      <Route path="/landing">
        <Suspense fallback={<PageLoader />}><Landing /></Suspense>
      </Route>
      <Route path="/">
        <Suspense fallback={<PageLoader />}><Landing /></Suspense>
      </Route>
      <Route path="/login">
        <Login />
      </Route>
      <Route path="/play/:token?">
        <Suspense fallback={<PageLoader />}><Play /></Suspense>
      </Route>
      <Route path="/warranty/verify">
        <Suspense fallback={<PageLoader />}><WarrantyVerify /></Suspense>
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
      <Route path="/pricing">
        <Suspense fallback={<PageLoader />}><Pricing /></Suspense>
      </Route>
      <Route path="/terms">
        <Suspense fallback={<PageLoader />}><Terms /></Suspense>
      </Route>
      <Route path="/privacy">
        <Suspense fallback={<PageLoader />}><Privacy /></Suspense>
      </Route>
      <Route path={"/hr"}>
        <ProtectedRoute requiredPermission="hr">
          <Suspense fallback={<PageLoader />}><HRManagement /></Suspense>
        </ProtectedRoute>
      </Route>
      {/* Agent Routes */}
      <Route path="/agent/login">
        <Suspense fallback={<PageLoader />}><AgentLogin /></Suspense>
      </Route>
      <Route path="/agent/dashboard">
        <Suspense fallback={<PageLoader />}><AgentDashboard /></Suspense>
      </Route>
      {/* Referral Route */}
      <Route path="/ref/:code">
        <Suspense fallback={<PageLoader />}><Referral /></Suspense>
      </Route>
      <Route path={"/404"}>
        <NotFound />
      </Route>
      <Route>
        <NotFound />
      </Route>
    </Switch>
  );
}

function Router() {
  const layoutType = useLayoutType();

  return (
    <PageTransition>
      {layoutType === "store" && (
        <AppLayout>
          <StoreRoutes />
        </AppLayout>
      )}
      {layoutType === "super-admin" && (
        <SuperAdminLayout>
          <SuperAdminRoutes />
        </SuperAdminLayout>
      )}
      {layoutType === "none" && (
        <PublicRoutes />
      )}
    </PageTransition>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light" switchable={true}>
        <TooltipProvider>
          <Toaster
            position="top-center"
            toastOptions={{
              duration: 2000,
              className: 'shadow-lg border border-border',
            }}
          />
          <GlobalPrefetcher />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
