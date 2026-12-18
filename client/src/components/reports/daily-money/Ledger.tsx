import { useDisplayCopy } from "@/lib/displayCopy";
import * as React from "react";
import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { DailyMoneyMovement, DailyMoneyReport, MoneyCategory } from "@shared/dailyMoney";
import { MONEY_CATEGORY_LABELS } from "@shared/dailyMoney";
import { formatBaghdadClock, formatBusinessDay, movementChannelLabel } from "@/utils/dailyMoneyExports";
import { Money, directionTone } from "./format";
import {
  LEDGER_FILTERS,
  filterDailyMovements,
  ledgerFilterCounts,
  sumMovements,
  type LedgerFilter,
} from "./selectors";

/** Every money movement of the day, once, in time order. */

const LEDGER_PAGE = 60;

function channelBadgeClass(channel: DailyMoneyMovement["channel"]) {
  if (channel === "cash") return "bg-primary/10 text-primary";
  if (channel === "non_cash") return "bg-muted text-foreground";
  return "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100";
}

function MovementMeta({ m }: { m: DailyMoneyMovement }) {
  const uiCopy = useDisplayCopy();
  return (
    <>
      {m.party ? <span>{m.party}</span> : null}
      {m.reference ? <span>{uiCopy("مرجع: ")}<bdi dir="ltr">{m.reference}</bdi></span> : null}
      {m.actor ? <span>{uiCopy("بواسطة ")}{m.actor}</span> : null}
      {m.journalNumber ? <span>{uiCopy("قيد ")}<bdi dir="ltr">#{m.journalNumber}</bdi></span> : <span className="text-amber-800 dark:text-amber-300">{uiCopy("بلا قيد يومية")}</span>}
      {m.dateMismatch && m.journalDate ? <span className="text-amber-800 dark:text-amber-300">{uiCopy("تاريخ القيد ")}{formatBusinessDay(m.journalDate)}</span> : null}
    </>
  );
}

function FilterChips({ value, counts, onChange }: { value: LedgerFilter; counts: Record<LedgerFilter, number>; onChange: (next: LedgerFilter) => void }) {
  const uiCopy = useDisplayCopy();
  return (
    <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]" role="group" aria-label={uiCopy("تصفية الحركات")}>
      {LEDGER_FILTERS.map((option) => {
        const pressed = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={pressed}
            className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${pressed ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted/60"}`}
          >
            {option.label}
            <span className={`rounded-full px-1.5 text-xs tabular-nums leading-5 ${pressed ? "bg-primary-foreground/20" : "bg-muted text-muted-foreground"}`}>{counts[option.value]}</span>
          </button>
        );
      })}
    </div>
  );
}

