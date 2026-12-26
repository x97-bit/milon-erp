import { merchandiseRows } from "@/lib/merchandiseRows";
import { useDisplayCopy } from "@/lib/displayCopy";
import * as React from "react";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { formatBusinessDay, formatIQDAmount, formatUSDAmount } from "@/utils/dailyMoneyExports";
import { Pill } from "./format";

/**
 * Accrual profit for the same day (accounting.reports.daily). Revenue follows
 * the invoice date, so credit sales count here even though no money came in.
 * All figures are the server's; the component only lays them out as a statement.
 *
 * Server identities (server/accountingRouter.ts, reports.daily):
 *   revenue.total = merchandise + maintenance − returns
 *   gross        = revenue.total − (net merchandise cost + costs.externalMaintenance)
 *   net          = gross − costs.expenses − operating (payroll + warranty + other)
 */
export interface DailyProfitData {
  itemBreakdown?: import("../../../../../server/accountingItemCategories").AccountingItemBreakdown;
  revenue: { phoneSales: number; phoneSalesUSD?: number; accessories: number; externalMaintenance: number; returns: number; total: number };
  costs: {
    phonePurchase: number;
    accessories: number;
    externalMaintenance: number;
    expenses: number;
    payroll?: number;
    payrollUSD?: number;
    warrantyRefunds?: number;
    warrantyReplacements?: number;
    total: number;
  };
  profit: { gross: number | null; net: number | null; margin: string | number | null; knownGross?: number; knownNet?: number };
  counts: { phoneSales: number; accessories: number; externalMaintenance: number; returns: number };
}

type LineKind = "add" | "less" | "subtotal" | "total";

interface StatementLine {
  key: string;
  label: string;
  amount: number;
  kind: LineKind;
  hint?: string;
}

const n = (value: number | null | undefined) => (Number.isFinite(value) ? Number(value) : 0);

export function dailyProfitStatement(report: DailyProfitData): StatementLine[] {
  const { revenue, costs: reportedCosts, profit, counts } = report;
  // phonePurchase is a legacy aggregate alias; never add it to item categories.
  const costs = report.itemBreakdown
    ? { ...reportedCosts, phonePurchase: report.itemBreakdown.categories.phones.netCost }
    : reportedCosts;
  const extras = merchandiseRows(report);
  const sales = extras.reduce((sum, row) => sum + row.revenue, 0) + n(revenue.phoneSales) + n(revenue.accessories) + n(revenue.externalMaintenance);
  const cogs = extras.reduce((sum, row) => sum + row.cost, 0) + n(costs.phonePurchase) + n(costs.accessories) + n(costs.externalMaintenance);
  const warranty = n(costs.warrantyRefunds) + n(costs.warrantyReplacements);
  const other = n(profit.gross ?? profit.knownGross) - n(profit.net ?? profit.knownNet) - n(costs.expenses) - n(costs.payroll) - warranty;

  const lines: StatementLine[] = [
    { key: "phones", label: "مبيعات الهواتف", amount: n(revenue.phoneSales), kind: "add", hint: `${counts.phoneSales} عملية` },
    { key: "accessories", label: "مبيعات الإكسسوارات", amount: n(revenue.accessories), kind: "add", hint: `${counts.accessories} عملية` },
    ...extras.map(row => ({key: row.key, label: row.ar, amount: row.revenue, kind: "add" as const})),
    { key: "maintenance", label: "إيراد الصيانة", amount: n(revenue.externalMaintenance), kind: "add", hint: `${counts.externalMaintenance} عملية` },
  ];
  if (n(revenue.returns)) lines.push({ key: "returns", label: "المرتجعات", amount: n(revenue.returns), kind: "less", hint: `${counts.returns} مرتجع` });
  if (n(revenue.returns) || lines.filter((l) => l.kind === "add" && l.amount).length > 1) {
    lines.push({ key: "net-revenue", label: "صافي الإيراد", amount: n(revenue.total), kind: "subtotal" });
  }
  if (n(costs.phonePurchase)) {
    lines.push({
      key: "cogs-phones",
      label: "تكلفة الهواتف المباعة",
      amount: n(costs.phonePurchase),
      kind: "less",
      hint: n(revenue.returns) ? "بعد خصم تكلفة المرتجع" : undefined,
    });
  }
  if (n(costs.accessories)) lines.push({ key: "cogs-accessories", label: "تكلفة الإكسسوارات", amount: n(costs.accessories), kind: "less" });
  for (const row of extras) if (row.cost) lines.push({key: `cogs-${row.key}`, label: `كلفة ${row.ar}`, amount: row.cost, kind: "less"});
  if (n(costs.externalMaintenance)) lines.push({ key: "cogs-maintenance", label: "تكلفة الصيانة (قطع وأجور)", amount: n(costs.externalMaintenance), kind: "less" });
  if (profit.gross != null) lines.push({ key: "gross", label: "مجمل الربح", amount: n(profit.gross), kind: "subtotal", hint: cogs || sales ? undefined : "لا توجد مبيعات" });
  if (n(costs.expenses)) lines.push({ key: "expenses", label: "المصروفات", amount: n(costs.expenses), kind: "less" });
  if (n(costs.payroll)) lines.push({ key: "payroll", label: "الرواتب المصروفة", amount: n(costs.payroll), kind: "less" });
  if (warranty) lines.push({ key: "warranty", label: "تكاليف الضمان (استرداد واستبدال)", amount: warranty, kind: "less" });
  if (Math.abs(other) >= 1) lines.push({ key: "other", label: "تكاليف تشغيل أخرى", amount: other, kind: "less" });
  if (profit.net != null) lines.push({ key: "net", label: "صافي الربح", amount: n(profit.net), kind: "total" });
  return lines.filter((line) => line.kind !== "add" || line.amount !== 0 || line.key === "phones");
}

