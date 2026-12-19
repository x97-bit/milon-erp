import * as React from "react";
import type { ReactNode } from "react";
import { formatIQDAmount, formatUSDAmount } from "@/utils/dailyMoneyExports";

/** Shared presentation primitives for the daily money report. */

export type MoneySign = "in" | "out" | "net";

export function directionTone(direction: "in" | "out") {
  return direction === "in" ? "text-primary" : "text-red-700 dark:text-red-400";
}

function signPrefix(value: number, sign?: MoneySign) {
  if (sign === "in") return value ? "+" : "";
  if (sign === "out") return value ? "−" : "";
  if (sign === "net") return value > 0 ? "+" : value < 0 ? "−" : "";
  return "";
}

/**
 * An amount in IQD with its USD part underneath (only when the day has USD).
 * Signed amounts show their absolute value after an explicit + / − prefix.
 */
export function Money({
  iqd,
  usd,
  showUsd,
  sign,
  inline = false,
  className = "",
}: {
  iqd: number;
  usd?: number | null;
  showUsd: boolean;
  sign?: MoneySign;
  inline?: boolean;
  className?: string;
}) {
  const value = (amount: number) => (sign ? Math.abs(amount) : amount);
  const usdValue = usd ?? 0;
  return (
    <span className={`${inline ? "inline-flex flex-row flex-wrap items-baseline gap-x-2" : "inline-flex flex-col items-end gap-0.5"} tabular-nums ${className}`}>
      <bdi dir="ltr" className="whitespace-nowrap">{signPrefix(iqd, sign)}{formatIQDAmount(value(iqd))}</bdi>
      {showUsd && usdValue !== 0 ? (
        <bdi dir="ltr" className="whitespace-nowrap text-xs opacity-80">{signPrefix(usdValue, sign)}{formatUSDAmount(value(usdValue))}</bdi>
      ) : null}
    </span>
  );
}

export function Section({
  id,
  title,
  description,
  actions,
  children,
  flush = false,
}: {
  id: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  /** Let tables run edge to edge inside the card. */
  flush?: boolean;
}) {
  return (
    <section id={id} className="min-w-0 scroll-mt-24 rounded-2xl border border-border bg-card text-card-foreground" aria-labelledby={`${id}-title`}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h3 id={`${id}-title`} className="text-base font-bold leading-6 text-foreground">{title}</h3>
          {description ? <p className="mt-0.5 max-w-3xl text-sm leading-6 text-muted-foreground [text-wrap:pretty]">{description}</p> : null}
        </div>
        {actions}
      </header>
      <div className={flush ? "py-2" : "px-4 py-4 sm:px-5"}>{children}</div>
    </section>
  );
}

export type PillTone = "neutral" | "primary" | "warning" | "danger" | "success";

const pillTones: Record<PillTone, string> = {
  neutral: "border-border bg-muted/50 text-foreground",
  primary: "border-primary/25 bg-primary/10 text-primary",
  warning: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-100",
  danger: "border-red-200 bg-red-50 text-red-800 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200",
  success: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200",
};

export function Pill({ tone = "neutral", children, className = "" }: { tone?: PillTone; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex min-h-7 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-semibold ${pillTones[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}
