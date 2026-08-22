/*
 * DESIGN: Forma.co Inspired Clean Layout
 * Apple/Notion — Pure white, minimal, generous spacing
 */

import { useState, useEffect } from "react";
import { Sidebar, SIDEBAR_WIDTH, SIDEBAR_COLLAPSED_WIDTH } from "./Sidebar";
import { MobileBottomNav } from "./MobileBottomNav";
import { NotificationBell } from "./NotificationBell";

interface AppLayoutProps {
  children: React.ReactNode;
}

export function AppLayout({ children }: AppLayoutProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    return localStorage.getItem("sidebar-collapsed") === "true";
  });

  useEffect(() => {
    const handleStorage = () => {
      setSidebarCollapsed(localStorage.getItem("sidebar-collapsed") === "true");
    };
    window.addEventListener("storage", handleStorage);
    
    const handleSidebarToggle = () => {
      setSidebarCollapsed(localStorage.getItem("sidebar-collapsed") === "true");
    };
    window.addEventListener("sidebar-toggle", handleSidebarToggle);
    
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("sidebar-toggle", handleSidebarToggle);
    };
  }, []);

  const marginRight = sidebarCollapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_WIDTH;

  return (
    <div className="min-h-screen bg-background" dir="rtl">
      <Sidebar />
      {/* Desktop: sidebar margin applied */}
      <main
        className="hidden md:block transition-all duration-200 min-h-screen"
        style={{ marginRight: `${marginRight}px` }}
      >
        {/* Top header bar with notification bell */}
        <div className="sticky top-0 z-30 flex items-center justify-end px-8 py-4 bg-background/80 backdrop-blur-xl border-b border-border/30">
          <NotificationBell position="header" />
        </div>
        <div className="px-8 py-8 max-w-[1440px]">
          {children}
        </div>
      </main>
      {/* Mobile: no sidebar margin, top padding for hamburger, bottom padding for nav */}
      <main className="md:hidden min-h-screen pb-20">
        {/* Mobile top header with notification bell */}
        <div className="fixed top-0 left-0 right-0 z-30 flex items-center justify-end px-4 py-3 bg-background/80 backdrop-blur-xl border-b border-border/30">
          <NotificationBell position="header" />
        </div>
        <div className="px-3 py-4 pt-16">
          {children}
        </div>
      </main>
      {/* Mobile Bottom Navigation */}
      <MobileBottomNav />
    </div>
  );
}