/**
 * A "less" line is subtracted, so a positive amount prints as −X. A negative
 * deduction (e.g. returned-goods cost larger than the day's phone cost, when an
 * item sold on an earlier day comes back) adds to profit and prints as +X.
 */
function amountText(line: StatementLine) {
  const abs = formatIQDAmount(Math.abs(line.amount));
  if (line.kind === "less") return line.amount < 0 ? `+${abs}` : `−${abs}`;
  return line.amount < 0 ? `−${abs}` : abs;
}

function reducesProfit(line: StatementLine) {
  if (line.kind === "less") return line.amount > 0;
  return line.kind !== "add" && line.amount < 0;
}

function StatementRow({ line }: { line: StatementLine }) {
  const emphasis = line.kind === "subtotal" || line.kind === "total";
  const negative = reducesProfit(line);
  return (
    <div
      className={`flex items-baseline justify-between gap-4 px-4 py-2.5 sm:px-5 ${emphasis ? "border-t border-border bg-muted/30" : ""} ${line.kind === "total" ? "py-3.5" : ""}`}
      data-profit-line={line.key}
    >
      <dt className={`min-w-0 ${emphasis ? "font-bold text-foreground" : "text-foreground"} ${line.kind === "less" ? "ps-3" : ""}`}>
        {line.label}
        {line.hint ? <span className="ms-2 text-xs font-normal text-muted-foreground">{line.hint}</span> : null}
      </dt>
      <dd className={`shrink-0 tabular-nums ${line.kind === "total" ? "text-lg font-extrabold" : emphasis ? "font-bold" : "font-medium"} ${negative ? "text-red-700 dark:text-red-400" : line.kind === "total" ? "text-primary" : "text-foreground"}`}>
        <bdi dir="ltr" className="whitespace-nowrap">{amountText(line)}</bdi>
      </dd>
    </div>
  );
}

export function DailyProfitSummary({
  date,
  report,
  isLoading,
  isError,
  onRetry,
}: {
  date: string;
  report: DailyProfitData | null | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const margin = report ? Number(report.profit.margin) : 0;
  return (
    <section id="dm-profit" className="min-w-0 scroll-mt-24 rounded-2xl border border-border bg-card text-card-foreground" aria-labelledby="dm-profit-title" data-daily-profit-summary>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h3 id="dm-profit-title" className="text-base font-bold leading-6 text-foreground">{uiCopy("الإيراد والربح ليوم ")}<bdi dir="ltr">{formatBusinessDay(date)}</bdi></h3>
          <p className="mt-0.5 max-w-3xl text-sm leading-6 text-muted-foreground [text-wrap:pretty]">{uiCopy("محاسبي حسب تاريخ الفاتورة، لذا يختلف عن حركة الأموال: البيع الآجل يُحسب إيراداً اليوم ويُحصَّل لاحقاً.")}</p>
        </div>
        {report && report.profit.margin != null ? <Pill tone={margin < 0 ? "danger" : "primary"}>{uiCopy("هامش صافي ")}<bdi dir="ltr">{Number.isFinite(margin) ? margin.toFixed(1) : "0.0"}%</bdi></Pill> : null}
      </header>
      {isError ? (
        <div className="p-4 sm:p-5">
          <OperationalQueryState kind="error" title={uiCopy("تعذر تحميل ربح اليوم")} description={uiCopy("حركة الأموال أعلاه غير متأثرة. أعد المحاولة لعرض الربح.")} onRetry={onRetry} />
        </div>
      ) : isLoading || !report ? (
        <div className="p-4 sm:p-5">
          <OperationalQueryState kind="loading" title={uiCopy("جارٍ حساب ربح اليوم")} description={uiCopy("الإيراد والتكلفة والمصروفات حسب تاريخ الفاتورة.")} />
        </div>
      ) : (
        <>
          {report.profit.net == null && <p role="status" className="p-4">{uiCopy("التكلفة غير مكتملة؛ الربح والهامش غير معتمدين.")}</p>}
          <dl className="py-1" data-daily-profit-statement>
            {dailyProfitStatement(report).map((line) => <StatementRow key={line.key} line={line} />)}
          </dl>
          {n(report.costs.payrollUSD) > 0 ? (
            <p className="border-t border-border px-4 py-2.5 text-xs leading-5 text-muted-foreground sm:px-5">{uiCopy("رواتب مصروفة بالدولار: ")}<bdi dir="ltr">{formatUSDAmount(n(report.costs.payrollUSD))}</bdi>{uiCopy(" (غير مخصومة من الدينار).")}</p>
          ) : null}
        </>
      )}
    </section>
  );
}
