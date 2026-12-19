import { useDisplayCopy } from "@/lib/displayCopy";
import * as React from "react";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import type { DailyMoneyCheck } from "@shared/dailyMoney";
import { Money } from "./format";

/**
 * Review checks for the day. Warnings (things that need action) come first in
 * an amber card; informational notes follow in a quiet list. A clean day is
 * one calm confirmation line.
 */
export function ChecksPanel({ checks, showUsd }: { checks: DailyMoneyCheck[]; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  if (!checks.length) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-950 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-100" data-daily-money-checks="clean">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
        <span>{uiCopy("كل حركة نقدية لهذا اليوم مسجلة في القاصة ودفتر اليومية معاً، ولا يوجد فرق عدّ.")}</span>
      </div>
    );
  }
  const warnings = checks.filter((check) => check.severity === "warning");
  const notes = checks.filter((check) => check.severity !== "warning");
  return (
    <section
      id="dm-checks"
      aria-labelledby="dm-checks-title"
      className={`min-w-0 scroll-mt-24 overflow-hidden rounded-2xl border ${warnings.length ? "border-amber-300 dark:border-amber-700/60" : "border-border"} bg-card`}
      data-daily-money-checks="issues"
    >
      <header className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5 ${warnings.length ? "bg-amber-50 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100" : "bg-muted/40 text-foreground"}`}>
        <h3 id="dm-checks-title" className="flex items-center gap-2 text-base font-bold">
          {warnings.length ? <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-300" aria-hidden="true" /> : <Info className="h-5 w-5 text-muted-foreground" aria-hidden="true" />}
          {warnings.length ? uiCopy("يحتاج مراجعة قبل اعتماد اليوم") : uiCopy("ملاحظات على اليوم")}
        </h3>
        <p className="text-sm opacity-85">
          {warnings.length ? uiCopy`${warnings.length} تنبيه` : null}
          {warnings.length && notes.length ? " · " : null}
          {notes.length ? uiCopy`${notes.length} ملاحظة` : null}
        </p>
      </header>
      <ul className="divide-y divide-border">
        {[...warnings, ...notes].map((check) => {
          const warning = check.severity === "warning";
          const Icon = warning ? AlertTriangle : Info;
          const hasAmount = check.amountIQD !== 0 || check.amountUSD !== 0;
          return (
            <li
              key={`${check.code}-${check.title}-${check.detail}`}
              className="flex gap-3 px-4 py-3 sm:px-5"
              role={warning ? "alert" : undefined}
              data-check-code={check.code}
              data-check-severity={check.severity}
            >
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${warning ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                  <p className="font-semibold leading-6 text-foreground">
                    {check.title}
                    {check.count > 1 ? <span className="ms-1.5 text-sm font-medium text-muted-foreground">({check.count})</span> : null}
                  </p>
                  {hasAmount ? (
                    <Money
                      iqd={check.amountIQD}
                      usd={check.amountUSD}
                      showUsd={showUsd}
                      sign={check.code === "session_difference" || check.code === "opening_gap" ? "net" : undefined}
                      className={`text-sm font-bold ${warning ? "text-amber-900 dark:text-amber-200" : "text-foreground"}`}
                    />
                  ) : null}
                </div>
                <p className="mt-0.5 text-sm leading-6 text-muted-foreground [text-wrap:pretty]">{check.detail}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
