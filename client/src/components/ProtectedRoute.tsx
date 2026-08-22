/**
 * Protected Route Component - Optimized for instant navigation
 * Redirects to login page if not authenticated
 * Checks subscription status (blocks frozen/expired/cancelled stores)
 * Checks page-level permissions for non-admin users
 * Redirects to first available page based on permissions
 * 
 * Role Hierarchy:
 * - admin: Super Admin (مدير النظام) → redirected to /super-admin
 * - store_admin: Store Owner (مدير المحل) → full store access (if subscription active)
 * - user: Employee (موظف) → limited access based on permissions (if subscription active)
 */

import { ReactNode, useEffect, useMemo } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { ShieldX } from "lucide-react";
import SubscriptionBlocked from "@/pages/SubscriptionBlocked";

interface ProtectedRouteProps {
  children: ReactNode;
  storeAdminOnly?: boolean;
  requiredPermission?: string;
}

// Define page order for finding first available page
const pageOrder = [
  { path: "/dashboard", permission: "sales" },
  { path: "/purchases", permission: "purchases" },
  { path: "/suppliers", permission: "suppliers" },
  { path: "/inventory", permission: "inventory" },
  { path: "/maintenance", permission: "maintenance" },
  { path: "/returns", permission: "returns" },
  { path: "/accessories", permission: "accessories" },
  { path: "/stats", permission: "accounting" },
  { path: "/accounting", permission: "accounting" },
  { path: "/debts", permission: "debts" },
  { path: "/installments", permission: "installments" },
  { path: "/loyalty", permission: "loyalty" },
  { path: "/settings", permission: "settings" },
  { path: "/trash", permission: "trash" },
];

// Helper function to check permission
function checkPermission(permission: string, perms: any): boolean {
  if (!perms) return true;
  switch (permission) {
    case "sales": return perms.salesView !== false;
    case "inventory": return perms.inventoryView !== false;
    case "purchases": return perms.purchasesView !== false;
    case "suppliers": return perms.suppliersView !== false;
    case "maintenance": return perms.maintenanceView !== false;
    case "accessories": return perms.accessoriesView !== false;
    case "accounting": return perms.accountingView !== false;
    case "returns": return perms.returnsView !== false;
    case "debts": return perms.debtsView !== false;
    case "installments": return perms.installmentsView !== false;
    case "loyalty": return perms.loyaltyView !== false;
    case "games": return perms.gamesView !== false;
    case "users": return perms.usersView === true;
    case "reports": return perms.reportsView !== false;
    case "settings": return perms.settingsAccess === true;
    case "trash": return perms.trashAccess === true;
    case "backup": return perms.backupAccess === true;
    case "hr": return perms.hrView !== false;
    default: return true;
  }
}

function findFirstAvailablePage(perms: any): string {
  for (const page of pageOrder) {
    if (checkPermission(page.permission, perms)) {
      return page.path;
    }
  }
  return "/profile";
}

