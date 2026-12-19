import { useDisplayCopy } from "@/lib/displayCopy";
import * as React from "react";
import { useMemo } from "react";
import type { DailyMoneyAdjustment, DailyMoneyDeferred, DailyMoneyReport, DeferredKind } from "@shared/dailyMoney";
import { formatBaghdadClock } from "@/utils/dailyMoneyExports";
import { EmptyNote, Money, Pill } from "./format";

/**
 * Obligations created on the day that are not money yet (credit, installments,
 * delivery, supplier purchases on account…) and accounting adjustments that
 * moved no cash. Amounts are shown as recorded; nothing is recomputed.
 */

interface DeferredGroup {
  kind: DeferredKind;
  label: string;
  rows: DailyMoneyDeferred[];
  iqd: number;
  usd: number;
  /** Employee advances are listed for review but are not part of the deferred total. */
  excluded: boolean;
}

function groupDeferred(rows: DailyMoneyDeferred[]): DeferredGroup[] {
  const map = new Map<DeferredKind, DeferredGroup>();
  for (const row of rows) {
    const group = map.get(row.kind) || { kind: row.kind, label: row.kindLabel, rows: [], iqd: 0, usd: 0, excluded: row.kind === "employee_advance" };
    group.rows.push(row);
    group.iqd += row.amountIQD;
    group.usd = Math.round((group.usd + row.amountUSD) * 100) / 100;
    map.set(row.kind, group);
  }
  return Array.from(map.values()).sort((a, b) => Number(a.excluded) - Number(b.excluded) || b.iqd - a.iqd);
}

function DeferredRow({ row, showUsd }: { row: DailyMoneyDeferred; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  const details = [row.description, row.reference ? `مرجع ${row.reference}` : null, row.note].filter(Boolean).join(" · ");
  return (
    <li className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="font-medium text-foreground [overflow-wrap:anywhere]">{row.party || uiCopy("بدون اسم")}</p>
        <p className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
          {row.at ? <><bdi dir="ltr" className="tabular-nums">{formatBaghdadClock(row.at)}</bdi>{" · "}</> : null}
          {details || "—"}
        </p>
      </div>
      <Money iqd={row.amountIQD} usd={row.amountUSD} showUsd={showUsd} className="shrink-0 font-semibold text-foreground" />
    </li>
  );
}

export function DeferredList({ report, showUsd }: { report: DailyMoneyReport; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  const groups = useMemo(() => groupDeferred(report.deferred), [report.deferred]);
  if (!report.deferred.length) {
    return <EmptyNote>{uiCopy("لا توجد عمليات آجلة أو التزامات جديدة في هذا اليوم.")}</EmptyNote>;
  }
  return (
    <div className="space-y-4" data-daily-money-deferred>
      {groups.map((group) => (
        <div key={group.kind} className="rounded-xl border border-border" data-deferred-kind={group.kind}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-3.5 py-2.5">
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
              {group.label}
              <Pill>{group.rows.length}</Pill>
              {group.excluded ? <Pill tone="warning">{uiCopy("لا يدخل في إجمالي الآجل")}</Pill> : null}
            </p>
            <Money iqd={group.iqd} usd={group.usd} showUsd={showUsd} inline className="text-sm font-bold text-foreground" />
          </div>
          <ul className="divide-y divide-border/70 px-3.5">
            {group.rows.map((row) => <DeferredRow key={`${row.kind}-${row.id}`} row={row} showUsd={showUsd} />)}
          </ul>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/40 px-3.5 py-3 text-sm font-bold text-foreground">
        <span>{uiCopy("إجمالي الآجل (")}{report.deferredTotals.count}{uiCopy(") — لا يُحسب ضمن الأموال الداخلة")}</span>
        <Money iqd={report.deferredTotals.IQD} usd={report.deferredTotals.USD} showUsd={showUsd} inline />
      </div>
    </div>
  );
}

function AdjustmentRow({ row, showUsd }: { row: DailyMoneyAdjustment; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  return (
    <li className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="font-medium text-foreground">
          {row.typeLabel}
          {row.party ? <span className="font-normal text-muted-foreground"> · {row.party}</span> : null}
        </p>
        <p className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
          {row.at ? <><bdi dir="ltr" className="tabular-nums">{formatBaghdadClock(row.at)}</bdi>{" · "}</> : null}
          {row.description}{uiCopy(" · قيد ")}<bdi dir="ltr">#{row.journalNumber}</bdi>
          {row.actor ? ` · ${row.actor}` : ""}
        </p>
      </div>
      <Money iqd={row.amountIQD} usd={row.amountUSD} showUsd={showUsd} className="shrink-0 text-muted-foreground" />
    </li>
  );
}

export function AdjustmentsList({ report, showUsd }: { report: DailyMoneyReport; showUsd: boolean }) {
  return (
    <ul className="divide-y divide-border/70" data-daily-money-adjustments>
      {report.adjustments.map((row) => <AdjustmentRow key={row.id} row={row} showUsd={showUsd} />)}
    </ul>
  );
}
