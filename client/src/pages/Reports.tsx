import { useDisplayCopy } from "@/lib/displayCopy";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  BarChart3,
  Boxes,
  ClipboardCheck,
  DollarSign,
  FileSpreadsheet,
  FileText,
  Package,
  ReceiptText,
  RotateCcw,
  ShoppingCart,
  TrendingUp,
  Truck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { WorkspaceMetric, type WorkspaceMetricTone } from "@/components/WorkspaceMetric";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { OperationalEmptyState } from "@/components/OperationalEmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { businessDate } from "@shared/businessDate";
import { useFinancialDay } from "@/hooks/useFinancialDay";
import { isReportPeriod, resolveReportRange, REPORT_PERIODS, type ReportPeriod } from "@/lib/reportsPeriod";
import {
  buildPurchasesDocument,
  buildReturnsDocument,
  buildSalesDocument,
  buildStockDocument,
  STOCK_FILTER_LABELS,
  STOCK_SOURCE_LABELS,
  type DocumentContext,
  type ReportKey,
} from "@/utils/reportsHubDocuments";
import { assembleReportExport, ReportExportScopeRevision } from "@/utils/v4exportsSource";
import { sessionChangeStamp, subscribeToSessionChanges } from "@/lib/sessionEvents";
import type { ReportColumn, ReportDocument, ReportTable } from "@/utils/reportsHubExports";
import "@/styles/reports-hub.css";

/**
 * «التقارير» — the single, read-only home of the store's operational reports.
 * Four destinations, each gated by its own domain permission on top of
 * `reportsView` (the server enforces both). Only the open destination queries.
 */
type Destination = { key: ReportKey; permission: string; ar: string; en: string; icon: LucideIcon };
export const REPORT_DESTINATIONS: readonly Destination[] = [
  { key: "sales", permission: "sales", ar: "المبيعات", en: "Sales", icon: ShoppingCart },
  { key: "purchases", permission: "purchases", ar: "المشتريات", en: "Purchases", icon: Truck },
  { key: "returns", permission: "returns", ar: "المرتجعات", en: "Returns", icon: RotateCcw },
  { key: "stock", permission: "inventory", ar: "المخزن والجرد", en: "Stock and counts", icon: Boxes },
];
const PERIOD_LABELS: Record<ReportPeriod, [string, string]> = {
  all: ["كل الفترات", "All time"],
  today: ["اليوم", "Today"],
  week: ["آخر 7 أيام", "Last 7 days"],
  month: ["هذا الشهر", "This month"],
  last30: ["آخر 30 يوماً", "Last 30 days"],
  previousMonth: ["الشهر السابق", "Previous month"],
  year: ["هذه السنة", "This year"],
  custom: ["فترة مخصصة", "Custom"],
};
const METRIC_STYLE: Record<ReportKey, Array<{ icon: LucideIcon; tone: WorkspaceMetricTone }>> = {
  sales: [{ icon: ReceiptText, tone: "navy" }, { icon: Banknote, tone: "green" }, { icon: DollarSign, tone: "neutral" }, { icon: TrendingUp, tone: "orange" }],
  purchases: [{ icon: Package, tone: "navy" }, { icon: Banknote, tone: "green" }, { icon: DollarSign, tone: "neutral" }, { icon: ArrowLeftRight, tone: "orange" }, { icon: Wallet, tone: "orange" }],
  returns: [{ icon: RotateCcw, tone: "navy" }, { icon: Banknote, tone: "green" }, { icon: DollarSign, tone: "neutral" }, { icon: ArrowLeftRight, tone: "orange" }],
  stock: [{ icon: Boxes, tone: "navy" }, { icon: Banknote, tone: "green" }, { icon: AlertTriangle, tone: "orange" }, { icon: ClipboardCheck, tone: "neutral" }, { icon: Wallet, tone: "navy" }],
};

// Next step offered when the chosen period has no records at all.
const EMPTY_NEXT_ACTION: Record<ReportKey, { href: string; permission: string; ar: string; en: string }> = {
  sales: { href: "/new-sale", permission: "newSale", ar: "بيع جديد", en: "New sale" },
  purchases: { href: "/purchases", permission: "purchases", ar: "فتح المشتريات", en: "Open purchases" },
  returns: { href: "/sales", permission: "sales", ar: "فتح سجل المبيعات", en: "Open sales registry" },
  stock: { href: "/inventory", permission: "inventory", ar: "فتح المخزن", en: "Open inventory" },
};

