import { useDisplayCopy } from "@/lib/displayCopy";
import * as React from "react";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Landmark, Wallet, type LucideIcon } from "lucide-react";
import type { DailyMoneyReport, MoneyCategory, MoneyTotals } from "@shared/dailyMoney";
import { EmptyNote, Money, directionTone } from "./format";
import { nonCashMethodRows, type MethodSummaryRow } from "./selectors";

/**
 * Where the day's money moved: by channel (till cash, non-cash methods, cash
 * recorded outside the till) and by kind (sales, collections, expenses...).
 * Figures are the server totals; nothing is recalculated here.
 */

interface ChannelRow {
  key: "cash" | "non_cash" | "outside";
  label: string;
  hint: string;
  totals: MoneyTotals;
  icon: LucideIcon;
  methods?: MethodSummaryRow[];
}

function channelRows(report: DailyMoneyReport): ChannelRow[] {
  const rows: ChannelRow[] = [
    { key: "cash", label: "القاصة (نقد)", hint: "ما دخل وخرج فعلياً من القاصة", totals: report.totals.cash, icon: Wallet },
    { key: "non_cash", label: "غير نقدي", hint: "بطاقة، تحويل، دفع إلكتروني، تحويل بنكي", totals: report.totals.nonCash, icon: Landmark, methods: nonCashMethodRows(report) },
  ];
  if (report.totals.outsideTill.count > 0) {
    rows.push({ key: "outside", label: "نقد خارج القاصة", hint: "قيود نقدية بلا حركة قاصة — راجعها", totals: report.totals.outsideTill, icon: AlertTriangle });
  }
  return rows;
}

const cell = "px-3 py-3 first:ps-4 last:pe-4 sm:first:ps-5 sm:last:pe-5";

function ChannelAmounts({ totals, showUsd, strong = false }: { totals: Pick<MoneyTotals, "inIQD" | "outIQD" | "inUSD" | "outUSD"> & { netIQD?: number; netUSD?: number }; showUsd: boolean; strong?: boolean }) {
  const netIQD = totals.netIQD ?? totals.inIQD - totals.outIQD;
  const netUSD = totals.netUSD ?? Math.round((totals.inUSD - totals.outUSD) * 100) / 100;
  return (
    <>
      <td className={`${cell} text-end`}><Money iqd={totals.inIQD} usd={totals.inUSD} showUsd={showUsd} className={`${strong ? "font-bold" : "font-semibold"} ${directionTone("in")}`} /></td>
      <td className={`${cell} text-end`}><Money iqd={totals.outIQD} usd={totals.outUSD} showUsd={showUsd} className={`${strong ? "font-bold" : "font-semibold"} ${directionTone("out")}`} /></td>
      <td className={`${cell} text-end ${strong ? "font-bold" : "font-semibold"} text-foreground`}><Money iqd={netIQD} usd={netUSD} showUsd={showUsd} sign="net" /></td>
    </>
  );
}