export function ProtectedRoute({ children, storeAdminOnly = false, requiredPermission }: ProtectedRouteProps) {
  const [location, setLocation] = useLocation();

  const authOpenId = sessionStorage.getItem("authOpenId") || "";
  const authRole = sessionStorage.getItem("authRole") || "user";
  const isStoreAdmin = authRole === "store_admin" || authRole === "admin";
  const isSuperAdmin = authRole === "admin";
  const isAuthenticatedLocal = sessionStorage.getItem("isAuthenticated") === "true" && !!authOpenId;

  // Fetch permissions for regular users only
  const { data: permsData, isLoading: permsLoading } = trpc.permissions.get.useQuery(
    undefined,
    { 
      enabled: isAuthenticatedLocal && !isStoreAdmin,
      staleTime: 120_000, // Cache for 2 minutes
      gcTime: 300_000,
    }
  );

  // Check subscription - use longer stale time to avoid blocking navigation
  const { data: subscriptionData, isLoading: subscriptionLoading } = trpc.users.checkSubscription.useQuery(
    undefined,
    { 
      enabled: isAuthenticatedLocal && !isSuperAdmin,
      staleTime: 120_000, // Cache for 2 minutes
      gcTime: 300_000,
      refetchOnWindowFocus: false,
    }
  );

  // Compute access decision synchronously where possible
  const accessDecision = useMemo(() => {
    // Not authenticated
    if (!isAuthenticatedLocal) {
      return { action: "redirect", target: "/login" };
    }

    // Super admin redirect
    if (isSuperAdmin && !location.startsWith("/super-admin")) {
      return { action: "redirect", target: "/super-admin" };
    }

    // Store admin has full access immediately (subscription checked in background)
    if (isStoreAdmin && !storeAdminOnly) {
      return { action: "allow" };
    }
    if (isStoreAdmin && storeAdminOnly) {
      return { action: "allow" };
    }

    // Regular user - need permissions
    if (permsLoading) {
      return { action: "loading" };
    }

    // Store admin only route for non-store-admin
    if (storeAdminOnly) {
      const firstPage = findFirstAvailablePage(permsData);
      return { action: "redirect", target: firstPage };
    }

    // Check specific permission
    if (requiredPermission) {
      const hasPermission = checkPermission(requiredPermission, permsData);
      if (hasPermission) {
        return { action: "allow" };
      }
      const firstPage = findFirstAvailablePage(permsData);
      if (location !== firstPage) {
        return { action: "redirect", target: firstPage };
      }
      return { action: "denied" };
    }

    // Home page - check sales permission
    if (location === "/dashboard") {
      const hasSalesPermission = checkPermission("sales", permsData);
      if (hasSalesPermission) {
        return { action: "allow" };
      }
      const firstPage = findFirstAvailablePage(permsData);
      if (firstPage !== "/dashboard") {
        return { action: "redirect", target: firstPage };
      }
      return { action: "denied" };
    }

    return { action: "allow" };
  }, [isAuthenticatedLocal, isSuperAdmin, isStoreAdmin, storeAdminOnly, requiredPermission, permsData, permsLoading, location]);

  // Handle redirects
  useEffect(() => {
    if (accessDecision.action === "redirect" && accessDecision.target) {
      setLocation(accessDecision.target);
    }
  }, [accessDecision, setLocation]);

  // Instant render for store admins - no loading screen
  if (accessDecision.action === "allow") {
    // Check subscription in background - only block if data is loaded and not active
    if (!isSuperAdmin && subscriptionData && subscriptionData.status !== "active") {
      return (
        <SubscriptionBlocked
          status={subscriptionData.status}
          reason={subscriptionData.reason}
          endDate={subscriptionData.endDate}
          storeName={subscriptionData.storeName}
        />
      );
    }
    return <>{children}</>;
  }

  // Loading state - minimal spinner
  if (accessDecision.action === "loading") {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-8 h-8 border-3 border-primary/20 border-t-primary rounded-full animate-spin" />
      </div>
    );
  }

  // Permission denied
  if (accessDecision.action === "denied") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center p-8 bg-card rounded-2xl border border-destructive/20 max-w-md">
          <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-red-500/10 flex items-center justify-center">
            <ShieldX className="w-8 h-8 text-red-500" />
          </div>
          <h2 className="text-xl font-bold text-foreground mb-2">غير مصرح بالوصول</h2>
          <p className="text-muted-foreground mb-4">
            ليس لديك صلاحية للوصول إلى أي صفحة. يرجى التواصل مع المسؤول للحصول على الصلاحيات المطلوبة.
          </p>
          <button
            onClick={() => {
              sessionStorage.clear();
              fetch("/api/logout", { method: "POST", credentials: "include" }).catch(() => {});
              setLocation("/login");
            }}
            className="px-4 py-2 bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg transition-colors"
          >
            تسجيل الخروج
          </button>
        </div>
      </div>
    );
  }

  // Redirecting - show nothing
  return null;
}
