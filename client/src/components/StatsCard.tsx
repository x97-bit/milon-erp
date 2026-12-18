/*
 * DESIGN: Apple/Stripe-Inspired Stats Card
 * Clean white cards with subtle colored icon accents
 * Professional, readable, with clear data hierarchy
 */

import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

interface StatsCardProps {
  title: string;
  value: string | number;
  icon: LucideIcon;
  glow?: "emerald" | "gold" | "dark" | "teal" | "emerald-light" | "gold-dark" | "none" | "blue" | "purple" | "red";
  isText?: boolean;
  delay?: number;
  trend?: { value: number; label?: string };
}

const iconColorMap: Record<string, string> = {
  emerald: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400",
  "emerald-light": "bg-emerald-50 text-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-400",
  gold: "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400",
  "gold-dark": "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400",
  dark: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  teal: "bg-teal-50 text-teal-600 dark:bg-teal-950/50 dark:text-teal-400",
  blue: "bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400",
  purple: "bg-purple-50 text-purple-600 dark:bg-purple-950/50 dark:text-purple-400",
  red: "bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-400",
  none: "bg-secondary text-muted-foreground",
};

export function StatsCard({
  title,
  value,
  icon: Icon,
  glow = "blue",
  isText = false,
  delay = 0,
  trend,
}: StatsCardProps) {
  const iconColor = iconColorMap[glow] || iconColorMap.blue;

  return (
    <div
      className="rounded-xl p-5 bg-card border border-border/60 hover:border-border hover:shadow-md transition-all duration-200 cursor-default"
      style={{ animationDelay: `${delay * 1000}ms` }}
    >
      <div className="flex items-center justify-between mb-3">
        <p className="text-[0.8125rem] font-medium text-muted-foreground">{title}</p>
        <div className={cn("w-9 h-9 rounded-lg flex items-center justify-center", iconColor)}>
          <Icon className="w-[1.125rem] h-[1.125rem]" strokeWidth={1.75} />
        </div>
      </div>
      <p className={cn(
        "font-bold text-foreground tracking-tight leading-none",
        isText ? "text-lg" : "text-2xl"
      )}>
        {value}
      </p>
      {trend && (
        <div className="mt-2 flex items-center gap-1.5">
          <span className={cn(
            "text-xs font-medium px-1.5 py-0.5 rounded",
            trend.value >= 0 ? "text-emerald-700 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-950/50" : "text-red-700 bg-red-50 dark:text-red-400 dark:bg-red-950/50"
          )}>
            {trend.value >= 0 ? "+" : ""}{trend.value}%
          </span>
          {trend.label && <span className="text-xs text-muted-foreground">{trend.label}</span>}
        </div>
      )}
    </div>
  );
}
