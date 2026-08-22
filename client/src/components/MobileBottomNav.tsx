/*
 * Mobile Bottom Navigation Bar
 * Shows on mobile only - provides quick access to main sections
 */

import { useLocation, Link } from "wouter";
import { motion } from "framer-motion";
import {
  LayoutDashboard,
  ShoppingBag,
  Package,
  Wrench,
  TrendingUp,
  BookOpen,
  Gift,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import { usePermissions } from "@/hooks/usePermissions";
import { trpc } from "@/lib/trpc";
import { useCallback } from "react";

const navItems = [
  { label: "المبيعات", href: "/dashboard", icon: LayoutDashboard, permission: "sales" },
  { label: "المشتريات", href: "/purchases", icon: ShoppingBag, permission: "purchases" },
  { label: "المخزون", href: "/inventory", icon: Package, permission: "inventory" },
  { label: "الصيانة", href: "/maintenance", icon: Wrench, permission: "maintenance" },
  { label: "الديون", href: "/debts", icon: BookOpen, permission: "debts" },
  { label: "التقارير", href: "/stats", icon: TrendingUp, permission: "reports" },
  { label: "الضمان", href: "/warranties", icon: ShieldCheck, permission: "maintenance" },
  { label: "الموظفين", href: "/hr", icon: UsersRound, permission: "hr" },
  { label: "الولاء", href: "/loyalty", icon: Gift, permission: "sales" },
];

export function MobileBottomNav() {
  const [location] = useLocation();
  const { canView } = usePermissions();
  const utils = trpc.useUtils();

  const filteredItems = navItems.filter(item => canView(item.permission));

  const isActive = (href: string) => {
    if (href === "/dashboard") return location === "/dashboard";
    return location.startsWith(href);
  };

  const prefetchData = useCallback((href: string) => {
    switch (href) {
      case "/dashboard": utils.sales.list.prefetch(); break;
      case "/inventory": utils.inventory.list.prefetch(); break;
      case "/purchases": utils.supplierPurchases.list.prefetch(); break;
      case "/maintenance": utils.maintenance.list.prefetch(); break;
      case "/stats": utils.sales.list.prefetch(); break;
    }
  }, [utils]);

  return (
    <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-card/95 backdrop-blur-xl border-t border-border safe-area-bottom">
      <div className="flex items-center justify-around px-2 py-2">
        {filteredItems.map((item) => {
          const active = isActive(item.href);
          return (
            <Link key={item.href} href={item.href}>
              <motion.button
                whileTap={{ scale: 0.85 }}
                onTouchStart={() => prefetchData(item.href)}
                className={`flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl transition-all duration-100 min-w-[56px] ${
                  active
                    ? "text-primary"
                    : "text-muted-foreground"
                }`}
              >
                <motion.div
                  animate={{
                    scale: active ? 1.1 : 1,
                    y: active ? -2 : 0,
                  }}
                  transition={{ type: "spring", stiffness: 400, damping: 20 }}
                  className={`relative p-1.5 rounded-xl transition-all duration-100 ${
                    active ? "bg-primary/10" : ""
                  }`}
                >
                  <item.icon className="w-5 h-5" strokeWidth={active ? 2 : 1.5} />
                  {active && (
                    <motion.div
                      layoutId="mobile-nav-indicator"
                      className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-primary"
                      transition={{ type: "spring", stiffness: 300, damping: 25 }}
                    />
                  )}
                </motion.div>
                <span className={`text-[10px] font-medium leading-tight ${
                  active ? "text-primary" : "text-muted-foreground"
                }`}>
                  {item.label}
                </span>
              </motion.button>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
