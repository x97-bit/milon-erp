import { CurrentSupplierAdvance, SupplierAdvanceScope } from "@/components/purchases/CurrentSupplierAdvance";
import { useDisplayCopy } from "@/lib/displayCopy";
import { formatDate } from "@/lib/formatDate";
/**
 * Supplier Account Statement - كشف حساب مفصل لكل مورد
 * Shows complete timeline of purchases and payments with running balance
 */

import { useEffect, useState } from "react";
import { TableSkeleton } from "@/components/TableSkeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { trpc } from "@/lib/trpc";
import {
  ArrowRight,
  FileText,
  TrendingDown,
  TrendingUp,
  CreditCard,
  Package,
  Calendar,
  Filter,
  Download,
} from "lucide-react";
import { Link, useSearch } from "wouter";
import { SupplierPaymentReversal } from "@/components/purchases/SupplierPaymentReversal";
import { toast } from "sonner";
import { SupplierCombobox } from "@/components/SupplierCombobox";
import { businessDate } from "@shared/businessDate";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useStatementPages } from "@/components/statements/v4statementPages";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import "@/styles/pearl-05-purchases.css";

export default function SupplierAccountStatement({ supplierId, onBack, readOnly = false }: { supplierId?: string; onBack?: () => void; readOnly?: boolean } = {}) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const routeSearch = useSearch();
  const linkedSupplierId = supplierId ?? (new URLSearchParams(routeSearch).get("supplierId")?.trim() || "");
  const returnSearch = new URLSearchParams(routeSearch).get("returnSearch") || "";
  const returnToPurchases = new URLSearchParams(routeSearch).get("returnTo") === "purchases";
  const backHref = returnToPurchases ? `/purchases?supplierId=${encodeURIComponent(linkedSupplierId)}&returnSearch=${encodeURIComponent(returnSearch)}` : linkedSupplierId ? `/suppliers?search=${encodeURIComponent(returnSearch)}` : "/purchases";
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(() => linkedSupplierId);
  useEffect(() => { setSelectedSupplierId(linkedSupplierId); }, [linkedSupplierId]);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const movementPages = useStatementPages<inferRouterOutputs<AppRouter>["supplierPayments"]["accountStatement"]>(JSON.stringify([selectedSupplierId, dateFrom, dateTo]));

  const {
    data: suppliers = [],
    isLoading: suppliersLoading,
    isFetching: suppliersFetching,
    isError: suppliersError,
    refetch: refetchSuppliers,
  } = trpc.suppliers.list.useQuery();

  const {
    data: statementPage,
    isLoading,
    isFetching,
    isError: queryError,
    refetch: refetchStatement,
  } = trpc.supplierPayments.accountStatement.useQuery(
    {
      supplierId: selectedSupplierId,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      page: movementPages.page,
    },
    { enabled: !!selectedSupplierId }
  );
  const movementResult = movementPages.result(statementPage, statementPage?.supplier?.id === selectedSupplierId);
  const statementError = queryError || (!!statementPage && !isFetching && !movementResult.valid);
  const statementData = movementResult.data;

  const selectedSupplier = suppliers.find(
    (s: any) => s.id === selectedSupplierId
  );
  const periodLabel =
    dateFrom || dateTo
      ? `${text("من", "From")} ${dateFrom ? formatDate(dateFrom) : text("غير محدد", "Unspecified")} — ${text("إلى", "to")} ${dateTo ? formatDate(dateTo) : text("غير محدد", "Unspecified")}`
      : text("كل الفترات", "All periods");
  const statementLabel = `${text("كشف حساب المورد", "Supplier account statement")} — ${selectedSupplier?.name || text("المورد المحدد", "Selected supplier")} — ${periodLabel}`;

  const exportToCSV = () => {
    if (!statementData?.timeline || !movementResult.complete || statementError || suppliersError || isLoading || isFetching) return;
    const headers = [
      text("التاريخ", "Date"),
      text("النوع", "Type"),
      text("الوصف", "Description"),
      text("المبلغ (USD)", "Amount (USD)"),
      text("المبلغ (IQD)", "Amount (IQD)"),
      text("الرصيد (USD)", "Balance (USD)"),
      text("الرصيد (IQD)", "Balance (IQD)"),
    ];
    const rows = statementData.timeline.map((entry: any) => [
      entry.date,
      entry.type === "purchase"
        ? text("شراء", "Purchase")
        : entry.type === "purchase_correction"
          ? text("تصحيح شراء", "Purchase correction")
        : entry.type === "payment_reversal"
          ? text("عكس دفعة", "Payment reversal")
          : text("دفعة", "Payment"),
      entry.description,
      entry.amountUSD || 0,
      entry.amountIQD || 0,
      entry.runningBalanceUSD || 0,
      entry.runningBalanceIQD || 0,
    ]);
    const summary = statementData.summary;
    const balanceRow = (date: string, label: string, usd: number, iqd: number) =>
      [date, label, statementLabel, "", "", usd, iqd];
    const totalRow = (label: string, usd: number, iqd: number) =>
      ["", label, periodLabel, usd, iqd, "", ""];
    // Quote text cells (including embedded commas/newlines) and keep spreadsheet
    // formulas inert. Numeric balances, including credits, remain numeric.
    const csvCell = (value: string | number) => {
      if (typeof value === "number") return String(value);
      const safe = /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csvContent =
      "\uFEFF" + [
        headers,
        balanceRow(dateFrom, text("الرصيد الافتتاحي للفترة", "Period opening balance"), summary.openingBalanceUSD, summary.openingBalanceIQD),
        totalRow(text("فرق المطابقة (المحفوظ ناقص المعاد بناؤه)", "Reconciliation (stored minus rebuilt)"), summary.reconciliationDifferenceUSD, summary.reconciliationDifferenceIQD),
        ...rows,
        balanceRow(dateTo, text("الرصيد الختامي للفترة", "Period closing balance"), summary.closingBalanceUSD, summary.closingBalanceIQD),
        totalRow(text("مشتريات الفترة", "Period purchases"), summary.totalPurchasesUSD, summary.totalPurchasesIQD),
        totalRow(text("دفعات الفترة", "Period payments"), summary.totalPaidUSD, summary.totalPaidIQD),
        totalRow(text("عكس دفعات الفترة", "Period payment reversals"), summary.totalReversedUSD, summary.totalReversedIQD),
        totalRow(text("صافي مدفوع الفترة", "Period net paid"), summary.netPaidUSD, summary.netPaidIQD),
      ].map(row => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `كشف-حساب-${selectedSupplier?.name || "مورد"}-${businessDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(uiCopy("تم تصدير كشف الحساب بنجاح"));
  };

  return (
    <div data-milon-page="SupplierAccountStatement" className="min-w-0">
      <CounterPage
        page="supplier-account-statement"
        className="pearl05 pearl05-statement milon-v8-page"
      >
        <CounterPageHeader
          eyebrow={text("حسابات الموردين", "Supplier accounts")}
          title={text("كشف حساب المورد", "Supplier account statement")}
          subtitle={text(
            "عرض مفصل لجميع المعاملات والمدفوعات",
            "Detailed purchases and payments, with independent USD and IQD balances"
          )}
          icon={FileText}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {statementData &&
                !statementError &&
                !suppliersError &&
                movementResult.complete &&
                !isLoading &&
                !isFetching && (
                  <Button
                    onClick={exportToCSV}
                    variant="outline"
                    className="counter-action-secondary"
                  >
                    <Download aria-hidden="true" className="w-4 h-4" />
                    {text("تصدير CSV", "Export CSV")}
                  </Button>
                )}
              <Button asChild={!onBack}
                  onClick={onBack}
                  aria-label={onBack ? text("العودة لمسودة الشراء", "Return to purchase draft") : returnToPurchases || !linkedSupplierId ? text("العودة إلى المشتريات", "Back to purchases") : text("العودة إلى دليل الموردين", "Back to supplier directory")}
                  variant="ghost"
                  size="icon"
                  className="counter-action-secondary h-11 w-11"
                >
                {onBack ? <ArrowRight aria-hidden="true" className="w-5 h-5" /> : <Link href={backHref}>
                  <ArrowRight
                    aria-hidden="true"
                    className="w-5 h-5"
                    style={{ transform: isRtl ? undefined : "rotate(180deg)" }}
                  />
                </Link>}
              </Button>
            </div>
          }
        />

        {!suppliersError && (suppliersLoading || suppliersFetching) && (
          <p role="status" className="milon-v8-state milon-v8-muted text-base">
            {suppliersLoading
              ? text("جارٍ تحميل قائمة الموردين…", "Loading the supplier list…")
              : text(
                  "جارٍ تحديث قائمة الموردين…",
                  "Updating the supplier list…"
                )}
          </p>
        )}
        {!suppliersError &&
          !suppliersLoading &&
          !suppliersFetching &&
          suppliers.length === 0 && (
            <p
              role="status"
              className="milon-v8-state milon-v8-muted text-base"
            >
              {text(
                "قائمة الموردين خالية حالياً؛ لا يوجد مورد لعرض كشفه.",
                "The supplier list is currently empty; there is no supplier statement to display."
              )}
            </p>
          )}
        {suppliersError && (
          <OperationalQueryState
            kind="error"
            compact
            title={text("تعذر تحميل الموردين", "Unable to load suppliers")}
            onRetry={() => {
              void refetchSuppliers();
            }}
          />
        )}
        <CounterPanel
          title={text("خيارات الكشف", "Statement options")}
          className="pearl05-statement-filters milon-v8-panel"
        >
          <CounterToolbar
            className="milon-v8-toolbar"
            label={text("مرشحات كشف حساب المورد", "Supplier statement filters")}
          >
            <div className="grid w-full grid-cols-1 gap-3 md:grid-cols-4 md:items-end">
              <div
                className="min-w-0"
                role="group"
                aria-labelledby="supplier-statement-supplier-label"
              >
                <Label
                  id="supplier-statement-supplier-label"
                  className="mb-2 block text-base font-bold text-[var(--milon-ink)]"
                >
                  {text("اختر المورد *", "Select supplier *")}
                </Label>
                <SupplierCombobox
                  suppliers={suppliers || []}
                  value={selectedSupplierId}
                  onValueChange={setSelectedSupplierId}
                  placeholder={text("اختر مورد...", "Select supplier…")}
                  className="min-h-12 text-base"
                />
              </div>
              <div className="min-w-0">
                <Label
                  htmlFor="pearl05-statement-from"
                  className="mb-2 block text-base font-bold text-[var(--milon-ink)]"
                >
                  {text("من تاريخ", "From date")}
                </Label>
                <Input
                  id="pearl05-statement-from"
                  type="date"
                  value={dateFrom}
                  onChange={e => setDateFrom(e.target.value)}
                  className="h-12 bg-[var(--milon-surface)] text-base text-[var(--milon-ink)]"
                />
              </div>
              <div className="min-w-0">
                <Label
                  htmlFor="pearl05-statement-to"
                  className="mb-2 block text-base font-bold text-[var(--milon-ink)]"
                >
                  {text("إلى تاريخ", "To date")}
                </Label>
                <Input
                  id="pearl05-statement-to"
                  type="date"
                  value={dateTo}
                  onChange={e => setDateTo(e.target.value)}
                  className="h-12 bg-[var(--milon-surface)] text-base text-[var(--milon-ink)]"
                />
              </div>
              <div className="flex items-end">
                <Button
                  variant="outline"
                  onClick={() => {
                    setDateFrom("");
                    setDateTo("");
                  }}
                  className="counter-action-secondary h-12 w-full"
                >
                  <Filter aria-hidden="true" className="w-4 h-4" />
                  {text("مسح الفترة", "Clear dates")}
                </Button>
              </div>
            </div>
          </CounterToolbar>
        </CounterPanel>

        {!selectedSupplierId && (
          <CounterPanel className="border-dashed bg-[var(--counter-bar)]">
            <div className="flex min-h-52 flex-col items-center justify-center text-center text-[var(--counter-muted)]">
              <FileText
                aria-hidden="true"
                className="mb-4 h-12 w-12 text-[var(--counter-navy)] opacity-40"
              />
              <p className="text-lg font-bold text-[var(--counter-text)]">
                {text(
                  "اختر مورد لعرض كشف الحساب",
                  "Select a supplier to view the statement"
                )}
              </p>
              <p className="mt-1 text-sm">
                {text(
                  "سيتم عرض جميع المعاملات والمدفوعات",
                  "Purchases and payments will appear here"
                )}
              </p>
            </div>
          </CounterPanel>
        )}

        {selectedSupplierId && statementError && (
          <OperationalQueryState
            kind="error"
            title={text(
              "تعذر تحميل كشف حساب المورد",
              "Unable to load supplier statement"
            )}
            description={text(
              "لم نعرض أرصدة مخزنة مؤقتاً كأنها نتائج حديثة.",
              "Cached balances are not presented as current results."
            )}
            onRetry={() => {
              movementPages.restart(); void refetchStatement();
            }}
          />
        )}
        {selectedSupplierId && !statementError && (isLoading || isFetching) && (
          <div
            aria-label={text(
              "جاري تحميل كشف حساب المورد",
              "Loading supplier statement"
            )}
            role="status"
            aria-busy="true"
            className="min-w-0 max-w-full overflow-x-auto"
          >
            <TableSkeleton rows={5} columns={6} showStats={4} />
          </div>
        )}

        {statementData &&
          !suppliersError &&
          !statementError &&
          !isLoading &&
          !isFetching && (
            <div className="min-w-0 space-y-4">
              <div className="milon-v8-panel space-y-2">
                <h2 className="milon-v8-section-title text-lg font-bold text-[var(--milon-ink)]">
                  {text("كشف المورد:", "Supplier statement:")}{" "}
                  <bdi dir="auto" className="[overflow-wrap:anywhere]">
                    {selectedSupplier?.name ||
                      text("المورد المحدد", "Selected supplier")}
                  </bdi>
                </h2>
                <p className="milon-v8-muted text-base">{periodLabel}</p>
                <SupplierAdvanceScope><CurrentSupplierAdvance supplierId={selectedSupplierId} /></SupplierAdvanceScope>
                <p className="milon-v8-muted text-base">
                  {text(
                    "تصدير CSV يشمل افتتاح وختام الفترة ومجاميعها ومعاملاتها فقط، مع أرصدة مستقلة لكل عملة.",
                    "CSV export includes period opening and closing balances, and only the period’s totals and transactions, separately for each currency."
                  )}
                </p>
              </div>
              <p
                id="supplier-statement-currency-note"
                className="pearl05-register-note milon-v8-muted"
              >
                {text(
                  "المشتريات والمدفوعات ضمن الكشف؛ أرصدة USD وIQD مستقلة ولا تمثل المخزون المتوفر.",
                  "Purchases and payments within this statement; USD and IQD balances remain independent and do not represent available stock."
                )}
              </p>
              <div role="status" className="milon-v8-panel">
                <p>{text("الرصيد المخزن / المعاد بناؤه / فرق المطابقة — ليس رصيداً افتتاحياً معتمداً", "Stored / rebuilt / reconciliation difference — not an approved opening balance")}</p>
                <p><bdi dir="ltr">USD: {statementData.summary.storedBalanceUSD} / {statementData.summary.currentBalanceUSD} / {statementData.summary.reconciliationDifferenceUSD}</bdi></p>
                <p><bdi dir="ltr">IQD: {statementData.summary.storedBalanceIQD} / {statementData.summary.currentBalanceIQD} / {statementData.summary.reconciliationDifferenceIQD}</bdi></p>
              </div>
              <div className="pearl05-statement-summary">
                {statementData.summary.openingBalanceUSD != null && statementData.summary.openingBalanceIQD != null && (
                <CounterPanel title={text("الرصيد الافتتاحي للفترة", "Period opening balance")}>
                  <div className="counter-num milon-v8-number space-y-1 text-2xl font-extrabold text-[var(--milon-ink)] [overflow-wrap:anywhere]">
                    <p><bdi dir="ltr">{statementData.summary.openingBalanceUSD?.toLocaleString("en-US") ?? "—"} USD</bdi></p>
                    <p><bdi dir="ltr">{statementData.summary.openingBalanceIQD?.toLocaleString("en-US") ?? "—"} IQD</bdi></p>
                  </div>
                </CounterPanel>
                )}
                <CounterPanel>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--counter-selected)] text-[var(--counter-navy)]">
                      <Package aria-hidden="true" className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-bold text-[var(--counter-muted)]">
                        {text("عدد مشتريات الفترة", "Period purchase count")}
                      </p>
                      <p className="counter-num milon-v8-number mt-1 text-2xl font-extrabold text-[var(--milon-ink)] [overflow-wrap:anywhere]">
                        {statementData.summary.purchaseCount}
                      </p>
                    </div>
                  </div>
                </CounterPanel>

                <CounterPanel>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--milon-header)] text-[var(--counter-danger)]">
                      <TrendingDown aria-hidden="true" className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-bold text-[var(--counter-muted)]">
                        {text("مشتريات الفترة", "Period purchases")}
                      </p>
                      <div className="counter-num milon-v8-number mt-1 space-y-1 text-2xl font-extrabold text-[var(--milon-ink)] [overflow-wrap:anywhere]">
                        <p>
                          <bdi dir="ltr">
                            $
                            {statementData.summary.totalPurchasesUSD.toLocaleString(
                              "en-US"
                            )}{" "}
                            USD
                          </bdi>
                        </p>
                        <p>
                          <bdi dir="ltr">
                            {statementData.summary.totalPurchasesIQD.toLocaleString(
                              "en-US"
                            )}{" "}
                            IQD
                          </bdi>
                        </p>
                      </div>
                    </div>
                  </div>
                </CounterPanel>

                <CounterPanel>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--milon-header)] text-[var(--counter-success)]">
                      <TrendingUp aria-hidden="true" className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-bold text-[var(--counter-muted)]">
                        {text("دفعات الفترة", "Period payments")}
                      </p>
                      <div className="counter-num milon-v8-number mt-1 space-y-1 text-2xl font-extrabold text-[var(--milon-ink)] [overflow-wrap:anywhere]">
                        <p>
                          <bdi dir="ltr">
                            $
                            {statementData.summary.totalPaidUSD.toLocaleString(
                              "en-US"
                            )}{" "}
                            USD
                          </bdi>
                        </p>
                        <p>
                          <bdi dir="ltr">
                            {statementData.summary.totalPaidIQD.toLocaleString(
                              "en-US"
                            )}{" "}
                            IQD
                          </bdi>
                        </p>
                      </div>
                      {statementData.summary.totalReversedUSD != null && statementData.summary.totalReversedIQD != null && (
                      <p className="counter-num mt-2 text-base text-[var(--counter-muted)]">
                        {text("عكس دفعات الفترة", "Period payment reversals")}: <bdi dir="ltr">{statementData.summary.totalReversedUSD?.toLocaleString("en-US") ?? "—"} USD / {statementData.summary.totalReversedIQD?.toLocaleString("en-US") ?? "—"} IQD</bdi>
                      </p>
                      )}
                      {statementData.summary.netPaidUSD != null && statementData.summary.netPaidIQD != null && (
                      <p className="counter-num mt-1 text-base text-[var(--counter-muted)]">
                        {text("صافي مدفوع الفترة", "Period net paid")}: <bdi dir="ltr">{statementData.summary.netPaidUSD?.toLocaleString("en-US") ?? "—"} USD / {statementData.summary.netPaidIQD?.toLocaleString("en-US") ?? "—"} IQD</bdi>
                      </p>
                      )}
                    </div>
                  </div>
                </CounterPanel>

                <CounterPanel>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--milon-header)] text-[var(--counter-navy)]">
                      <CreditCard aria-hidden="true" className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-bold text-[var(--counter-muted)]">
                        {text(
                          "الرصيد الختامي للفترة",
                          "Period closing balance"
                        )}
                      </p>
                      <div className="counter-num milon-v8-number mt-1 space-y-1 text-2xl font-extrabold text-[var(--milon-ink)] [overflow-wrap:anywhere]">
                        <p>
                          <bdi dir="ltr">
                            $
                            {statementData.summary.remainingBalanceUSD.toLocaleString(
                              "en-US"
                            )}{" "}
                            USD
                          </bdi>
                        </p>
                        <p>
                          <bdi dir="ltr">
                            {statementData.summary.remainingBalanceIQD.toLocaleString(
                              "en-US"
                            )}{" "}
                            IQD
                          </bdi>
                        </p>
                      </div>
                      {statementData.summary.remainingBalanceUSD <= 0 &&
                        statementData.summary.remainingBalanceIQD <= 0 && (
                          <p className="milon-v8-status--success mt-2 text-base font-bold text-[var(--counter-success)]">
                            {text("لا يوجد دين", "No outstanding debt")}
                          </p>
                        )}
                    </div>
                  </div>
                </CounterPanel>
              </div>

              <CounterPanel
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <Calendar
                      aria-hidden="true"
                      className="h-5 w-5 text-[var(--counter-navy)]"
                    />
                    {text("سجل المعاملات", "Transaction history")}
                    <span className="counter-status bg-[var(--counter-selected)] text-[var(--counter-navy)]">
                      {statementData.timeline.length}{" "}
                      {text("معاملة", "transactions")}
                    </span>
                  </span>
                }
                className="milon-v8-panel min-w-0"
              >
                {!movementResult.complete && <div role="status" className="p-4">
                  <p>{text("الكشف غير مكتمل؛ المجاميع لكل الفترة والتصدير متوقف. الصفحات قراءات مستقلة وليست لقطة ثابتة.", "Statement incomplete; totals cover the period and export is disabled. Pages are independent reads, not one snapshot.")}</p>
                  {statementPage?.paging.nextPage != null && <Button onClick={() => movementPages.next(statementPage)}>{text("تحميل الصفحة التالية من الحركات", "Load next movement page")}</Button>}
                </div>}
                {statementData.timeline.length === 0 ? (
                  <div className="flex min-h-52 flex-col items-center justify-center text-center text-[var(--counter-muted)]">
                    <FileText
                      aria-hidden="true"
                      className="mb-3 h-11 w-11 text-[var(--counter-navy)] opacity-40"
                    />
                    <p className="font-bold text-[var(--counter-text)]">
                      {text(
                        "لا توجد معاملات في الفترة المحددة",
                        "No transactions in the selected period"
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="counter-table-wrap milon-v8-scroll min-w-0">
                    <p
                      id="supplier-statement-scroll-hint"
                      className="mb-3 text-base text-[var(--milon-muted)]"
                    >
                      {text(
                        "اسحب أفقياً أو استخدم لوحة المفاتيح داخل الجدول لعرض رصيدي USD وIQD.",
                        "Scroll horizontally or use the keyboard within the table to view both USD and IQD balances."
                      )}
                    </p>
                    <Table
                      aria-label={statementLabel}
                      aria-describedby="supplier-statement-currency-note supplier-statement-scroll-hint"
                    >
                      <caption className="sr-only">{statementLabel}</caption>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[110px]">
                            {text("التاريخ", "Date")}
                          </TableHead>
                          <TableHead className="w-[90px]">
                            {text("النوع", "Type")}
                          </TableHead>
                          <TableHead>{text("الوصف", "Description")}</TableHead>
                          <TableHead className="text-start">
                            {text("المبلغ", "Amount")}
                          </TableHead>
                          <TableHead className="text-start">
                            {text(
                              "الرصيد الجاري (USD)",
                              "Running balance (USD)"
                            )}
                          </TableHead>
                          <TableHead className="text-start">
                            {text(
                              "الرصيد الجاري (IQD)",
                              "Running balance (IQD)"
                            )}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {statementData.timeline.map(
                          (entry: any, index: number) => (
                            <TableRow
                              key={entry.id + "-" + index}
                              className={
                                entry.type !== "purchase"
                                  ? "bg-[var(--milon-surface)]"
                                  : ""
                              }
                            >
                              <TableCell className="counter-num text-sm font-medium">
                                {formatDate(entry.date)}
                              </TableCell>
                              <TableCell>
                                {entry.type === "purchase_correction" ? (
                                  <span className="counter-status"><Package aria-hidden="true" className="h-3.5 w-3.5" />{text("تصحيح شراء", "Purchase correction")}</span>
                                ) : entry.type === "payment_reversal" ? (
                                  <span className="counter-status milon-v8-status--danger bg-[var(--milon-header)] text-[var(--counter-danger)]">
                                    <CreditCard
                                      aria-hidden="true"
                                      className="h-3.5 w-3.5"
                                    />
                                    {text("عكس دفعة", "Payment reversal")}
                                  </span>
                                ) : entry.type === "purchase" ? (
                                  <span className="counter-status milon-v8-status--danger bg-[var(--milon-header)] text-[var(--counter-danger)]">
                                    <Package
                                      aria-hidden="true"
                                      className="h-3.5 w-3.5"
                                    />
                                    {text("شراء", "Purchase")}
                                  </span>
                                ) : (
                                  <span className="counter-status milon-v8-status--success bg-[var(--milon-header)] text-[var(--counter-success)]">
                                    <CreditCard
                                      aria-hidden="true"
                                      className="h-3.5 w-3.5"
                                    />
                                    {text("دفعة", "Payment")}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="pearl05-statement-description text-sm font-medium">
                                <bdi dir="auto">{entry.description}</bdi>
                                {!readOnly && entry.type === "payment" && <SupplierPaymentReversal payment={{ id: entry.referenceId, paymentCurrency: entry.currency, amountOriginal: entry.credit, cashTransactionId: entry.cashTransactionId, reversal: entry.reversal }} onCommitted={() => { movementPages.restart(); void refetchStatement(); void refetchSuppliers(); }} />}
                                {entry.valuationIQD ? (
                                  <span className="block text-xs text-[var(--counter-muted)]">
                                    {text(
                                      "قيمة مسجلة للمخزون فقط (ليست مستحقة):",
                                      "Recorded inventory value only (not payable):"
                                    )}{" "}
                                    <bdi dir="ltr" className="counter-num">
                                      {entry.valuationIQD.toLocaleString(
                                        "en-US"
                                      )}{" "}
                                      IQD
                                    </bdi>
                                  </span>
                                ) : null}
                              </TableCell>
                              <TableCell
                                className={`counter-num text-start font-bold ${entry.debit > 0 ? "text-[var(--counter-danger)]" : "text-[var(--counter-success)]"}`}
                              >
                                {entry.debit > 0
                                  ? "+"
                                  : "-"}
                                {entry.currency === "USD" ? "$" : ""}
                                {(
                                  entry.amountUSD ||
                                  entry.amountIQD ||
                                  0
                                ).toLocaleString("en-US")}
                                {entry.currency === "IQD" ? " IQD" : ""}
                              </TableCell>
                              <TableCell className="counter-num text-start text-sm font-bold">
                                {entry.runningBalanceUSD > 0 ? (
                                  <span className="text-[var(--counter-danger)]">
                                    $
                                    {entry.runningBalanceUSD.toLocaleString(
                                      "en-US"
                                    )}
                                  </span>
                                ) : entry.runningBalanceUSD < 0 ? (
                                  <span className="text-[var(--counter-success)]">
                                    -$
                                    {Math.abs(
                                      entry.runningBalanceUSD
                                    ).toLocaleString("en-US")}
                                  </span>
                                ) : (
                                  <span className="text-[var(--counter-muted)]">
                                    $0
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="counter-num text-start text-sm font-bold">
                                {entry.runningBalanceIQD > 0 ? (
                                  <span className="text-[var(--counter-danger)]">
                                    {entry.runningBalanceIQD.toLocaleString(
                                      "en-US"
                                    )}{" "}
                                    IQD
                                  </span>
                                ) : entry.runningBalanceIQD < 0 ? (
                                  <span className="text-[var(--counter-success)]">
                                    -
                                    {Math.abs(
                                      entry.runningBalanceIQD
                                    ).toLocaleString("en-US")}{" "}
                                    IQD
                                  </span>
                                ) : (
                                  <span className="text-[var(--counter-muted)]">
                                    0 IQD
                                  </span>
                                )}
                              </TableCell>
                            </TableRow>
                          )
                        )}
                        <TableRow className="border-t-2 border-[var(--counter-line)] bg-[var(--counter-bar)] font-extrabold">
                          <TableCell colSpan={3} className="text-start">
                            {text("الرصيد النهائي:", "Closing balance:")}
                          </TableCell>
                          <TableCell></TableCell>
                          <TableCell className="counter-num text-start">
                            <span
                              className={
                                statementData.summary.remainingBalanceUSD > 0
                                  ? "text-[var(--counter-danger)]"
                                  : "text-[var(--counter-success)]"
                              }
                            >
                              $
                              {statementData.summary.remainingBalanceUSD.toLocaleString(
                                "en-US"
                              )}
                            </span>
                          </TableCell>
                          <TableCell className="counter-num text-start">
                            <span
                              className={
                                statementData.summary.remainingBalanceIQD > 0
                                  ? "text-[var(--counter-danger)]"
                                  : "text-[var(--counter-success)]"
                              }
                            >
                              {statementData.summary.remainingBalanceIQD.toLocaleString(
                                "en-US"
                              )}{" "}
                              IQD
                            </span>
                          </TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CounterPanel>
            </div>
          )}
      </CounterPage>
    </div>
  );
}