export function allowedReportDestinations(canView: (page: string) => boolean) {
  if (!canView("reports")) return [];
  return REPORT_DESTINATIONS.filter((destination) => canView(destination.permission));
}

/** UI-only export lifecycle: awaits the task, blocks repeats, never reports success after a failure. */
export async function runReportExport({ lock, task, onPending, onSuccess, onError, onCancelled }: {
  lock: { current: boolean };
  task: () => void | Promise<void>;
  onPending: (pending: boolean) => void;
  onSuccess: () => void;
  onError: () => void;
  onCancelled?: () => void;
}) {
  if (lock.current) return;
  lock.current = true;
  onPending(true);
  try {
    await task();
    onSuccess();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError" && onCancelled) onCancelled();
    else onError();
  } finally {
    lock.current = false;
    onPending(false);
  }
}

const STOCK_TYPES = ["all", "phone", "accessory", "spare_part", "other"] as const;
type StockType = (typeof STOCK_TYPES)[number];
const STOCK_SOURCES = ["all", "manual", "regular"] as const;
type StockSource = (typeof STOCK_SOURCES)[number];
/** Large tables (the full count sheet) render in slices so the page stays instant; exports always carry every row. */
const TABLE_SLICE = 200;

function readStoreName() {
  try { return sessionStorage.getItem("authStoreName") || "Milon"; } catch { return "Milon"; }
}

function readExportIdentity() {
  // No credentials retained; these UI hints only invalidate an in-flight export.
  try { return JSON.stringify([sessionStorage.getItem("authOpenId"), sessionStorage.getItem("currentStoreId"), sessionStorage.getItem("authRole"), sessionStorage.getItem("authStoreName"), sessionChangeStamp()]); }
  catch { return sessionChangeStamp(); }
}