/** Channel table (tablet/desktop) with non-cash methods as indented sub-rows. */
function ChannelsTable({ rows, all, showUsd }: { rows: ChannelRow[]; all: MoneyTotals; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  return (
    <div className="hidden overflow-x-auto sm:block">
      <table className="w-full min-w-[36rem] border-collapse text-sm" data-daily-money-channels>
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            <th scope="col" className={`${cell} py-2.5 text-start font-semibold`}>{uiCopy("القناة")}</th>
            <th scope="col" className={`${cell} py-2.5 text-end font-semibold`}>{uiCopy("داخل")}</th>
            <th scope="col" className={`${cell} py-2.5 text-end font-semibold`}>{uiCopy("خارج")}</th>
            <th scope="col" className={`${cell} py-2.5 text-end font-semibold`}>{uiCopy("الصافي")}</th>
            <th scope="col" className={`${cell} w-20 py-2.5 text-end font-semibold`}>{uiCopy("الحركات")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <React.Fragment key={row.key}>
              <tr className={`align-top ${row.methods?.length ? "" : "border-b border-border/70"}`} data-channel={row.key}>
                <th scope="row" className={`${cell} text-start font-normal`}>
                  <span className="flex items-start gap-2.5">
                    <row.icon className={`mt-0.5 h-4 w-4 shrink-0 ${row.key === "outside" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`} aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block font-semibold text-foreground">{row.label}</span>
                      <span className="block text-xs leading-5 text-muted-foreground">{row.hint}</span>
                    </span>
                  </span>
                </th>
                <ChannelAmounts totals={row.totals} showUsd={showUsd} />
                <td className={`${cell} text-end tabular-nums text-muted-foreground`}>{row.totals.count}</td>
              </tr>
              {row.methods?.map((method, index) => (
                <tr
                  key={`${row.key}-${method.method}`}
                  className={`align-top text-[0.8125rem] text-muted-foreground ${index === (row.methods?.length ?? 0) - 1 ? "border-b border-border/70" : ""}`}
                  data-channel-method={method.method}
                >
                  <th scope="row" className={`${cell} pt-0 text-start font-normal`}>
                    <span className="flex items-center gap-2 ps-[1.625rem]">
                      <span className="h-px w-3 shrink-0 bg-border" aria-hidden="true" />
                      <span className="font-medium text-foreground">{method.label}</span>
                    </span>
                  </th>
                  <td className={`${cell} pt-0 text-end`}><Money iqd={method.inIQD} usd={method.inUSD} showUsd={showUsd} /></td>
                  <td className={`${cell} pt-0 text-end`}><Money iqd={method.outIQD} usd={method.outUSD} showUsd={showUsd} /></td>
                  <td className={`${cell} pt-0 text-end`}><Money iqd={method.inIQD - method.outIQD} usd={Math.round((method.inUSD - method.outUSD) * 100) / 100} showUsd={showUsd} sign="net" /></td>
                  <td className={`${cell} pt-0 text-end tabular-nums`}>{method.count}</td>
                </tr>
              ))}
            </React.Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr className="bg-muted/40 align-top text-foreground">
            <th scope="row" className={`${cell} text-start font-bold`}>{uiCopy("إجمالي حركة الأموال")}</th>
            <ChannelAmounts totals={all} showUsd={showUsd} strong />
            <td className={`${cell} text-end font-bold tabular-nums`}>{all.count}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function AmountLine({ label, children, strong = false }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-3 ${strong ? "font-semibold" : ""}`}>
      <dt className={strong ? "text-foreground" : "text-muted-foreground"}>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Phone layout: one card per channel, label/value lines that never collide. */
function ChannelCards({ rows, all, showUsd }: { rows: ChannelRow[]; all: MoneyTotals; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  const cards = [...rows, { key: "all" as const, label: uiCopy("إجمالي حركة الأموال"), hint: "", totals: all, icon: Wallet, methods: undefined }];
  return (
    <ul className="space-y-2.5 px-4 sm:hidden" data-daily-money-channels-cards aria-label={uiCopy("حركة الأموال حسب القناة")}>
      {cards.map((row) => (
        <li key={row.key} className={`rounded-xl border px-3.5 py-3 ${row.key === "all" ? "border-foreground/15 bg-muted/40" : "border-border"}`}>
          <div className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className="block font-semibold text-foreground">{row.label}</span>
              {row.hint ? <span className="block text-xs leading-5 text-muted-foreground">{row.hint}</span> : null}
            </span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{row.totals.count}{uiCopy(" حركة")}</span>
          </div>
          <dl className="mt-2.5 space-y-1.5 border-t border-border/70 pt-2.5 text-sm">
            <AmountLine label={uiCopy("داخل")}><Money iqd={row.totals.inIQD} usd={row.totals.inUSD} showUsd={showUsd} className={directionTone("in")} /></AmountLine>
            <AmountLine label={uiCopy("خارج")}><Money iqd={row.totals.outIQD} usd={row.totals.outUSD} showUsd={showUsd} className={directionTone("out")} /></AmountLine>
            <AmountLine label={uiCopy("الصافي")} strong><Money iqd={row.totals.netIQD} usd={row.totals.netUSD} showUsd={showUsd} sign="net" /></AmountLine>
          </dl>
          {row.methods?.length ? (
            <ul className="mt-2.5 space-y-1 border-t border-border/70 pt-2.5 text-xs" aria-label={uiCopy("تفصيل غير النقدي حسب الطريقة")}>
              {row.methods.map((method) => (
                <li key={method.method} className="flex items-start justify-between gap-3">
                  <span className="font-medium text-foreground">{method.label} <span className="font-normal text-muted-foreground">· {method.count}</span></span>
                  <Money iqd={method.inIQD - method.outIQD} usd={Math.round((method.inUSD - method.outUSD) * 100) / 100} showUsd={showUsd} sign="net" className="text-muted-foreground" />
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function ChannelBreakdown({ report, showUsd }: { report: DailyMoneyReport; showUsd: boolean }) {
  const rows = channelRows(report);
  return (
    <>
      <ChannelsTable rows={rows} all={report.totals.all} showUsd={showUsd} />
      <ChannelCards rows={rows} all={report.totals.all} showUsd={showUsd} />
    </>
  );
}

const CATEGORY_GROUPS: ReadonlyArray<{ direction: "in" | "out"; title: string; icon: LucideIcon }> = [
  { direction: "in", title: "من أين دخلت الأموال", icon: ArrowDownLeft },
  { direction: "out", title: "أين خرجت الأموال", icon: ArrowUpRight },
];

/**
 * Totals per kind, incoming first. Each row filters the ledger below; the
 * hint is said once in the section description, not on every row.
 */
export function CategoryBreakdown({
  report,
  showUsd,
  active,
  onPick,
}: {
  report: DailyMoneyReport;
  showUsd: boolean;
  active: MoneyCategory | null;
  onPick: (category: MoneyCategory) => void;
}) {
  const uiCopy = useDisplayCopy();
  return (
    <div className="space-y-5">
      {CATEGORY_GROUPS.map((group) => {
        const rows = report.byCategory.filter((row) => row.direction === group.direction);
        return (
          <div key={group.direction} data-category-group={group.direction}>
            <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground">
              <group.icon className={`h-4 w-4 ${directionTone(group.direction)}`} aria-hidden="true" />
              {group.title}
            </p>
            {rows.length ? (
              <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border">
                {rows.map((row) => {
                  const pressed = active === row.category;
                  return (
                    <li key={`${row.category}-${row.direction}`}>
                      <button
                        type="button"
                        onClick={() => onPick(row.category)}
                        aria-pressed={pressed}
                        className={`flex min-h-12 w-full items-center justify-between gap-3 px-3.5 py-2.5 text-start transition-colors focus-visible:relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${pressed ? "bg-primary/[0.07]" : "hover:bg-muted/50"}`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${pressed ? "bg-primary" : "bg-border"}`} aria-hidden="true" />
                          <span className="min-w-0 font-medium leading-6 text-foreground">{row.label}</span>
                          <span className="shrink-0 rounded-full bg-muted px-2 text-xs tabular-nums leading-5 text-muted-foreground">{row.count}</span>
                        </span>
                        <Money iqd={row.amountIQD} usd={row.amountUSD} showUsd={showUsd} className={`shrink-0 font-semibold ${directionTone(row.direction)}`} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyNote>{group.direction === "in" ? uiCopy("لم تدخل أموال في هذا اليوم.") : uiCopy("لم تخرج أموال في هذا اليوم.")}</EmptyNote>
            )}
          </div>
        );
      })}
    </div>
  );
}
