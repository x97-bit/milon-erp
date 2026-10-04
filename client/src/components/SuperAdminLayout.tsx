/*
 * Super Admin Layout - Premium Professional Design
 * Elegant sidebar with smooth interactions and premium feel
 */

import { useState } from "react";
import { Link, useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import {
  LayoutDashboard,
  Store,
  Shield,
  BarChart3,
  Activity,
  LogOut,
  Sun,
  Moon,
  ChevronRight,
  Sparkles,
  UserPlus,
  LifeBuoy,
} from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { BRAND_LOGO_URL } from "@shared/brand";

const navItems = [
  { path: "/super-admin", label: "نظرة عامة", icon: LayoutDashboard, description: "لوحة التحكم الرئيسية" },
  { path: "/super-admin/management", label: "إدارة المتاجر", icon: Store, description: "المتاجر والاشتراكات" },
  { path: "/super-admin/audit-log", label: "سجل الأمان", icon: Shield, description: "تتبع العمليات" },
  { path: "/super-admin/usage", label: "إحصائيات الاستخدام", icon: BarChart3, description: "تحليل البيانات" },
  { path: "/super-admin/monitoring", label: "مراقبة النظام", icon: Activity, description: "حالة الخوادم" },
  { path: "/super-admin/agents", label: "إدارة الوكلاء", icon: UserPlus, description: "الوكلاء والعمولات" },
  { path: "/super-admin/support", label: "تذاكر الدعم", icon: LifeBuoy, description: "إدارة طلبات الدعم" },
];

export function SuperAdminLayout({ children }: { children: React.ReactNode }) {
  const [location, setLocation] = useLocation();
  const { theme, toggleTheme } = useTheme();
  const [hoveredItem, setHoveredItem] = useState<string | null>(null);
  const { data: adminUnread } = trpc.support.adminUnreadCount.useQuery(undefined, {
    refetchInterval: 30000,
  });

  const isActive = (href: string) => {
    if (href === "/super-admin") return location === "/super-admin";
    return location.startsWith(href);
  };

  const handleLogout = () => {
    const authKeys = ["authToken", "isAuthenticated", "authUser", "authRole", "authDisplayName", "authStoreName", "authOpenId", "authLogoUrl", "authTime", "currentStoreId", "currentStoreName"];
    authKeys.forEach(key => {
      sessionStorage.removeItem(key);
      localStorage.removeItem(key);
    });
    localStorage.removeItem("rememberMe");
    fetch("/api/logout", { method: "POST", credentials: "include" }).catch(() => {});
    toast.success("تم تسجيل الخروج");
    setLocation("/login");
  };

  return (
    <div className="flex h-screen bg-background" dir="rtl">
      {/* Premium Sidebar */}
      <aside className="w-[260px] bg-sidebar relative flex flex-col flex-shrink-0 border-l border-sidebar-border/50">
        {/* Subtle gradient overlay */}
        <div className="absolute inset-0 bg-gradient-to-b from-primary/[0.02] via-transparent to-primary/[0.01] pointer-events-none" />
        
        {/* Brand Header */}
        <div className="relative flex items-center gap-3 px-5 h-[72px] border-b border-sidebar-border/50">
          <div className="relative">
            <div className="absolute inset-0 bg-primary/20 rounded-xl blur-md opacity-60" />
            <div className="relative w-10 h-10 rounded-xl bg-gradient-to-br from-primary/20 to-primary/5 border border-primary/20 flex items-center justify-center">
              <img src={BRAND_LOGO_URL} alt="Milon" className="w-7 h-7 object-contain" />
            </div>
          </div>
          <div className="min-w-0">
            <h1 className="text-[14px] font-bold text-sidebar-foreground tracking-tight">مدير النظام</h1>
            <p className="text-[11px] text-muted-foreground/70 flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-primary/60" />
              <span>لوحة التحكم المركزية</span>
            </p>
          </div>
        </div>

        {/* Navigation */}
        <nav className="relative flex-1 overflow-y-auto py-4 px-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.path);
            const isHovered = hoveredItem === item.path;

            return (
              <Link key={item.path} href={item.path}>
                <motion.button
                  onMouseEnter={() => setHoveredItem(item.path)}
                  onMouseLeave={() => setHoveredItem(null)}
                  whileTap={{ scale: 0.97 }}
                  className={`relative w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-[13px] font-medium transition-all duration-200 overflow-hidden ${
                    active
                      ? "bg-gradient-to-l from-primary/15 via-primary/8 to-transparent text-primary shadow-[0_0_20px_-6px] shadow-primary/30 border border-primary/15"
                      : "text-sidebar-foreground/70 hover:text-sidebar-foreground"
                  }`}
                >
                  {/* Active indicator bar */}
                  {active && (
                    <motion.div
                      layoutId="superadmin-active-bar"
                      className="absolute right-0 top-1/2 -translate-y-1/2 w-[3px] h-7 rounded-l-full bg-gradient-to-b from-primary to-primary/60 shadow-[0_0_10px_0px] shadow-primary/50"
                      transition={{ type: "spring", stiffness: 350, damping: 30 }}
                    />
                  )}

                  {/* Hover glow */}
                  {!active && (
                    <motion.div
                      className="absolute inset-0 rounded-xl bg-gradient-to-l from-primary/6 to-sidebar-border/30"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: isHovered ? 1 : 0 }}
                      transition={{ duration: 0.2 }}
                    />
                  )}

                  {/* Icon container */}
                  <motion.div
                    className={`relative z-10 w-8 h-8 rounded-lg flex items-center justify-center transition-all duration-200 ${
                      active
                        ? "bg-primary/15 shadow-[0_0_8px_-2px] shadow-primary/25"
                        : isHovered ? "bg-primary/8" : ""
                    }`}
                    animate={isHovered && !active ? { scale: [1, 1.1, 1] } : {}}
                    transition={{ duration: 0.3 }}
                  >
                    <Icon className={`w-[18px] h-[18px] transition-colors duration-200 ${
                      active ? "text-primary" : isHovered ? "text-primary/70" : ""
                    }`} strokeWidth={1.75} />
                  </motion.div>

                  {/* Label & description */}
                  <div className="relative z-10 flex-1 min-w-0 text-right">
                    <span className="block">{item.label}</span>
                    {active && (
                      <motion.span
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="block text-[10px] text-primary/60 font-normal mt-0.5"
                      >
                        {item.description}
                      </motion.span>
                    )}
                  </div>

                  {/* Active chevron */}
                  {active && (
                    <motion.div
                      initial={{ opacity: 0, x: 5 }}
                      animate={{ opacity: 1, x: 0 }}
                      className="relative z-10"
                    >
                      <ChevronRight className="w-3.5 h-3.5 text-primary/50" />
                    </motion.div>
                  )}
                  {/* Support unread badge */}
                  {item.path === "/super-admin/support" && adminUnread && adminUnread.count > 0 && (
                    <motion.span
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      className="relative z-10 min-w-[18px] h-[18px] flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold px-1 shadow-[0_0_8px_rgba(239,68,68,0.5)]"
                    >
                      {adminUnread.count > 9 ? "9+" : adminUnread.count}
                    </motion.span>
                  )}
                </motion.button>
              </Link>
            );
          })}
        </nav>

        {/* Footer Actions */}
        <div className="relative border-t border-sidebar-border/50 p-3 space-y-1">
          {/* Theme toggle */}
          {toggleTheme && (
            <motion.button
              onClick={toggleTheme}
              whileHover={{ x: -2 }}
              whileTap={{ scale: 0.97 }}
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13px] text-sidebar-foreground/70 hover:text-sidebar-foreground transition-all duration-200 hover:bg-sidebar-border/40"
            >
              <motion.div
                className="w-7 h-7 rounded-lg flex items-center justify-center"
                whileHover={{ rotate: 180 }}
                transition={{ duration: 0.4 }}
              >
                {theme === "dark" ? <Sun className="w-[18px] h-[18px] text-amber-400" /> : <Moon className="w-[18px] h-[18px] text-indigo-400" />}
              </motion.div>
              <span>{theme === "dark" ? "الوضع الفاتح" : "الوضع الداكن"}</span>
            </motion.button>
          )}

          {/* Logout */}
          <motion.button
            onClick={handleLogout}
            whileHover={{ x: -2 }}
            whileTap={{ scale: 0.97 }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13px] text-sidebar-foreground/70 hover:text-destructive hover:bg-destructive/8 transition-all duration-200"
          >
            <motion.div
              className="w-7 h-7 rounded-lg flex items-center justify-center"
              whileHover={{ rotate: -10 }}
              transition={{ type: "spring", stiffness: 300, damping: 15 }}
            >
              <LogOut className="w-[18px] h-[18px]" strokeWidth={1.75} />
            </motion.div>
            <span>تسجيل الخروج</span>
          </motion.button>

          {/* Version badge */}
          <div className="flex items-center justify-center pt-2">
            <span className="text-[10px] text-muted-foreground/40 font-mono">Milon ERP v2.0</span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto bg-background">
        <div className="max-w-[1200px] mx-auto px-8 py-8">
          {children}
        </div>
      </main>
    </div>
  );
}
