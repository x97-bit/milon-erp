/**
 * SIDEBAR — Arc Browser / Linear inspired
 * Radical redesign: colored icon pills, gradient active state, premium spacing
 */

import { useState, useCallback, useMemo, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { AnimatePresence, motion } from "framer-motion";
import {
  LayoutDashboard,
  ShoppingBag,
  Package,
  Wrench,
  Settings,
  TrendingUp,
  CreditCard,
  User,
  LogOut,
  ChevronLeft,
  Trash2,
  Truck,
  Receipt,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Sun,
  Moon,
  BookOpen,
  Gift,
  ShieldCheck,
  UsersRound,
  LifeBuoy,
  Wallet,
  FileText,
  PlusCircle,
} from "lucide-react";
import { toast } from "sonner";
import { usePermissions } from "@/hooks/usePermissions";
import { useTheme } from "@/contexts/ThemeContext";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { BRAND_LOGO_URL } from "@shared/brand";

export const SIDEBAR_WIDTH = 270;
export const SIDEBAR_COLLAPSED_WIDTH = 76;

interface NavItem {
  label: string;
  href: string;
  icon: React.ElementType;
  permission?: string;
  shortcut?: string;
  color?: string;
  section?: string;
  children?: { label: string; href: string; icon: React.ElementType }[];
}

const allNavItems: NavItem[] = [
  // العمليات
  { label: "بيع جديد", href: "/new-sale", icon: PlusCircle, permission: "sales", shortcut: "1", color: "from-green-500 to-emerald-600", section: "العمليات" },
  { label: "المبيعات", href: "/dashboard", icon: LayoutDashboard, permission: "sales", shortcut: "2", color: "from-blue-500 to-blue-600" },
  { label: "المشتريات", href: "/purchases", icon: ShoppingBag, permission: "purchases", shortcut: "2", color: "from-violet-500 to-violet-600" },
  { label: "المخزون", href: "/inventory", icon: Package, permission: "inventory", shortcut: "3", color: "from-amber-500 to-amber-600" },
  { label: "الموردين", href: "/suppliers", icon: Truck, permission: "suppliers", shortcut: "4", color: "from-emerald-500 to-emerald-600" },
  { label: "الصيانة", href: "/maintenance", icon: Wrench, permission: "maintenance", shortcut: "5", color: "from-orange-500 to-orange-600" },
  { label: "التوصيل", href: "/delivery", icon: Truck, permission: "sales", color: "from-cyan-500 to-cyan-600" },
  // المالية
  { label: "الأقساط", href: "/installments", icon: CreditCard, permission: "installments", shortcut: "6", color: "from-pink-500 to-pink-600", section: "المالية" },
  { label: "الديون", href: "/debts", icon: BookOpen, permission: "debts", shortcut: "7", color: "from-red-500 to-red-600" },
  { label: "القاصة", href: "/cash-register", icon: Wallet, permission: "accounting", color: "from-green-500 to-green-600" },
  { label: "المصروفات", href: "/accounting", icon: Receipt, permission: "accounting", shortcut: "8", color: "from-slate-500 to-slate-600" },
  { label: "كشوفات الحساب", href: "/account-statements", icon: FileText, permission: "accounting", color: "from-indigo-500 to-indigo-600" },
  { label: "دفتر اليومية", href: "/journal", icon: BookOpen, permission: "accounting", color: "from-teal-500 to-teal-600" },
  { label: "التقارير", href: "/stats", icon: TrendingUp, permission: "accounting", shortcut: "9", color: "from-purple-500 to-purple-600" },
  // الإدارة
  { label: "الضمان", href: "/warranties", icon: ShieldCheck, permission: "maintenance", color: "from-sky-500 to-sky-600", section: "الإدارة" },
  { label: "الموظفين", href: "/hr", icon: UsersRound, permission: "hr", color: "from-fuchsia-500 to-fuchsia-600" },
  { label: "الولاء", href: "/loyalty", icon: Gift, permission: "loyalty", color: "from-rose-500 to-rose-600" },
  { label: "الإعدادات", href: "/settings", icon: Settings, permission: "settings", shortcut: "0", color: "from-zinc-500 to-zinc-600" },
  { label: "المحذوفات", href: "/trash", icon: Trash2, permission: "trash", color: "from-stone-500 to-stone-600" },
  { label: "الدعم", href: "/support", icon: LifeBuoy, color: "from-lime-500 to-lime-600" },
];

export function Sidebar() {
  const [location, setLocation] = useLocation();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sidebar-collapsed") === "true");
  const [mobileOpen, setMobileOpen] = useState(false);
  const { canView } = usePermissions();
  const { theme, toggleTheme } = useTheme();
  const utils = trpc.useUtils();
  const { data: supportUnread } = trpc.support.unreadCount.useQuery(undefined, {
    refetchInterval: 30000,
  });

  const navItems = useMemo(() => {
    return allNavItems.filter(item => {
      if (!item.permission) return true;
      return canView(item.permission);
    });
  }, [canView]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey) {
        const num = e.key;
        const item = navItems.find(i => i.shortcut === num);
        if (item) {
          e.preventDefault();
          setLocation(item.href);
        }
      }
      if (e.ctrlKey && e.key === "b" && !e.shiftKey) {
        e.preventDefault();
        setCollapsed(prev => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [navItems, setLocation]);

  useEffect(() => { setMobileOpen(false); }, [location]);

  // Prefetch data on hover
  const prefetchData = useCallback((href: string) => {
    switch (href) {
      case "/dashboard": utils.sales.list.prefetch(); break;
      case "/inventory": import("@/pages/Inventory"); utils.inventory.list.prefetch(); break;
      case "/purchases": import("@/pages/SupplierPurchases"); utils.supplierPurchases.list.prefetch(); utils.suppliers.list.prefetch(); break;
      case "/suppliers": import("@/pages/Suppliers"); utils.suppliers.list.prefetch(); break;
      case "/maintenance": import("@/pages/Maintenance"); utils.maintenance.list.prefetch(); break;
      case "/settings": import("@/pages/Settings"); utils.settings.getAll.prefetch(); break;
      case "/stats": import("@/pages/ProfitReport"); utils.sales.list.prefetch(); utils.accounting.overview.prefetch({ period: "month" }); break;
      case "/accounting": import("@/pages/Accounting"); utils.accounting.overview.prefetch({ period: "month" }); break;
      case "/installments": import("@/pages/Installments"); utils.installments.list.prefetch({ status: "all", limit: 50, offset: 0 }); utils.installments.stats.prefetch(); break;
      case "/loyalty": import("@/pages/Loyalty"); utils.loyalty.stats.overview.prefetch(); break;
      case "/debts": import("@/pages/Debts"); utils.debts.stats.prefetch(); break;
      case "/returns": import("@/pages/Returns"); utils.returns.list.prefetch(); utils.exchanges.list.prefetch(); break;
    }
  }, [utils]);

  const handleLogout = useCallback(() => {
    const authKeys = ["authToken", "isAuthenticated", "authUser", "authRole", "authDisplayName", "authStoreName", "authOpenId", "authLogoUrl", "authTime", "currentStoreId", "currentStoreName"];
    authKeys.forEach(key => { sessionStorage.removeItem(key); localStorage.removeItem(key); });
    localStorage.removeItem("rememberMe");
    fetch("/api/logout", { method: "POST", credentials: "include" }).catch(() => {});
    toast.success("تم تسجيل الخروج");
    setLocation("/login");
  }, [setLocation]);

  const isActive = useCallback((href: string) => {
    if (href === "/dashboard") return location === "/dashboard";
    return location.startsWith(href);
  }, [location]);

  const displayName = sessionStorage.getItem("authDisplayName") || "المستخدم";
  const storeName = sessionStorage.getItem("authStoreName") || "";
  const logoUrl = sessionStorage.getItem("authLogoUrl") || "";

  const sidebarContent = (
    <div className="flex flex-col h-full bg-gradient-to-b from-[#f8f9fc] to-[#f0f2f7]">
      {/* User Card */}
      <div className={`${collapsed ? "px-2 py-4" : "px-4 py-5"} flex-shrink-0`}>
        <div className={`flex items-center ${collapsed ? "justify-center" : "gap-3"} ${!collapsed ? "bg-white rounded-2xl p-3 shadow-[0_1px_3px_rgba(0,0,0,0.04),0_4px_12px_rgba(0,0,0,0.03)]" : ""}`}>
          <div className="w-10 h-10 rounded-xl overflow-hidden flex-shrink-0 shadow-sm">
            <img src={BRAND_LOGO_URL} alt="Milon" className="w-10 h-10 object-contain" />
          </div>
          {!collapsed && (
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-semibold text-gray-900 truncate">{storeName || "Milon"}</p>
              <p className="text-[11px] text-gray-400 truncate">{displayName}</p>
            </div>
          )}
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 pb-3 space-y-0.5 scrollbar-hide overscroll-contain">
        {navItems.map((item) => {
          const active = isActive(item.href);

          // Section header
          const sectionEl = item.section && !collapsed ? (
            <div key={`s-${item.href}`} className="pt-5 pb-2 px-2 first:pt-1">
              <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-gray-400">{item.section}</p>
            </div>
          ) : item.section && collapsed ? (
            <div key={`s-${item.href}`} className="pt-3 pb-1 flex justify-center">
              <div className="w-6 h-px bg-gray-200 rounded-full" />
            </div>
          ) : null;

          return (
            <div key={item.href}>
              {sectionEl}
              <Tooltip delayDuration={collapsed ? 100 : 1000}>
                <TooltipTrigger asChild>
                  <Link href={item.href}>
                    <button
                      onMouseEnter={() => prefetchData(item.href)}
                      className={`group w-full flex items-center ${collapsed ? "justify-center" : ""} gap-3 ${collapsed ? "px-2 py-2.5" : "px-3 py-2.5"} rounded-xl text-[13.5px] font-medium transition-all duration-200 relative ${
                        active
                          ? "bg-white text-gray-900 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_12px_rgba(0,0,0,0.04)]"
                          : "text-gray-500 hover:text-gray-800 hover:bg-white/60"
                      }`}
                    >
                      {/* Colored icon pill */}
                      <div className={`${collapsed ? "w-10 h-10" : "w-8 h-8"} rounded-xl flex items-center justify-center flex-shrink-0 transition-all duration-200 ${
                        active
                          ? `bg-gradient-to-br ${item.color || "from-blue-500 to-blue-600"} shadow-sm`
                          : "bg-gray-100 group-hover:bg-gray-200/80"
                      }`}>
                        <item.icon className={`${collapsed ? "w-[18px] h-[18px]" : "w-[15px] h-[15px]"} ${
                          active ? "text-white" : "text-gray-500 group-hover:text-gray-700"
                        }`} strokeWidth={1.8} />
                      </div>

                      {!collapsed && (
                        <>
                          <span className="flex-1 text-right">{item.label}</span>

                          {/* Support badge */}
                          {item.href === "/support" && supportUnread && supportUnread.count > 0 && (
                            <span className="min-w-[20px] h-[20px] flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold px-1.5">
                              {supportUnread.count > 9 ? "9+" : supportUnread.count}
                            </span>
                          )}

                          {/* Shortcut */}
                          {item.shortcut && (
                            <span className="text-[10px] font-mono text-gray-300 opacity-0 group-hover:opacity-100 transition-opacity">
                              ⌘{item.shortcut}
                            </span>
                          )}
                        </>
                      )}

                      {/* Collapsed badge */}
                      {collapsed && item.href === "/support" && supportUnread && supportUnread.count > 0 && (
                        <span className="absolute -top-0.5 -left-0.5 min-w-[16px] h-[16px] flex items-center justify-center rounded-full bg-red-500 text-white text-[9px] font-bold px-1">
                          {supportUnread.count > 9 ? "9+" : supportUnread.count}
                        </span>
                      )}
                    </button>
                  </Link>
                </TooltipTrigger>
                {collapsed && (
                  <TooltipContent side="left" className="text-xs font-medium">{item.label}</TooltipContent>
                )}
              </Tooltip>
            </div>
          );
        })}
      </nav>

      {/* Footer Actions */}
      <div className="px-3 pb-4 pt-2 flex-shrink-0 space-y-1 border-t border-gray-200/60">
        {/* Theme toggle */}
        {toggleTheme && (
          <button
            onClick={toggleTheme}
            className={`w-full flex items-center ${collapsed ? "justify-center" : ""} gap-3 px-3 py-2.5 rounded-xl text-[13px] text-gray-400 hover:text-gray-700 hover:bg-white/60 transition-all duration-200`}
          >
            <div className="w-8 h-8 rounded-xl bg-gray-100 flex items-center justify-center">
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </div>
            {!collapsed && <span>{theme === "dark" ? "فاتح" : "داكن"}</span>}
          </button>
        )}

        {/* Collapse */}
        <button
          onClick={() => {
            const newVal = !collapsed;
            setCollapsed(newVal);
            localStorage.setItem("sidebar-collapsed", String(newVal));
            window.dispatchEvent(new Event("sidebar-toggle"));
          }}
          className={`w-full flex items-center ${collapsed ? "justify-center" : ""} gap-3 px-3 py-2.5 rounded-xl text-[13px] text-gray-400 hover:text-gray-700 hover:bg-white/60 transition-all duration-200`}
        >
          <div className="w-8 h-8 rounded-xl bg-gray-100 flex items-center justify-center">
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </div>
          {!collapsed && <span>طي</span>}
        </button>

        {/* Logout */}
        <button
          onClick={handleLogout}
          className={`w-full flex items-center ${collapsed ? "justify-center" : ""} gap-3 px-3 py-2.5 rounded-xl text-[13px] text-gray-400 hover:text-red-600 hover:bg-red-50 transition-all duration-200`}
        >
          <div className="w-8 h-8 rounded-xl bg-gray-100 flex items-center justify-center">
            <LogOut className="w-4 h-4" />
          </div>
          {!collapsed && <span>خروج</span>}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop */}
      <aside
        className="hidden md:flex fixed top-0 right-0 h-screen flex-col z-30 transition-all duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]"
        style={{ width: `${collapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_WIDTH}px` }}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Toggle */}
      <button
        onClick={() => setMobileOpen(true)}
        className="md:hidden fixed top-3 right-3 z-50 w-11 h-11 flex items-center justify-center rounded-2xl bg-white shadow-[0_2px_8px_rgba(0,0,0,0.08)] active:scale-95 transition-transform"
        aria-label="فتح القائمة"
      >
        <Menu className="w-5 h-5 text-gray-700" />
      </button>

      {/* Mobile Overlay */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="md:hidden fixed inset-0 bg-black/20 backdrop-blur-sm z-40"
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 30, stiffness: 350 }}
              className="md:hidden fixed top-0 right-0 h-[100dvh] w-[300px] max-w-[88vw] z-50 flex flex-col shadow-2xl"
            >
              <button
                onClick={() => setMobileOpen(false)}
                className="absolute top-4 left-4 w-9 h-9 flex items-center justify-center rounded-xl bg-gray-100 hover:bg-gray-200 transition-colors z-10"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4 text-gray-600" />
              </button>
              {sidebarContent}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