function LedgerTable({ rows, showUsd }: { rows: DailyMoneyMovement[]; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  const th = "px-3 py-2.5 font-semibold first:ps-4 last:pe-4 sm:first:ps-5 sm:last:pe-5";
  const td = "px-3 py-3 first:ps-4 last:pe-4 sm:first:ps-5 sm:last:pe-5";
  return (
    <div className="hidden overflow-x-auto md:block">
      <table className="w-full min-w-[56rem] border-collapse text-sm" data-daily-money-ledger>
        <thead>
          <tr className="border-y border-border bg-muted/30 text-xs text-muted-foreground">
            <th scope="col" className={`${th} w-20 text-start`}>{uiCopy("الوقت")}</th>
            <th scope="col" className={`${th} w-48 text-start`}>{uiCopy("الحركة")}</th>
            <th scope="col" className={`${th} text-start`}>{uiCopy("البيان والطرف")}</th>
            <th scope="col" className={`${th} w-36 text-start`}>{uiCopy("الطريقة")}</th>
            <th scope="col" className={`${th} w-36 text-end`}>{uiCopy("داخل")}</th>
            <th scope="col" className={`${th} w-36 text-end`}>{uiCopy("خارج")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id} className="border-b border-border/70 align-top transition-colors hover:bg-muted/25" data-movement-direction={m.direction} data-movement-channel={m.channel}>
              <td className={`${td} tabular-nums text-muted-foreground`}><bdi dir="ltr">{formatBaghdadClock(m.at)}</bdi></td>
              <td className={td}>
                <span className="block font-semibold text-foreground">{m.typeLabel}</span>
                <span className="block text-xs text-muted-foreground">{m.categoryLabel}</span>
              </td>
              <td className={td}>
                <span className="block text-foreground [overflow-wrap:anywhere]">{m.description || "—"}</span>
                <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground"><MovementMeta m={m} /></span>
              </td>
              <td className={td}>
                <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${channelBadgeClass(m.channel)}`}>{movementChannelLabel(m)}</span>
              </td>
              <td className={`${td} text-end`}>{m.direction === "in" ? <Money iqd={m.amountIQD} usd={m.amountUSD} showUsd={showUsd} className={`font-semibold ${directionTone("in")}`} /> : null}</td>
              <td className={`${td} text-end`}>{m.direction === "out" ? <Money iqd={m.amountIQD} usd={m.amountUSD} showUsd={showUsd} className={`font-semibold ${directionTone("out")}`} /> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LedgerCards({ rows, showUsd }: { rows: DailyMoneyMovement[]; showUsd: boolean }) {
  return (
    <ul className="space-y-2 px-4 md:hidden" data-daily-money-ledger-cards>
      {rows.map((m) => (
        <li key={m.id} className="rounded-xl border border-border px-3.5 py-3" data-movement-direction={m.direction}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-foreground">{m.typeLabel}</p>
              <p className="text-xs text-muted-foreground"><bdi dir="ltr">{formatBaghdadClock(m.at)}</bdi> · {movementChannelLabel(m)}</p>
            </div>
            <Money iqd={m.amountIQD} usd={m.amountUSD} showUsd={showUsd} sign={m.direction} className={`shrink-0 font-bold ${directionTone(m.direction)}`} />
          </div>
          {m.description ? <p className="mt-1.5 text-sm text-foreground [overflow-wrap:anywhere]">{m.description}</p> : null}
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground"><MovementMeta m={m} /></p>
        </li>
      ))}
    </ul>
  );
}

export function Ledger({
  report,
  showUsd,
  category,
  onClearCategory,
}: {
  report: DailyMoneyReport;
  showUsd: boolean;
  category: MoneyCategory | null;
  onClearCategory: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const [filter, setFilter] = useState<LedgerFilter>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(LEDGER_PAGE);
  const counts = useMemo(() => ledgerFilterCounts(report.movements), [report.movements]);
  const rows = useMemo(() => filterDailyMovements(report.movements, filter, query, category), [report.movements, filter, query, category]);
  const sums = useMemo(() => sumMovements(rows), [rows]);
  const visible = rows.slice(0, limit);
  const narrowed = filter !== "all" || Boolean(query.trim()) || Boolean(category);

  const resetPaging = () => setLimit(LEDGER_PAGE);
  const clearAll = () => {
    setFilter("all");
    setQuery("");
    onClearCategory();
    resetPaging();
  };

  return (
    <div className="space-y-3.5">
      <div className="flex flex-col gap-3 px-4 sm:px-5 xl:flex-row xl:items-center xl:justify-between">
        <FilterChips value={filter} counts={counts} onChange={(next) => { setFilter(next); resetPaging(); }} />
        <div className="relative w-full xl:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={query}
            onChange={(event) => { setQuery(event.target.value); resetPaging(); }}
            placeholder={uiCopy("ابحث بالبيان أو الزبون أو المرجع أو الموظف")}
            aria-label={uiCopy("بحث في الحركات")}
            className="ps-9"
          />
        </div>
      </div>

      <div className="mx-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-xl bg-muted/40 px-3.5 py-2.5 text-sm sm:mx-5" data-ledger-summary aria-live="polite">
        <span className="font-semibold text-foreground">{rows.length}{uiCopy(" حركة")}</span>
        <span className="inline-flex items-baseline gap-1.5 text-muted-foreground">{uiCopy("داخل ")}<Money iqd={sums.inIQD} usd={sums.inUSD} showUsd={showUsd} inline className={`font-semibold ${directionTone("in")}`} /></span>
        <span className="inline-flex items-baseline gap-1.5 text-muted-foreground">{uiCopy("خارج ")}<Money iqd={sums.outIQD} usd={sums.outUSD} showUsd={showUsd} inline className={`font-semibold ${directionTone("out")}`} /></span>
        {category ? (
          <button
            type="button"
            onClick={onClearCategory}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-primary/40 bg-primary/5 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={uiCopy`إزالة تصفية ${MONEY_CATEGORY_LABELS[category]}`}
          >
            {MONEY_CATEGORY_LABELS[category]} <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
        {narrowed ? (
          <button type="button" onClick={clearAll} className="ms-auto min-h-8 rounded-md px-2 text-xs font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{uiCopy("مسح كل التصفيات")}</button>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <p className="mx-4 rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground sm:mx-5" data-ledger-empty>
          {report.movements.length === 0 ? uiCopy("لا توجد أي حركة أموال في هذا اليوم.") : uiCopy("لا توجد حركات تطابق التصفية الحالية.")}
        </p>
      ) : (
        <>
          <LedgerTable rows={visible} showUsd={showUsd} />
          <LedgerCards rows={visible} showUsd={showUsd} />
          {rows.length > visible.length ? (
            <div className="flex justify-center px-4 pb-2">
              <Button type="button" variant="outline" className="bg-card" onClick={() => setLimit((value) => value + LEDGER_PAGE)}>{uiCopy("عرض المزيد (")}{rows.length - visible.length}{uiCopy(" متبقية)")}</Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
