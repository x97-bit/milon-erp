/**
 * Unified Card Component - Professional dark theme
 * Consistent card wrapper across all pages
 */

import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

interface GlassCardProps {
  children: ReactNode;
  className?: string;
  hover?: boolean;
  glow?: string;
  delay?: number;
}

export function GlassCard({
  children,
  className,
  hover = false,
  delay = 0,
}: GlassCardProps) {
  return (
    <div
      className={cn(
        "unified-card animate-fade-in-up",
        hover && "hover:-translate-y-0.5 cursor-pointer",
        className
      )}
      style={{ animationDelay: `${delay * 1000}ms` }}
    >
      {children}
    </div>
  );
}