function cellDisplay(value: string | number | null, column: ReportColumn) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value !== "number") return value;
  if (column.kind === "usd") return `$${(Math.round(value * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (column.kind === "signed") return `${value > 0 ? "+" : ""}${Math.round(value).toLocaleString("en-US")}`;
  if (column.kind === "number") return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return Math.round(value).toLocaleString("en-US");
}

function ReportTableView({ table, emptyLabel, unitLabel }: { table: ReportTable; emptyLabel: string; unitLabel: (kind: ReportColumn["kind"]) => string }) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const [visible, setVisible] = useState(TABLE_SLICE);
  const shown = table.rows.length > visible ? table.rows.slice(0, visible) : table.rows;
  return (
    <CounterPanel title={table.title} className="reports-hub-panel">
      {table.rows.length === 0 ? (
        <p className="reports-hub-empty-row">{emptyLabel}</p>
      ) : (
        <Table aria-label={table.title} className="reports-hub-table">
          <TableHeader>
            <TableRow>
              {table.columns.map((column, index) => (
                <TableHead key={index} scope="col" data-kind={column.kind ?? "text"}>
                  {column.label}{unitLabel(column.kind)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row, rowIndex) => (
              <TableRow key={rowIndex}>
                {row.map((value, index) => {
                  const column = table.columns[index];
                  const numeric = typeof value === "number";
                  return (
                    <TableCell key={index} data-kind={column.kind ?? "text"} className={numeric ? "milon-v8-number tabular-nums" : undefined}>
                      {numeric ? <bdi dir="ltr">{cellDisplay(value, column)}</bdi> : cellDisplay(value, column)}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {shown.length < table.rows.length ? (
        <div className="reports-hub-more">
          <span>{text(uiCopy`معروض ${shown.length.toLocaleString("en-US")} من ${table.rows.length.toLocaleString("en-US")} — هذه القائمة المحمّلة؛ راجع ملاحظات النطاق أدناه.`, `Showing ${shown.length.toLocaleString("en-US")} of ${table.rows.length.toLocaleString("en-US")} — this is the loaded list; see scope notes below.`)}</span>
          <Button type="button" className="counter-action-secondary min-h-11" onClick={() => setVisible((current) => current + TABLE_SLICE)}>{text("عرض المزيد", "Show more")}</Button>
          <Button type="button" className="counter-action-secondary min-h-11" onClick={() => setVisible(table.rows.length)}>{text("عرض الكل", "Show all")}</Button>
        </div>
      ) : null}
      {table.note ? <p className="reports-hub-note" role="note">{table.note}</p> : null}
    </CounterPanel>
  );
}

export default function Reports() {
  const uiCopy = useDisplayCopy();
  const { text, locale } = useWorkspaceLanguage();
  const { canView, isLoading: permissionsLoading, isError: permissionsError, refetch: refetchPermissions } = usePermissions();
  const search = useSearch();
  const [, navigate] = useLocation();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const allowed = allowedReportDestinations(canView);
  const requested = params.get("tab");
  const active: ReportKey | null = allowed.find((d) => d.key === requested)?.key ?? allowed[0]?.key ?? null;

  const requestedPeriod = params.get("period");
  const period: ReportPeriod = isReportPeriod(requestedPeriod) ? requestedPeriod : "month";
  // Missing custom boundaries stay missing: never silently query today's figures.
  const custom = { startDate: params.get("from") ?? "", endDate: params.get("to") ?? "" };
  const today = useFinancialDay();
  const { range, error: rangeError } = resolveReportRange(period, custom, today);
  const rangeKey = range ? `${range.startDate}|${range.endDate}` : "all";
  // Stable query input: only changes when the resolved dates change.
  const input = useMemo(() => range ?? {}, [rangeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Stock-only product-type filter (URL-backed so a refresh or a shared link keeps it).
  const requestedType = params.get("type");
  const stockType: StockType = STOCK_TYPES.includes(requestedType as StockType) ? (requestedType as StockType) : "all";
  const requestedSource = params.get("source");
  const stockSource: StockSource = STOCK_SOURCES.includes(requestedSource as StockSource) ? (requestedSource as StockSource) : "all";
  const stockInput = useMemo(() => ({ ...input, ...(stockType === "all" ? {} : { productType: stockType }), ...(stockSource === "all" ? {} : { source: stockSource }) }), [input, stockType, stockSource]);
  const canQuery = !permissionsLoading && !permissionsError && rangeError === null;
  const utils = trpc.useUtils();
  const exportScope = useRef(new ReportExportScopeRevision());
  const exportController = useRef<AbortController | null>(null);
  const scopeRevision = exportScope.current.update(JSON.stringify([search, active, canQuery, permissionsError, rangeKey, locale, readExportIdentity()]));
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = subscribeToSessionChanges(() => exportController.current?.abort());
    return () => { mounted.current = false; exportController.current?.abort(); unsubscribe(); };
  }, []);
  useEffect(() => { exportController.current?.abort(); }, [scopeRevision]);

  const salesQuery = trpc.reports.sales.useQuery(input, { enabled: canQuery && active === "sales", staleTime: 30_000 });
  const purchasesQuery = trpc.reports.purchases.useQuery(input, { enabled: canQuery && active === "purchases", staleTime: 30_000 });
  const returnsQuery = trpc.reports.returns.useQuery(input, { enabled: canQuery && active === "returns", staleTime: 30_000 });
  const stockQuery = trpc.reports.stock.useQuery(stockInput, { enabled: canQuery && active === "stock", staleTime: 30_000 });
  const activeQuery = active === "sales" ? salesQuery : active === "purchases" ? purchasesQuery : active === "returns" ? returnsQuery : active === "stock" ? stockQuery : null;

  const periodLabel = period === "all"
    ? text("كل الفترات", "All time")
    : range ? `${range.startDate} — ${range.endDate}` : text(PERIOD_LABELS[period][0], PERIOD_LABELS[period][1]);

  const document: ReportDocument | null = useMemo(() => {
    const ctx: DocumentContext = { text, storeName: readStoreName(), periodLabel, generatedAt: new Date().toLocaleString("en-GB", { timeZone: "Asia/Baghdad" }) };
    if (active === "sales" && salesQuery.data) return buildSalesDocument(salesQuery.data, ctx);
    if (active === "purchases" && purchasesQuery.data) return buildPurchasesDocument(purchasesQuery.data, ctx);
    if (active === "returns" && returnsQuery.data) return buildReturnsDocument(returnsQuery.data, ctx);
    if (active === "stock" && stockQuery.data) return buildStockDocument(stockQuery.data, ctx);
    return null;
  }, [active, salesQuery.data, purchasesQuery.data, returnsQuery.data, stockQuery.data, text, periodLabel]);

  const exportLock = useRef(false);
  const [exporting, setExporting] = useState<null | "pdf" | "xlsx">(null);
  // One export at a time across tabs; the lock is released only when the task settles.
  function runExport(format: "pdf" | "xlsx") {
    const current = document;
    if (!current || !canQuery || permissionsError || activeQuery?.isError) return Promise.resolve();
    const identity = readExportIdentity();
    const checkScope = () => {
      if (!mounted.current || exportController.current?.signal.aborted) {
        const error = new Error("REPORT_EXPORT_CANCELLED"); error.name = "AbortError"; throw error;
      }
      exportScope.current.assert(scopeRevision);
      if (identity !== readExportIdentity()) throw new Error("REPORT_EXPORT_SESSION_CHANGED");
    };
    return runReportExport({
      lock: exportLock,
      task: async () => {
        const controller = new AbortController();
        exportController.current = controller;
        try {
        const exportsModule = await import("@/utils/reportsHubExports");
        checkScope();
        const exportContext = { text, storeName: current.storeName, periodLabel, generatedAt: new Date().toLocaleString("en-GB", { timeZone: "Asia/Baghdad" }) };
        // Direct RPC avoids staleTime/cache reuse, including final verification.
        const { document: complete, beforeDownload } = await assembleReportExport(current.key, input, stockInput, exportContext, {
          sales: request => utils.client.reports.sales.query(request),
          purchases: request => utils.client.reports.purchases.query(request),
          returns: request => utils.client.reports.returns.query(request),
          stock: request => utils.client.reports.stock.query(request),
        }, checkScope);
        checkScope();
        const filename = exportsModule.reportFilename(complete, range ?? {}, format);
        if (format === "pdf") await exportsModule.downloadReportPdf(complete, filename, beforeDownload, { signal: controller.signal });
        else await exportsModule.downloadReportExcel(complete, filename, beforeDownload);
        } finally { if (exportController.current === controller) exportController.current = null; }
      },
      onPending: (pending) => { if (mounted.current) setExporting(pending ? format : null); },
      onSuccess: () => { if (mounted.current) toast.success(text("تم تجهيز الملف", "File ready")); },
      onError: () => { if (mounted.current) toast.error(text("تعذر تجهيز ملف كامل: قد تكون البيانات تغيّرت أو الفترة كبيرة؛ ضيّق الفترة وأعد المحاولة.", "Could not prepare a complete file: data may have changed or the period is too large; narrow the period and try again.")); },
      onCancelled: () => { if (mounted.current) toast.info(text("أُلغي تجهيز الملف دون تنزيل.", "File preparation cancelled without downloading.")); },
    });
  }

  function selectStockType(value: StockType) {
    const next = new URLSearchParams(search);
    next.set("tab", "stock");
    if (value === "all") next.delete("type"); else next.set("type", value);
    navigate(`/reports?${next.toString()}`, { replace: true });
  }

  function selectPeriod(value: ReportPeriod) {
    const next = new URLSearchParams(search);
    next.set("period", value);
    if (value === "custom" && !next.has("from") && !next.has("to")) {
      next.set("from", businessDate());
      next.set("to", businessDate());
    }
    navigate(`/reports?${next.toString()}`, { replace: true });
  }
  function selectCustomDate(key: "from" | "to", value: string) {
    const next = new URLSearchParams(search);
    next.set("period", "custom");
    next.set(key, value);
    navigate(`/reports?${next.toString()}`, { replace: true });
  }

  function selectStockSource(value: StockSource) {
    const next = new URLSearchParams(search);
    next.set("tab", "stock");
    if (value === "all") next.delete("source"); else next.set("source", value);
    navigate(`/reports?${next.toString()}`, { replace: true });
  }
  function selectTab(key: ReportKey) {
    const next = new URLSearchParams(search);
    next.set("tab", key);
    if (key !== "stock") { next.delete("type"); next.delete("source"); }
    navigate(`/reports?${next.toString()}`, { replace: true });
  }

  const unitLabel = (kind: ReportColumn["kind"]) => (kind === "iqd" ? text(" (د.ع)", " (IQD)") : kind === "usd" ? " ($)" : "");
  const activeDestination = allowed.find((d) => d.key === active);

  let body: React.ReactNode;
  if (permissionsLoading) {
    body = <OperationalQueryState kind="loading" title={text("جارٍ التحقق من الصلاحيات", "Checking permissions")} />;
  } else if (permissionsError) {
    body = <OperationalQueryState kind="error" title={text("تعذر التحقق من الصلاحيات", "Could not verify permissions")} onRetry={() => void refetchPermissions()} />;
  } else if (!activeDestination) {
    body = <OperationalEmptyState icon={BarChart3} title={text("لا توجد تقارير متاحة لحسابك", "No reports are available for your account")} description={text("اطلب من مدير المتجر صلاحية التقارير مع القسم المطلوب.", "Ask the store admin for Reports access with the needed section.")} />;
  } else if (rangeError) {
    body = <OperationalQueryState kind="error" title={rangeError === "order" ? text("تاريخ البداية بعد تاريخ النهاية", "Start date is after end date") : text("أكمل تاريخي الفترة", "Complete both period dates")} compact />;
  } else if (activeQuery?.isError) {
    body = <OperationalQueryState kind="error" title={text(uiCopy`تعذر تحميل تقرير ${activeDestination.ar}`, `Could not load the ${activeDestination.en.toLowerCase()} report`)} description={text("لم تُعرض أرقام جزئية.", "No partial figures are shown.")} onRetry={() => void activeQuery.refetch()} />;
  } else if (!document) {
    body = <OperationalQueryState kind="loading" title={text("جارٍ تجهيز التقرير", "Preparing report")} />;
  } else if (document.tables.every((table) => table.rows.length === 0)) {
    const next = EMPTY_NEXT_ACTION[document.key];
    const canOpenNext = canView(next.permission);
    body = (
      <OperationalEmptyState
        icon={activeDestination.icon}
        title={text("لا توجد حركة في هذه الفترة", "No activity in this period")}
        description={canOpenNext
          ? text("اختر فترة أوسع، أو ابدأ من القسم المرتبط بهذا التقرير.", "Choose a wider period, or start from the section linked to this report.")
          : text("اختر فترة أوسع من خيارات الفترة أعلاه. فتح القسم المرتبط يتطلب صلاحية من مدير المتجر.", "Choose a wider period above. Opening the related section requires access from the store admin.")}
        primaryAction={canOpenNext ? { href: next.href, label: text(next.ar, next.en) } : undefined}
      />
    );
  } else {
    body = (
      <>
        <div className="reports-hub-metrics" aria-label={text("ملخص التقرير", "Report summary")}>
          {document.metrics.map((metric, index) => (
            <WorkspaceMetric key={index} icon={METRIC_STYLE[document.key][index].icon} tone={METRIC_STYLE[document.key][index].tone} label={metric.label} value={metric.value} helper={metric.helper} valueDir="ltr" />
          ))}
        </div>
        {document.tables.map((table, index) => (
          <ReportTableView key={`${document.key}-${index}`} table={table} unitLabel={unitLabel} emptyLabel={text("لا توجد سجلات في هذه الفترة.", "No records in this period.")} />
        ))}
      </>
    );
  }

  return (
    <div data-milon-page="Reports" className="reports-hub">
      <CounterPage page="reports">
        <CounterPageHeader
          icon={BarChart3}
          title={text("التقارير", "Reports")}
          subtitle={text("تقارير المبيعات والمشتريات والمرتجعات والمخزن — للقراءة فقط.", "Sales, purchases, returns and stock reports — read only.")}
          actions={
            <div className="reports-hub-actions">
              <Button type="button" className="counter-action-secondary min-h-11 gap-2" disabled={!document || !canQuery || permissionsError || activeQuery?.isError || exporting !== null} aria-busy={exporting === "pdf"} onClick={() => void runExport("pdf")}>
                <FileText className="h-4 w-4" aria-hidden="true" />
                {exporting === "pdf" ? text("جارٍ التجهيز…", "Preparing…") : "PDF"}
              </Button>
              <Button type="button" className="counter-action-secondary min-h-11 gap-2" disabled={!document || !canQuery || permissionsError || activeQuery?.isError || exporting !== null} aria-busy={exporting === "xlsx"} onClick={() => void runExport("xlsx")}>
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                {exporting === "xlsx" ? text("جارٍ التجهيز…", "Preparing…") : "Excel"}
              </Button>
              {exporting !== null ? <Button type="button" data-report-export-cancel className="counter-action-secondary min-h-11" onClick={() => exportController.current?.abort()}>{text("إلغاء التصدير", "Cancel export")}</Button> : null}
            </div>
          }
        />
        {allowed.length > 0 ? (
          <CounterToolbar label={text("أقسام التقارير", "Report sections")} className="reports-hub-tabs">
            {allowed.map((destination) => (
              <button
                key={destination.key}
                type="button"
                aria-pressed={active === destination.key}
                data-report-tab={destination.key}
                onClick={() => selectTab(destination.key)}
                className="reports-hub-tab"
              >
                <destination.icon className="h-4 w-4" aria-hidden="true" />
                {text(destination.ar, destination.en)}
              </button>
            ))}
          </CounterToolbar>
        ) : null}
        {activeDestination ? (
          <div className="reports-hub-filter" role="group" aria-label={text("الفترة", "Period")}>
            <div className="reports-hub-periods">
              {REPORT_PERIODS.map((value) => (
                <button key={value} type="button" aria-pressed={period === value} className="reports-hub-period" onClick={() => selectPeriod(value)}>
                  {text(PERIOD_LABELS[value][0], PERIOD_LABELS[value][1])}
                </button>
              ))}
            </div>
            {period === "custom" ? (
              <div className="reports-hub-custom">
                <label>
                  <span>{text("من", "From")}</span>
                  <Input id="reports-start-date" type="date" value={custom.startDate} max={custom.endDate || undefined} onChange={(e) => selectCustomDate("from", e.target.value)} />
                </label>
                <label>
                  <span>{text("إلى", "To")}</span>
                  <Input id="reports-end-date" type="date" value={custom.endDate} min={custom.startDate || undefined} onChange={(e) => selectCustomDate("to", e.target.value)} />
                </label>
              </div>
            ) : null}
            {active === "stock" ? (
              <div className="reports-hub-types" role="group" aria-label={text("نوع الصنف", "Item type")}>
                {STOCK_TYPES.map((value) => (
                  <button key={value} type="button" aria-pressed={stockType === value} data-stock-type={value} className="reports-hub-period" onClick={() => selectStockType(value)}>
                    {text(STOCK_FILTER_LABELS[value][0], STOCK_FILTER_LABELS[value][1])}
                  </button>
                ))}
              </div>
            ) : null}
            {active === "stock" ? (
              <div className="reports-hub-types" role="group" aria-label={text("مصدر الصنف", "Item source")}>
                {STOCK_SOURCES.map((value) => (
                  <button key={value} type="button" aria-pressed={stockSource === value} data-stock-source={value} className="reports-hub-period" onClick={() => selectStockSource(value)}>
                    {text(STOCK_SOURCE_LABELS[value][0], STOCK_SOURCE_LABELS[value][1])}
                  </button>
                ))}
              </div>
            ) : null}
            <p className="reports-hub-period-label"><bdi dir="ltr">{periodLabel}</bdi>{active === "stock" ? text(" · القوائم والقيم حسب اليوم (كل ما هو موجود الآن)، والفترة تخص سجل الجرد فقط.", " · Lists and values are as of today (everything in stock now); the period applies to count history only.") : active === "purchases" ? text(" · المتبقي للموردين رصيد حالي.", " · Supplier remaining is the current balance.") : ""}</p>
          </div>
        ) : null}
        <div className="reports-hub-body" aria-busy={activeQuery?.isFetching ? true : undefined}>{body}</div>
      </CounterPage>
    </div>
  );
}
