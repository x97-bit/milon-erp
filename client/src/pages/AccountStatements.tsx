import { ClaimSourceBoundary } from "@/components/statements/ClaimSource";
import {Hub} from "@/components/statements/Hub";
import {words} from "@/components/statements/words";
import PartyFinancialPanel from "@/components/v2/party";
import { useStatementPages } from "@/components/statements/v4statementPages";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-09-statements.css";
import { useState, useMemo, useId } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { useLocation, useSearch } from "wouter";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Search,
  User,
  Truck,
  Users,
  FileText,
  ArrowDownCircle,
  ArrowUpCircle,
  Building2,
  Receipt,
  Calendar,
  Download,
} from "lucide-react";
import { formatDate } from "@/lib/formatDate";
import { sanitizeSpreadsheetText } from "@/utils/excelWorkbook";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import {
  CounterPage,
  CounterPageHeader,
  CounterToolbar,
} from "@/components/counter/CounterPage";

// ===== EXPORT HELPERS =====
const escapeHTML = (value: unknown) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

function generatePDF(
  _title: string,
  subtitle: string,
  stats: { label: string; value: string; color?: string }[],
  headers: string[],
  rows: string[][]
) {
  const printWindow = window.open("", "_blank");
  if (!printWindow) return;
  const statsHtml = stats
    .map(
      s =>
        `<div class="stat"><span class="stat-label">${escapeHTML(s.label)}</span><span class="stat-value">${escapeHTML(s.value)}</span></div>`
    )
    .join("");
  const rowsHtml = rows
    .map(
      row =>
        `<tr>${row.map(cell => `<td>${escapeHTML(cell)}</td>`).join("")}</tr>`
    )
    .join("");
  const headersHtml = headers.map(h => `<th>${escapeHTML(h)}</th>`).join("");
  const dateStr = new Date().toLocaleDateString("en-GB");
  const timeStr = new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const docNum = `MS-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  printWindow.document
    .write(`<!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8"><title>كشف حساب — ${escapeHTML(subtitle)}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&display=swap');
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:'Cairo',sans-serif;color:#000;background:#fff;max-width:210mm;margin:0 auto;padding:0;font-size:12px;line-height:1.5}
    .header{background:#1a1a2e;color:#fff;padding:20px 36px;display:flex;justify-content:space-between;align-items:center}
    .header-right{display:flex;align-items:center;gap:12px}
    .header-logo{width:52px;height:52px;object-fit:contain}
    .header-brand h1{font-size:15px;font-weight:700;color:#fff;margin:0;line-height:1.2;letter-spacing:0.5px}
    .header-brand p{font-size:9px;color:rgba(255,255,255,0.55);margin:2px 0 0 0;font-weight:400}
    .header-center{text-align:center}
    .header-center h2{font-size:18px;font-weight:700;color:#fff;margin:0;letter-spacing:2px}
    .header-left{text-align:left;font-size:10px;color:rgba(255,255,255,0.65);line-height:1.8}
    .content{padding:20px 36px 24px}
    .doc-info{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:16px;padding:10px 14px;background:#f8f9fa;border-bottom:2px solid #1a1a2e}
    .doc-info-right{font-size:14px;font-weight:700;color:#000}
    .doc-info-left{font-size:11px;color:#555}
    .stats{display:flex;gap:0;margin-bottom:20px;border:1px solid #000}
    .stat{flex:1;padding:10px 12px;text-align:center;border-left:1px solid #000}
    .stat:last-child{border-left:none}
    .stat-label{display:block;font-size:10px;color:#555;margin-bottom:3px}
    .stat-value{display:block;font-size:14px;font-weight:700;color:#000}
    table{width:100%;border-collapse:collapse;border:1px solid #2a2a4a}
    th{text-align:right;padding:8px 10px;font-size:11px;color:#fff;font-weight:600;background:#1a1a2e;border:1px solid #2a2a4a}
    td{padding:7px 10px;font-size:11px;color:#111;border:1px solid #e0e0e0}
    tr:nth-child(even) td{background:#fafafa}
    .credit{color:#000;font-weight:700}.debit{color:#000;font-weight:700}
    tr.total td{font-weight:700;background:#f0f0f0;border-top:2px solid #000}
    .footer{margin-top:24px;padding:12px 36px;background:#1a1a2e;display:flex;justify-content:space-between;align-items:center;font-size:9px;color:rgba(255,255,255,0.6)}
    .footer-right{display:flex;align-items:center;gap:8px}
    .footer-logo{width:24px;height:24px;object-fit:contain}
    @media print{body{padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}@page{size:A4;margin:8mm 0}.header,.footer,th{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>
  <div class="header">
    <div class="header-right"><div class="header-brand"><h1>كشف حساب</h1></div></div>
    <div class="header-center"><h2>كشف حساب</h2></div>
    <div class="header-left">Date: ${escapeHTML(dateStr)}<br/>Time: ${escapeHTML(timeStr)}<br/>Doc: ${escapeHTML(docNum)}</div>
  </div>
  <div class="content"><div class="doc-info"><div class="doc-info-right"><strong style="font-size:14px">${escapeHTML(subtitle)}</strong></div><div class="doc-info-left">Statement Date: ${escapeHTML(dateStr)}</div></div><div class="stats">${statsHtml}</div><table><thead><tr>${headersHtml}</tr></thead><tbody>${rowsHtml}</tbody></table></div>
  <div class="footer"><div class="footer-right"><span dir="ltr">Powered by X-Milon</span></div><div>Page 1 of 1</div><div>${escapeHTML(docNum)}</div></div>
  </body></html>`);
  printWindow.document.close();
  setTimeout(() => printWindow.print(), 400);
}

function csvCell(value: unknown) {
  return `"${sanitizeSpreadsheetText(String(value ?? "")).replace(/"/g, '""')}"`;
}

// ===== EXCEL EXPORT HELPER =====
function generateExcel(
  title: string,
  subtitle: string,
  headers: string[],
  rows: string[][]
) {
  const BOM = "\uFEFF";
  const csvContent =
    BOM +
    headers.map(csvCell).join(",") +
    "\n" +
    rows.map(row => row.map(csvCell).join(",")).join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title} - ${subtitle} - ${new Date().toLocaleDateString("en-GB")}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function StatementQueryFeedback({
  query,
  directory = false,
}: {
  query: {
    isError: boolean;
    isLoading: boolean;
    isFetching: boolean;
    refetch: () => unknown;
  };
  directory?: boolean;
}) {
  const { text } = useWorkspaceLanguage();
  return (
    <OperationalQueryState
      kind={query.isError ? "error" : "loading"}
      compact
      title={
        query.isError
          ? text("تعذر تحميل الكشف", "Unable to load statement")
          : text(
              directory ? "جارٍ تحميل دليل الحسابات" : "جارٍ تحميل الكشف",
              directory ? "Loading account directory" : "Loading statement"
            )
      }
      description={text(
        "لا نعرض أرصدة غير مؤكدة؛ التصدير متوقف حتى اكتمال التحميل.",
        "Unconfirmed balances are hidden. Export remains unavailable until loading completes."
      )}
      onRetry={query.isError ? () => void query.refetch() : undefined}
    />
  );
}

// ===== DATE RANGE FILTER =====
function DateRangeBar({
  from,
  to,
  onFromChange,
  onToChange,
  onClear,
}: {
  from: string;
  to: string;
  onFromChange: (v: string) => void;
  onToChange: (v: string) => void;
  onClear: () => void;
}) {
  const { text } = useWorkspaceLanguage();
  const fromId = useId();
  const toId = useId();
  return (
    <CounterToolbar
      label={text("فلترة كشف الحساب بالتاريخ", "Filter statement by date")}
      className="milon-v8-toolbar items-end gap-3"
    >
      <Calendar
        className="h-5 w-5 shrink-0 text-[var(--counter-navy)]"
        aria-hidden="true"
      />
      <span className="text-sm font-bold text-[var(--counter-text)]">
        {text("فلترة بالتاريخ", "Date range")}
      </span>
      <div className="w-full min-w-0 sm:w-40">
        <label
          htmlFor={fromId}
          className="mb-1 block text-sm font-bold text-[var(--counter-text)]"
        >
          {text("من تاريخ", "From date")}
        </label>
        <Input
          id={fromId}
          type="date"
          value={from}
          onChange={e => onFromChange(e.target.value)}
          className="h-12 w-full text-base"
          aria-label={text("من تاريخ", "From date")}
          placeholder={text("من", "From")}
        />
      </div>
      <span
        className="hidden text-[var(--counter-muted)] sm:inline"
        aria-hidden="true"
      >
        —
      </span>
      <div className="w-full min-w-0 sm:w-40">
        <label
          htmlFor={toId}
          className="mb-1 block text-sm font-bold text-[var(--counter-text)]"
        >
          {text("إلى تاريخ", "To date")}
        </label>
        <Input
          id={toId}
          type="date"
          value={to}
          onChange={e => onToChange(e.target.value)}
          className="h-12 w-full text-base"
          aria-label={text("إلى تاريخ", "To date")}
          placeholder={text("إلى", "To")}
        />
      </div>
      {(from || to) && (
        <Button
          variant="outline"
          size="sm"
          onClick={onClear}
          className="counter-action-secondary h-11 px-4"
        >
          {text("مسح الفترة", "Clear period")}
        </Button>
      )}
    </CounterToolbar>
  );
}

// ===== CUSTOMER STATEMENT =====
type CurrencyBalance = { IQD: number; USD: number };

/** IQD and USD are shown side by side and never added together. */
export function formatBalance(
  balance: CurrencyBalance | undefined,
  emptyLabel = "0 IQD"
) {
  if (!balance) return emptyLabel;
  const parts: string[] = [];
  if (balance.IQD) parts.push(`${balance.IQD.toLocaleString("en-US")} IQD`);
  if (balance.USD)
    parts.push(
      `$${balance.USD.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    );
  return parts.length ? parts.join(" · ") : emptyLabel;
}
const hasBalance = (balance: CurrencyBalance) =>
  balance.IQD > 0 || balance.USD > 0;

export function CustomerStatement({ profileId }: { profileId?: string } = {}) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const [search, setSearch] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<string | null>(() => profileId ? `profile:${profileId}` : null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const directory = trpc.accounting.statements.customers.useQuery(profileId ? { customerProfileId: profileId } : undefined);
  const allCustomers =
    directory.isError || directory.isFetching ? [] : (directory.data ?? []);
  const statementKey = (customer: (typeof allCustomers)[number]) =>
    customer.statementKey ?? customer.name;
  const selected = selectedCustomer
    ? (allCustomers.find(customer => statementKey(customer) === selectedCustomer) ?? null)
    : null;
  const movementPages = useStatementPages<inferRouterOutputs<AppRouter>["accounting"]["statements"]["customer"]>(JSON.stringify([selectedCustomer, dateFrom, dateTo]));
  const customerLedger = trpc.accounting.statements.customer.useQuery(
    {
      // The profile ID is part of the tRPC/React Query cache key. Never fall
      // back to the display name when a profile is selected.
      ...(selected?.customerProfileId
        ? { customerProfileId: selected.customerProfileId }
        : { customerName: selected?.customerName ?? selected?.name ?? "" }),
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      page: movementPages.page,
    },
    { enabled: Boolean(selected) }
  );
  const normalizedSearch = search.trim().toLowerCase();
  const customers = useMemo(
    () =>
      allCustomers.filter(
        customer =>
          !normalizedSearch ||
          customer.name.toLowerCase().includes(normalizedSearch) ||
          customer.publicCode?.toLowerCase().includes(normalizedSearch)
      ),
    [allCustomers, normalizedSearch]
  );

  const identityLabel = (customer: NonNullable<typeof selected>) =>
    customer.identityKind === "legacy_name"
      ? text("مجمّع حسب الاسم التاريخي — ليس شخصاً محدداً", "Grouped by historical name — not an identified person")
      : customer.publicCode ? `${text("رمز العميل", "Customer code")}: ${customer.publicCode}` : "";
  const statementTitle = selected
    ? [selected.name, identityLabel(selected)].filter(Boolean).join(" — ") : "";
  const movementResult = movementPages.result(customerLedger.data, Boolean(selected) &&
    (!selected?.statementKey || customerLedger.data?.statementKey === selected.statementKey));
  const ledgerReady = Boolean(selected) && customerLedger.isSuccess && !customerLedger.isFetching &&
    movementResult.valid;
  const exportReady = ledgerReady && movementResult.complete;
  const filteredTxns = ledgerReady ? movementResult.data?.entries || [] : [];
  const transactionLabel = (type: string) =>
    type === "debt_payment"
      ? text("سداد دين", "Debt payment")
      : type === "debt_payment_reversal"
        ? text("عكس دفعة دين", "Debt payment reversal")
        : type === "debt_refund"
          ? text("رد دفعة زائدة", "Overpayment refund")
          : type === "installment_refund"
            ? text("رد دفعة قسط", "Installment refund")
            : type === "installment_payment"
              ? text("سداد قسط", "Installment payment")
              : type === "installment_opened"
                ? text("عقد أقساط", "Installment contract")
                : type === "purchase"
                  ? text("إضافة دين", "Debt added")
                  : type === "return"
                    ? text("تسوية مرتجع", "Return adjustment")
                    : text("تعديل رصيد", "Balance adjustment");
  const transactionAmount = (transaction: any) =>
    Number(transaction.debit || transaction.credit || 0);
  const statementMoney = (amount: number, currency: string) =>
    `${amount.toLocaleString("en-US", currency === "USD" ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {})} ${currency}`;
  const signedTransactionMoney = (transaction: any) =>
    `${transaction.debit > 0 ? "+" : "−"}${statementMoney(transactionAmount(transaction), transaction.currency)}`;

  const exportSummary = (customer: NonNullable<typeof selected>) => [
    { label: uiCopy("إجمالي المشتريات"), value: formatBalance(customer.salesTotal) },
    { label: uiCopy("الكمية الإجمالية"), value: `${customer.units}` },
    { label: uiCopy("الديون المتبقية"), value: formatBalance(customer.openDebt) },
    {
      label: uiCopy("الأقساط المتبقية"),
      value: formatBalance(customer.openInstallments),
    },
  ];

  const handleExportPDF = () => {
    if (!selected || !exportReady) return;
    generatePDF(
      "كشف حساب",
      statementTitle,
      exportSummary(selected),
      [
        "#",
        "النوع",
        "الوصف",
        "الكمية",
        "التاريخ",
        "المبلغ (العملة الأصلية)",
        "الرصيد (العملة الأصلية)",
      ],
      filteredTxns.map((t: any, i: number) => [
        `${i + 1}`,
        transactionLabel(t.type),
        t.description,
        "—",
        formatDate(t.date),
        signedTransactionMoney(t),
        statementMoney(Number(t.runningBalance || 0), t.currency),
      ])
    );
  };

  const handleExportExcel = () => {
    if (!selected || !exportReady) return;
    generateExcel(
      "كشف حساب",
      statementTitle,
      [
        "#",
        "النوع",
        "الوصف",
        "الكمية",
        "التاريخ",
        "المبلغ (العملة الأصلية)",
        "الرصيد (العملة الأصلية)",
      ],
      filteredTxns.map((t: any, i: number) => [
        `${i + 1}`,
        transactionLabel(t.type),
        t.description,
        "—",
        formatDate(t.date),
        signedTransactionMoney(t),
        statementMoney(Number(t.runningBalance || 0), t.currency),
      ])
    );
  };

  return (
    <div className="space-y-4">
      {!profileId && <CounterToolbar
        label={text("البحث في قائمة العملاء", "Search customer directory")}
        className="justify-between"
      >
        <div className="relative flex-1 max-w-lg">
          <Search
            className="absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--counter-muted)]"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={text("بحث عن عميل...", "Search customers…")}
            aria-label={text("بحث عن عميل", "Search customers")}
            className="h-12 ps-12 text-base"
            id="customer-search"
            name="customer-search"
          />
        </div>
        <span className="text-sm text-[var(--counter-muted)]">
          {text(
            "اختر حساباً لعرض الحركات والأرصدة",
            "Choose an account to see entries and balances"
          )}
        </span>
      </CounterToolbar>}
      {profileId && !selected && <p role="status">{directory.isFetching ? text("جارٍ التحميل…", "Loading…") : text("تعذّر فتح حساب الزبون", "Customer account unavailable")}</p>}
      <div className={profileId ? "min-w-0" : "pearl-09-statement-grid"}>
        {!profileId && <div
          className="counter-panel milon-v8-panel pearl-09-directory milon-v8-scroll"
          aria-label={text("قائمة العملاء", "Customer directory")}
          role="region"
          tabIndex={0}
          aria-busy={directory.isLoading || directory.isFetching}
        >
          {directory.isLoading ||
          (directory.isFetching && !directory.isError) ? (
            <OperationalQueryState
              kind="loading"
              compact
              title={text("جاري تحميل العملاء", "Loading customers")}
              description={text(
                "نجمع الفواتير المرحّلة والأرصدة المفتوحة لكل عميل.",
                "Retrieving posted invoices and open balances for each customer."
              )}
            />
          ) : directory.isError ? (
            <OperationalQueryState
              kind="error"
              compact
              title={text(
                "تعذر تحميل قائمة العملاء",
                "Unable to load customers"
              )}
              description={text(
                "لم نعرض قائمة ناقصة أو أرصدة صفرية بدلاً من البيانات الفعلية.",
                "Incomplete accounts and unconfirmed zero balances are not shown."
              )}
              onRetry={() => void directory.refetch()}
            />
          ) : (
            <>
              {customers.map(c => {
                const active = selectedCustomer === statementKey(c);
                const owes =
                  hasBalance(c.openDebt) || hasBalance(c.openInstallments);
                return (
                  <button
                    type="button"
                    key={statementKey(c)}
                    aria-pressed={active}
                    className={`pearl-09-account-row w-full border p-3 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)] ${active ? "border-[var(--counter-navy)] bg-[var(--counter-selected)]" : "border-[var(--counter-grid)] bg-[var(--milon-surface)] hover:bg-[var(--counter-hover)]"}`}
                    onClick={() => setSelectedCustomer(statementKey(c))}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--counter-selected)] text-[var(--counter-navy)]">
                          <User className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-base font-bold text-[var(--counter-text)]">
                            {c.name}
                          </span>
                          {identityLabel(c) && (
                            <span className="block text-sm text-[var(--counter-muted)]">{identityLabel(c)}</span>
                          )}
                          <span className="mt-0.5 block text-sm text-[var(--counter-muted)]">
                            <bdi className="counter-num">{c.invoices}</bdi>{" "}
                            {text("فاتورة ·", "invoices ·")}{" "}
                            <bdi className="counter-num">{c.units}</bdi>{" "}
                            {text("قطعة", "units")}
                          </span>
                        </span>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {hasBalance(c.openDebt) && (
                          <span className="counter-status border border-[var(--counter-danger)] bg-transparent text-[var(--counter-danger)]">
                            {text("دين:", "Debt:")}{" "}
                            <bdi dir="ltr">{formatBalance(c.openDebt)}</bdi>
                          </span>
                        )}
                        {hasBalance(c.openInstallments) && (
                          <span className="counter-status border border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--counter-text)]">
                            {text("أقساط:", "Installments:")}{" "}
                            <bdi dir="ltr">
                              {formatBalance(c.openInstallments)}
                            </bdi>
                          </span>
                        )}
                        {!owes && (
                          <span className="counter-status border border-[var(--counter-success)] bg-transparent text-[var(--counter-success)]">
                            {text("مسدد", "Settled")}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
              {customers.length === 0 && (
                <p className="border border-dashed border-[var(--counter-line)] py-10 text-center text-base text-[var(--counter-muted)]">
                  {allCustomers.length === 0
                    ? text(
                        "لا يوجد عملاء بعد — يظهر العميل هنا بعد أول فاتورة أو دين.",
                        "No customers yet. Accounts appear after their first invoice or debt."
                      )
                    : text(
                        "لا يوجد عميل يطابق البحث.",
                        "No customer matches your search."
                      )}
                </p>
              )}
            </>
          )}
        </div>}

        <div className="lg:col-span-2">
          {selected ? (
            <div className="counter-panel milon-v8-panel overflow-hidden">
              <div className="border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] p-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-[var(--counter-selected)] text-[var(--counter-navy)]">
                      <Receipt className="h-6 w-6" aria-hidden="true" />
                    </span>
                    <div>
                      <h3 className="text-xl font-extrabold text-[var(--counter-text)]">
                        {selected.name}
                      </h3>
                      {identityLabel(selected) && (
                        <p className="mt-0.5 text-sm text-[var(--counter-muted)]">{identityLabel(selected)}</p>
                      )}
                      {selected.identityKind === "profile" && (
                        <p className="mt-0.5 text-sm text-[var(--counter-muted)]">
                          {text("يشمل العقود المرتبطة بهذا الملف وإيصالاتها فقط. تبقى العقود غير المرتبطة ضمن مجموعات الأسماء التاريخية.", "Includes only contracts linked to this profile and their receipts. Unlinked historical contracts remain in historical-name groups.")}
                        </p>
                      )}
                      <p className="mt-0.5 text-sm text-[var(--counter-muted)]">
                        {text("كشف حساب العميل", "Customer statement")}
                        {selected.lastSaleDate ? (
                          <>
                            {" "}
                            {text("· آخر فاتورة", "· Latest invoice")}{" "}
                            <bdi className="counter-num">
                              {selected.lastSaleDate}
                            </bdi>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      onClick={handleExportPDF}
                      disabled={!exportReady}
                      className="counter-action-secondary h-12 gap-2 px-4"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      {text("طباعة / حفظ PDF", "Print / save PDF")}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleExportExcel}
                      disabled={!exportReady}
                      className="counter-action-secondary h-12 gap-2 px-4"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      {text("تصدير CSV (Excel)", "Export CSV (Excel)")}
                    </Button>
                  </div>
                </div>
              </div>
              <div className="space-y-2 border-b border-[var(--counter-grid)] px-4 py-3 text-sm milon-v8-muted">
                <p>
                  {text(
                    "ملخص الحساب العام — لا يتغير بفلترة الحركات بالتاريخ. العملتان مستقلتان، وسجل الذمم أدناه بالدينار العراقي (IQD).",
                    "Overall account summary — date filters apply to entries, not this summary. Currencies remain separate; the receivables register below is in IQD."
                  )}
                </p>
                <p>
                  {text(
                    "نطاق الملف: حركات الذمم المحمّلة ضمن الفترة المختارة، مع علامة اتجاه المبلغ (+ زيادة الرصيد، − خفضه). القالب الحالي لا يضم المرجع. عناوين المستند عربية.",
                    "File scope: loaded receivables entries within the selected period, with signed amounts (+ increases the balance, − reduces it). The current template omits the reference. Document headings are in Arabic."
                  )}
                </p>
              </div>
              <div
                className="counter-summary grid grid-cols-2 gap-0 rounded-none border-x-0 border-t-0 p-0"
                aria-label={text(
                  "ملخص حساب العميل",
                  "Customer account summary"
                )}
              >
                <div className="min-w-0 border-b border-s border-[var(--counter-grid)] px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("المشتريات", "Purchases")}
                  </p>
                  <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-text)]">
                    {formatBalance(selected.salesTotal)}
                  </p>
                  <p className="mt-1 text-xs text-[var(--counter-muted)]">
                    <bdi className="counter-num">{selected.invoices}</bdi>{" "}
                    {text("فاتورة مرحّلة", "posted invoices")}
                  </p>
                </div>
                <div className="min-w-0 border-b border-[var(--counter-grid)] px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("الكمية", "Quantity")}
                  </p>
                  <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-text)]">
                    {selected.units}
                  </p>
                  <p className="mt-1 text-xs text-[var(--counter-muted)]">
                    {text("قطعة بعد المرتجعات", "units after returns")}
                  </p>
                </div>
                <div className="min-w-0 border-s border-[var(--counter-grid)] px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("الديون المتبقية", "Remaining debts")}
                  </p>
                  <p
                    className={`counter-num mt-1 text-lg font-extrabold ${hasBalance(selected.openDebt) ? "text-[var(--counter-danger)]" : "text-[var(--counter-text)]"}`}
                  >
                    {formatBalance(selected.openDebt)}
                  </p>
                </div>
                <div className="min-w-0 px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("الأقساط المتبقية", "Remaining installments")}
                  </p>
                  <p
                    className={`counter-num mt-1 text-lg font-extrabold ${hasBalance(selected.openInstallments) ? "text-[var(--counter-warning, #815800)]" : "text-[var(--counter-text)]"}`}
                  >
                    {formatBalance(selected.openInstallments)}
                  </p>
                </div>
              </div>
              <div className="px-4 pt-4">
                <DateRangeBar
                  from={dateFrom}
                  to={dateTo}
                  onFromChange={setDateFrom}
                  onToChange={setDateTo}
                  onClear={() => {
                    setDateFrom("");
                    setDateTo("");
                  }}
                />
              </div>
              <div className="mt-4 px-4 pb-4">
                <h4 className="mb-3 text-base font-extrabold text-[var(--counter-text)]">
                  {text("سجل حركات الذمم", "Receivables entries")}
                  {ledgerReady ? (
                    <>
                      {" "}
                      (<bdi className="counter-num">{filteredTxns.length}</bdi>)
                    </>
                  ) : null}
                </h4>
                {ledgerReady && !movementResult.complete && <div role="status" className="p-3">
                  <p>{text("الكشف غير مكتمل؛ الأرصدة لكل الفترة والتصدير متوقف. الصفحات قراءات مستقلة.", "Statement incomplete; balances cover the period and export is disabled. Pages are independent reads.")}</p>
                  {customerLedger.data?.paging.nextPage != null && <Button onClick={() => movementPages.next(customerLedger.data!)}>{text("تحميل الصفحة التالية من الحركات", "Load next movement page")}</Button>}
                </div>}
                {!!customerLedger.data && !movementResult.valid && !customerLedger.isFetching && <div role="alert">{text("تغير الكشف؛ أعد تحميله قبل التصدير.", "Statement changed; restart before export.")}<Button onClick={() => { movementPages.restart(); void customerLedger.refetch(); }}>{text("إعادة التحميل", "Restart")}</Button></div>}
                {customerLedger.isError ? (
                  <OperationalQueryState
                    kind="error"
                    compact
                    title={text(
                      "تعذر تحميل حركات العميل",
                      "Unable to load customer entries"
                    )}
                    description={text(
                      "لم نعرض رصيداً جارياً قديماً أو ناقصاً.",
                      "Stale or incomplete running balances are not displayed."
                    )}
                    onRetry={() => void customerLedger.refetch()}
                  />
                ) : !ledgerReady ? (
                  <OperationalQueryState
                    kind="loading"
                    compact
                    title={text("جاري تحميل الحركات", "Loading entries")}
                    description={text(
                      "نحسب الرصيد الجاري لكل حركة من الخادم.",
                      "Running balances are provided by the server."
                    )}
                  />
                ) : (
                  <>
                    <div
                      className="mb-3 flex flex-wrap gap-4"
                      aria-label={text(
                        "أرصدة الكشف حسب العملة",
                        "Statement balances by currency"
                      )}
                    >
                      {(["IQD", "USD"] as const).map(currency => {
                        const totals =
                          customerLedger.data?.totalsByCurrency?.[currency];
                        return totals ? (
                          <p
                            key={currency}
                            className="counter-num text-sm font-bold"
                          >
                            {currency}: {text("افتتاحي", "Opening")}{" "}
                            {statementMoney(totals.opening, currency)} ·{" "}
                            {text("ختامي", "Closing")}{" "}
                            {statementMoney(totals.closing, currency)}
                          </p>
                        ) : null;
                      })}
                    </div>
                    {(customerLedger.data?.warnings ?? []).length > 0 ? (
                      <ul
                        className="mb-3 space-y-1 text-sm font-bold text-[var(--counter-warning,#b45309)]"
                        role="status"
                      >
                        {(customerLedger.data?.warnings ?? []).map(warning => (
                          <li key={`${warning.code}-${warning.referenceId}`}>
                            {warning.currency}{" "}
                            {statementMoney(warning.amount, warning.currency)} —{" "}
                            {warning.message}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <div
                      className="counter-table-wrap milon-v8-scroll"
                      role="region"
                      tabIndex={0}
                      aria-label={text(
                        "جدول حركات ذمم العميل",
                        "Customer receivables table"
                      )}
                      aria-describedby="account-statements-scroll-hint"
                    >
                      <table className="w-full min-w-[720px]">
                        <caption className="sr-only">
                          {text(
                            "حركات ذمم العميل ضمن الفترة المختارة — كل صف بعملته الأصلية (IQD أو USD) دون تحويل",
                            "Customer receivables for the selected period — every row in its original currency (IQD or USD), never converted"
                          )}
                        </caption>
                        <thead>
                          <tr className="bg-[var(--counter-bar)]">
                            <th
                              scope="col"
                              className="px-4 py-3 text-start text-sm font-extrabold text-[var(--counter-text)]"
                            >
                              #
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-start text-sm font-extrabold text-[var(--counter-text)]"
                            >
                              {text("النوع", "Type")}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-start text-sm font-extrabold text-[var(--counter-text)]"
                            >
                              {text("الوصف", "Description")}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-start text-sm font-extrabold text-[var(--counter-text)]"
                            >
                              {text("المرجع", "Reference")}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-start text-sm font-extrabold text-[var(--counter-text)]"
                            >
                              {text("التاريخ", "Date")}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-start text-sm font-extrabold text-[var(--counter-text)]"
                            >
                              {text("المبلغ", "Amount")}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-start text-sm font-extrabold text-[var(--counter-text)]"
                            >
                              {text("الرصيد", "Balance")}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredTxns.map((txn, i) => {
                            const runningBalance = txn.runningBalance || 0;
                            const amount = transactionAmount(txn);
                            const increasesBalance = txn.debit > 0;
                            return (
                              <tr
                                key={txn.id ?? i}
                                className="border-t border-[var(--counter-grid)] hover:bg-[var(--counter-hover)]"
                              >
                                <td className="counter-num whitespace-nowrap px-4 py-3 text-sm text-[var(--counter-muted)]">
                                  {i + 1}
                                </td>
                                <td className="px-4 py-3">
                                  <div className="flex items-center gap-2">
                                    {increasesBalance ? (
                                      <ArrowUpCircle
                                        className="h-5 w-5 text-[var(--counter-danger)]"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <ArrowDownCircle
                                        className="h-5 w-5 text-[var(--counter-success)]"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="text-sm font-bold">
                                      {transactionLabel(txn.type)}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-sm text-[var(--counter-text)]">
                                  {txn.description}
                                </td>
                                <td className="counter-num whitespace-nowrap px-4 py-3 text-sm text-[var(--counter-muted)]">
                                  {txn.referenceId?.slice(-10) || "—"}
                                </td>
                                <td className="counter-num whitespace-nowrap px-4 py-3 text-sm text-[var(--counter-muted)]">
                                  {formatDate(txn.date)}
                                </td>
                                <td className="counter-num whitespace-nowrap px-4 py-3 text-base font-bold text-[var(--counter-text)]">
                                  {increasesBalance ? "+" : "−"}
                                  {statementMoney(amount, txn.currency)}
                                </td>
                                <td
                                  className={`counter-num whitespace-nowrap px-4 py-3 text-base font-extrabold ${runningBalance >= 0 ? "text-[var(--counter-text)]" : "text-[var(--counter-danger)]"}`}
                                >
                                  {statementMoney(runningBalance, txn.currency)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      {filteredTxns.length === 0 && (
                        <p className="py-8 text-center text-base text-[var(--counter-muted)]">
                          {dateFrom || dateTo
                            ? text(
                                "لا توجد حركات ذمم في الفترة المحددة.",
                                "No receivables entries in the selected period."
                              )
                            : text(
                                "لا توجد حركات ديون أو أقساط لهذا العميل.",
                                "No debt or installment entries for this customer."
                              )}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="counter-panel flex flex-col items-center justify-center border-dashed py-24 text-[var(--counter-muted)]">
              <Receipt
                className="mb-4 h-12 w-12 opacity-40"
                aria-hidden="true"
              />
              <p className="text-base">
                {text(
                  "اختر عميلاً لعرض كشف حسابه",
                  "Choose a customer to view their statement"
                )}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ===== SUPPLIER STATEMENT =====
function SupplierStatement() {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const movementPages = useStatementPages<inferRouterOutputs<AppRouter>["accounting"]["statements"]["supplier"]>(JSON.stringify([selectedId, dateFrom, dateTo]));

  const suppliersQuery = trpc.suppliers.list.useQuery();
  const suppliers =
    suppliersQuery.isError || suppliersQuery.isFetching
      ? undefined
      : suppliersQuery.data;
  // Entries, reversals and balances come from the same scoped statement.
  const supplierLedger = trpc.accounting.statements.supplier.useQuery(
    {
      supplierId: selectedId || "",
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      page: movementPages.page,
    },
    { enabled: Boolean(selectedId) }
  );

  const filteredSuppliers = (suppliers || []).filter(
    (s: any) => !search || s.name.includes(search)
  );
  const selected = selectedId
    ? (suppliers || []).find((s: any) => s.id === selectedId)
    : null;

  const movementResult = movementPages.result(supplierLedger.data, supplierLedger.data?.supplier?.id === selectedId);
  const ledgerReady = supplierLedger.isSuccess && !supplierLedger.isFetching && movementResult.valid;
  const exportReady = ledgerReady && movementResult.complete;
  const transactions = ledgerReady ? movementResult.data?.entries || [] : [];
  const sumByCurrency = (type: string, field: "debit" | "credit") => {
    const totals = { IQD: 0, USD: 0 };
    for (const transaction of transactions as any[]) {
      if (transaction.type !== type) continue;
      const currency = transaction.currency === "USD" ? "USD" : "IQD";
      totals[currency] =
        Math.round((totals[currency] + Number(transaction[field] || 0)) * 100) /
        100;
    }
    return totals;
  };
  const totalPurchases = sumByCurrency("purchase", "debit");
  const totalPaid = sumByCurrency("payment", "credit");
  const totalReversed = sumByCurrency("payment_reversal", "debit");
  const periodTotals = supplierLedger.data?.periodTotalsByCurrency;
  if (periodTotals) for (const currency of ["IQD", "USD"] as const) {
    totalPurchases[currency] = periodTotals[currency].purchases;
    totalPaid[currency] = periodTotals[currency].payments;
    totalReversed[currency] = periodTotals[currency].reversals;
  }
  const totalQuantity = periodTotals ? periodTotals.IQD.purchaseQuantity + periodTotals.USD.purchaseQuantity : transactions
    .filter((transaction: any) => transaction.type === "purchase")
    .reduce(
      (sum: number, transaction: any) =>
        sum + Number(transaction.quantity || 0),
      0
    );
  const emptyTotals = { opening: 0, closing: 0, current: 0 };
  const balances = {
    IQD: supplierLedger.data?.totalsByCurrency?.IQD ?? emptyTotals,
    USD: supplierLedger.data?.totalsByCurrency?.USD ?? emptyTotals,
  };
  const supplierMoney = (amount: number, currency: string) =>
    `${amount.toLocaleString("en-US", currency === "USD" ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {})} ${currency}`;
  // Original-currency amounts only; IQD and USD are never added or converted.
  const pairLabel = (totals: { IQD: number; USD: number }) =>
    totals.USD !== 0 && totals.IQD !== 0
      ? `${supplierMoney(totals.IQD, "IQD")} · ${supplierMoney(totals.USD, "USD")}`
      : totals.USD !== 0
        ? supplierMoney(totals.USD, "USD")
        : supplierMoney(totals.IQD, "IQD");
  const hasOwed = balances.IQD.closing > 0 || balances.USD.closing > 0;
  const typeLabelAr = (type: string) =>
    type === "purchase"
      ? "مشتريات"
      : type === "purchase_correction"
        ? "تصحيح شراء"
      : type === "payment_reversal"
        ? "عكس دفعة"
        : "دفعة";
  const handleExportPDF = () => {
    if (!selected || !exportReady) return;
    generatePDF(
      "كشف حساب",
      (selected as any).name,
      [
        {
          label: uiCopy("إجمالي المشتريات"),
          value: pairLabel(totalPurchases),
        },
        { label: uiCopy("الكمية"), value: `${totalQuantity}` },
        {
          label: uiCopy("إجمالي المدفوع"),
          value: pairLabel(totalPaid),
          color: "#16a34a",
        },
        {
          label: uiCopy("عكس الدفعات"),
          value: pairLabel(totalReversed),
        },
        {
          label: uiCopy("الرصيد المتبقي"),
          value: pairLabel({
            IQD: balances.IQD.closing,
            USD: balances.USD.closing,
          }),
          color: hasOwed ? "#dc2626" : "#16a34a",
        },
      ],
      ["#", "النوع", "الوصف", "الكمية", "التاريخ", "المبلغ", "الرصيد"],
      transactions.map((t, i) => {
        const amount = Number(t.debit || t.credit || 0);
        return [
          `${i + 1}`,
          typeLabelAr(t.type),
          t.description,
          t.quantity > 0 ? `${t.quantity}` : "—",
          t.date,
          supplierMoney(amount, t.currency),
          supplierMoney(Number(t.runningBalance || 0), t.currency),
        ];
      })
    );
  };

  const handleExportExcel = () => {
    if (!selected || !exportReady) return;
    generateExcel(
      "كشف حساب",
      (selected as any).name,
      [
        "#",
        "النوع",
        "الوصف",
        "الكمية",
        "التاريخ",
        "المبلغ",
        "العملة",
        "الرصيد",
      ],
      transactions.map((t, i) => {
        return [
          `${i + 1}`,
          typeLabelAr(t.type),
          t.description,
          t.quantity > 0 ? `${t.quantity}` : "—",
          t.date,
          `${Number(t.debit || t.credit || 0)}`,
          t.currency,
          `${Number(t.runningBalance || 0)}`,
        ];
      })
    );
  };

  return (
    <div className="space-y-4">
      <CounterToolbar
        label={text("البحث في قائمة الموردين", "Search supplier directory")}
        className="justify-between"
      >
        <div className="relative w-full max-w-lg">
          <Search
            className="absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--counter-muted)]"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={text("بحث عن مورد...", "Search suppliers…")}
            aria-label={text("بحث عن مورد", "Search suppliers")}
            className="h-12 ps-12 text-base"
            id="supplier-search"
            name="supplier-search"
          />
        </div>
        <span className="text-sm text-[var(--counter-muted)]">
          {text(
            "اختر مورداً لعرض المشتريات والمدفوعات",
            "Choose a supplier to view purchases and payments"
          )}
        </span>
      </CounterToolbar>
      <div className="pearl-09-statement-grid">
        <div
          className="counter-panel milon-v8-panel pearl-09-directory milon-v8-scroll"
          role="region"
          tabIndex={0}
          aria-label={text("قائمة الموردين", "Supplier directory")}
        >
          {suppliersQuery.isLoading ||
          suppliersQuery.isFetching ||
          suppliersQuery.isError ? (
            <StatementQueryFeedback query={suppliersQuery} directory />
          ) : null}
          {filteredSuppliers.map((s: any) => (
            <button
              type="button"
              key={s.id}
              aria-pressed={selectedId === s.id}
              className={`pearl-09-account-row w-full border p-3 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)] ${selectedId === s.id ? "border-[var(--counter-navy)] bg-[var(--counter-selected)]" : "border-[var(--counter-grid)] bg-[var(--milon-surface)] hover:bg-[var(--counter-hover)]"}`}
              onClick={() => setSelectedId(s.id)}
            >
              <div className="flex items-center justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--milon-hover)] text-[var(--counter-success)]">
                    <Building2 className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <span className="break-words text-base font-bold text-[var(--counter-text)]">
                      <bdi>{s.name}</bdi>
                    </span>
                    {s.phone && (
                      <p className="mt-0.5 text-sm text-[var(--counter-muted)]">
                        <bdi dir="ltr">{s.phone}</bdi>
                      </p>
                    )}
                  </div>
                </div>
                <Badge
                  variant={
                    parseFloat(s.balance || 0) > 0 ? "destructive" : "outline"
                  }
                  className="counter-status rounded-lg px-2 py-1"
                >
                  {text("الرصيد:", "Balance:")}{" "}
                  <bdi dir="ltr" className="counter-num">
                    {parseFloat(s.balance || 0).toLocaleString("en-US")} IQD
                  </bdi>
                </Badge>
              </div>
            </button>
          ))}
          {!suppliersQuery.isLoading &&
            !suppliersQuery.isFetching &&
            !suppliersQuery.isError &&
            filteredSuppliers.length === 0 && (
              <p className="py-12 text-center text-base text-[var(--counter-muted)]">
                {(suppliers || []).length === 0
                  ? text("لا يوجد موردين", "No suppliers")
                  : text(
                      "لا يوجد مورد يطابق البحث.",
                      "No supplier matches your search."
                    )}
              </p>
            )}
        </div>

        <div className="lg:col-span-2">
          {selected ? (
            !ledgerReady ? (
              <><StatementQueryFeedback query={supplierLedger} />{!!supplierLedger.data && !movementResult.valid && <Button onClick={() => { movementPages.restart(); void supplierLedger.refetch(); }}>{text("تغير الكشف؛ إعادة التحميل", "Statement changed; restart")}</Button>}</>
            ) : (
              <div className="counter-panel milon-v8-panel overflow-hidden">
                {!movementResult.complete && <div role="status" className="p-3">
                  <p>{text("الكشف غير مكتمل؛ المجاميع لكل الفترة والتصدير متوقف. الصفحات قراءات مستقلة.", "Statement incomplete; totals cover the period and export is disabled. Pages are independent reads.")}</p>
                  {supplierLedger.data?.paging.nextPage != null && <Button onClick={() => movementPages.next(supplierLedger.data!)}>{text("تحميل الصفحة التالية من الحركات", "Load next movement page")}</Button>}
                </div>}

                <div className="border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] p-4">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-4">
                      <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-[var(--milon-hover)] text-[var(--counter-success)]">
                        <Building2 className="h-6 w-6" aria-hidden="true" />
                      </div>
                      <div>
                        <h3 className="text-xl font-extrabold text-[var(--counter-text)]">
                          {text("كشف حساب المورد", "Supplier statement")}
                        </h3>
                        <p className="mt-0.5 text-sm text-[var(--counter-muted)]">
                          {(selected as any).name}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        onClick={handleExportPDF}
                        disabled={!exportReady}
                        className="counter-action-secondary h-12 gap-2 px-4"
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        {text("طباعة / حفظ PDF", "Print / save PDF")}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={handleExportExcel}
                        disabled={!exportReady}
                        className="counter-action-secondary h-12 gap-2 px-4"
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        {text("تصدير CSV (Excel)", "Export CSV (Excel)")}
                      </Button>
                    </div>
                  </div>
                </div>
                <div className="space-y-2 border-b border-[var(--counter-grid)] px-4 py-3 text-sm milon-v8-muted">
                  <p>
                    {text(
                      "المشتريات والكمية والمدفوعات من حركات الفترة المختارة؛ الرصيد المتبقي هو الرصيد الختامي الذي يقدمه الخادم (IQD).",
                      "Purchases, quantity and payments reflect entries in the selected period; the remaining balance is the server-provided closing balance per currency."
                    )}
                  </p>
                  <p>
                    {text(
                      "نطاق الملف: حركات المورد المحمّلة ضمن الفترة المختارة. عناوين المستند عربية.",
                      "File scope: loaded supplier entries within the selected period. Document headings are in Arabic."
                    )}
                  </p>
                </div>
                <div className="counter-summary grid grid-cols-2 gap-0 rounded-none border-x-0 border-t-0 p-0 md:grid-cols-4">
                  <div className="min-w-0 border-b border-s border-[var(--counter-grid)] px-4 py-3">
                    <p className="text-sm font-bold text-[var(--counter-muted)]">
                      {text("إجمالي المشتريات", "Total purchases")}
                    </p>
                    <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-text)]">
                      {pairLabel(totalPurchases)}
                    </p>
                  </div>
                  <div className="min-w-0 border-b border-s border-[var(--counter-grid)] px-4 py-3">
                    <p className="text-sm font-bold text-[var(--counter-muted)]">
                      {text("الكمية", "Quantity")}
                    </p>
                    <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-text)]">
                      {totalQuantity}
                    </p>
                    <p className="mt-1 text-xs text-[var(--counter-muted)]">
                      {text("عنصر", "items")}
                    </p>
                  </div>
                  <div className="min-w-0 border-b border-s border-[var(--counter-grid)] px-4 py-3">
                    <p className="text-sm font-bold text-[var(--counter-muted)]">
                      {text("إجمالي المدفوع", "Total paid")}
                    </p>
                    <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-success)]">
                      {pairLabel(totalPaid)}
                    </p>
                  </div>
                  <div className="min-w-0 border-b border-[var(--counter-grid)] px-4 py-3">
                    <p className="text-sm font-bold text-[var(--counter-muted)]">
                      {text("الرصيد المتبقي", "Remaining balance")}
                    </p>
                    <p
                      className={`counter-num mt-1 text-lg font-extrabold ${hasOwed ? "text-[var(--counter-danger)]" : "text-[var(--counter-success)]"}`}
                    >
                      {pairLabel({
                        IQD: balances.IQD.closing,
                        USD: balances.USD.closing,
                      })}
                    </p>
                  </div>
                </div>
                <div className="px-4 pt-4">
                  <DateRangeBar
                    from={dateFrom}
                    to={dateTo}
                    onFromChange={setDateFrom}
                    onToChange={setDateTo}
                    onClear={() => {
                      setDateFrom("");
                      setDateTo("");
                    }}
                  />
                </div>
                <div className="mt-4 px-4 pb-4">
                  <h4 className="mb-3 text-base font-extrabold text-[var(--counter-text)]">
                    {text("سجل الحركات (", "Entries (")}
                    <bdi className="counter-num">{transactions.length}</bdi>)
                  </h4>
                  <div
                    className="counter-table-wrap milon-v8-scroll"
                    role="region"
                    tabIndex={0}
                    aria-label={text(
                      "جدول حركات المورد",
                      "Supplier entries table"
                    )}
                    aria-describedby="account-statements-scroll-hint"
                  >
                    <table className="w-full min-w-[720px]">
                      <caption className="sr-only">
                        {text(
                          "حركات المورد ضمن الفترة المختارة — كل صف بعملته الأصلية (IQD أو USD) دون تحويل",
                          "Supplier entries for the selected period — every row in its original currency (IQD or USD), never converted"
                        )}
                      </caption>
                      <thead>
                        <tr className="bg-[var(--counter-bar)]">
                          <th
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold"
                          >
                            #
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold"
                          >
                            {text("النوع", "Type")}
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold"
                          >
                            {text("الوصف", "Description")}
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold"
                          >
                            {text("الكمية", "Quantity")}
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold"
                          >
                            {text("التاريخ", "Date")}
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold"
                          >
                            {text("المبلغ", "Amount")}
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold"
                          >
                            {text("الرصيد", "Balance")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {transactions.map((txn, i) => {
                          const runningBalance = txn.runningBalance || 0;
                          const amount = Number(txn.debit || txn.credit || 0);
                          return (
                            <tr
                              key={i}
                              className="border-t border-[var(--counter-grid)] hover:bg-[var(--counter-hover)]"
                            >
                              <td className="counter-num whitespace-nowrap px-4 py-3 text-sm text-[var(--counter-muted)]">
                                {i + 1}
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2">
                                  {txn.type === "payment" ? (
                                    <ArrowDownCircle
                                      className="h-5 w-5 text-[var(--counter-success)]"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <ArrowUpCircle
                                      className="h-5 w-5 text-[var(--counter-danger)]"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className="text-sm font-bold">
                                    {txn.type === "purchase"
                                      ? text("مشتريات", "Purchases")
                                      : txn.type === "purchase_correction"
                                        ? text("تصحيح شراء", "Purchase correction")
                                      : txn.type === "payment_reversal"
                                        ? text("عكس دفعة", "Payment reversal")
                                        : text("دفعة", "Payment")}
                                  </span>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-sm text-[var(--counter-text)]">
                                {txn.description}
                              </td>
                              <td className="counter-num whitespace-nowrap px-4 py-3 text-sm font-bold">
                                {txn.quantity > 0 ? txn.quantity : "—"}
                              </td>
                              <td className="counter-num whitespace-nowrap px-4 py-3 text-sm text-[var(--counter-muted)]">
                                {txn.date}
                              </td>
                              <td
                                className={`counter-num whitespace-nowrap px-4 py-3 text-base font-extrabold ${txn.type === "payment" ? "text-[var(--counter-success)]" : "text-[var(--counter-danger)]"}`}
                              >
                                {supplierMoney(amount, txn.currency)}
                              </td>
                              <td
                                className={`counter-num whitespace-nowrap px-4 py-3 text-base font-extrabold ${runningBalance >= 0 ? "text-[var(--counter-danger)]" : "text-[var(--counter-success)]"}`}
                              >
                                {supplierMoney(runningBalance, txn.currency)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {transactions.length === 0 && (
                      <p className="py-8 text-center text-base text-[var(--counter-muted)]">
                        {text("لا توجد حركات", "No entries")}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )
          ) : (
            <div className="counter-panel flex flex-col items-center justify-center border-dashed py-24 text-[var(--counter-muted)]">
              <Building2
                className="mb-4 h-12 w-12 opacity-40"
                aria-hidden="true"
              />
              <p className="text-base">
                {text(
                  "اختر مورداً لعرض كشف حسابه",
                  "Choose a supplier to view their statement"
                )}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ===== DELIVERY STATEMENT =====
function DeliveryStatement() {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const companiesQuery = trpc.delivery.listCompanies.useQuery({ includeInactive: true });
  const companies =
    companiesQuery.isError || companiesQuery.isFetching
      ? undefined
      : companiesQuery.data;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const selected = selectedId
    ? (companies || []).find((c: any) => c.id === selectedId)
    : null;
  const transactionsQuery = trpc.delivery.listTransactions.useQuery(
    { companyId: selectedId! },
    { enabled: !!selectedId }
  );
  const ledgerReady =
    transactionsQuery.isSuccess && !transactionsQuery.isFetching;
  const transactions = ledgerReady ? transactionsQuery.data : undefined;

  const filteredTxns = useMemo(() => {
    return (transactions || []).filter((t: any) => {
      const d = new Date(t.createdAt).toISOString().split("T")[0];
      return (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo);
    });
  }, [transactions, dateFrom, dateTo]);

  const totalSettled = filteredTxns
    .filter((t: any) => t.transactionType === "settlement")
    .reduce((s: number, t: any) => s + (t.amountDinar || 0), 0);

  const handleExportPDF = () => {
    if (!selected || !ledgerReady) return;
    generatePDF(
      "كشف حساب",
      selected.name,
      [
        {
          label: uiCopy("إجمالي التوصيلات"),
          value: `${selected.totalDeliveries || 0}`,
        },
        {
          label: uiCopy("الرصيد المعلّق"),
          value: `${(selected.pendingBalanceDinar || 0).toLocaleString("en-US")} IQD`,
          color: "#ea580c",
        },
        {
          label: uiCopy("إجمالي المسوّى"),
          value: `${totalSettled.toLocaleString("en-US")} IQD`,
          color: "#16a34a",
        },
      ],
      ["#", "النوع", "التاريخ", "المبلغ (IQD)"],
      filteredTxns.map((t: any, i: number) => [
        `${i + 1}`,
        t.transactionType === "settlement" ? "تسوية" : "توصيل",
        new Date(t.createdAt).toLocaleDateString("en-GB"),
        `${t.amountDinar?.toLocaleString("en-US") || 0}`,
      ])
    );
  };

  const handleExportExcel = () => {
    if (!selected || !ledgerReady) return;
    generateExcel(
      "كشف حساب",
      selected.name,
      ["#", "النوع", "التاريخ", "المبلغ (IQD)"],
      filteredTxns.map((t: any, i: number) => [
        `${i + 1}`,
        t.transactionType === "settlement" ? "تسوية" : "توصيل",
        new Date(t.createdAt).toLocaleDateString("en-GB"),
        `${t.amountDinar || 0}`,
      ])
    );
  };

  return (
    <div className="pearl-09-statement-grid">
      <div
        className="counter-panel milon-v8-panel pearl-09-directory milon-v8-scroll"
        role="region"
        tabIndex={0}
        aria-label={text("قائمة شركات التوصيل", "Delivery company directory")}
      >
        {companiesQuery.isLoading ||
        companiesQuery.isFetching ||
        companiesQuery.isError ? (
          <StatementQueryFeedback query={companiesQuery} directory />
        ) : null}
        {(companies || []).map((c: any) => (
          <button
            type="button"
            key={c.id}
            aria-pressed={selectedId === c.id}
            className={`pearl-09-account-row w-full border p-3 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)] ${selectedId === c.id ? "border-[var(--counter-navy)] bg-[var(--counter-selected)]" : "border-[var(--counter-grid)] bg-[var(--milon-surface)] hover:bg-[var(--counter-hover)]"}`}
            onClick={() => setSelectedId(c.id)}
          >
            <div className="flex items-center justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--milon-hover)] text-[var(--counter-warning, #815800)]">
                  <Truck className="h-5 w-5" aria-hidden="true" />
                </div>
                <span className="min-w-0 break-words text-base font-bold text-[var(--counter-text)]">
                  <bdi>{c.name}</bdi>
                </span>
              </div>
              <Badge
                variant={c.pendingBalanceDinar > 0 ? "destructive" : "outline"}
                className="counter-status rounded-lg px-2 py-1"
              >
                {text("معلّق:", "Pending:")}{" "}
                <bdi dir="ltr" className="counter-num">
                  {c.pendingBalanceDinar?.toLocaleString("en-US") || 0} IQD
                </bdi>
                {(c.pendingBalanceDinar || 0) < 0 && (
                  <span className="ms-1 text-xs">
                    {text("(رصيد دائن للشركة)", "(company credit)")}
                  </span>
                )}
              </Badge>
            </div>
          </button>
        ))}
        {!companiesQuery.isLoading &&
          !companiesQuery.isFetching &&
          !companiesQuery.isError &&
          (!companies || companies.length === 0) && (
            <p className="py-12 text-center text-base text-[var(--counter-muted)]">
              {text("لا توجد شركات توصيل", "No delivery companies")}
            </p>
          )}
      </div>
      <div className="lg:col-span-2">
        {selected ? (
          !ledgerReady ? (
            <StatementQueryFeedback query={transactionsQuery} />
          ) : (
            <div className="counter-panel milon-v8-panel overflow-hidden">
              <div className="border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] p-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-[var(--milon-hover)] text-[var(--counter-warning, #815800)]">
                      <Truck className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-xl font-extrabold text-[var(--counter-text)]">
                        {text("كشف حساب التوصيل", "Delivery statement")}
                      </h3>
                      <p className="mt-0.5 text-sm text-[var(--counter-muted)]">
                        {selected.name}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      onClick={handleExportPDF}
                      disabled={!ledgerReady}
                      className="counter-action-secondary h-12 gap-2 px-4"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      {text("طباعة / حفظ PDF", "Print / save PDF")}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleExportExcel}
                      disabled={!ledgerReady}
                      className="counter-action-secondary h-12 gap-2 px-4"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      {text("تصدير CSV (Excel)", "Export CSV (Excel)")}
                    </Button>
                  </div>
                </div>
              </div>
              <div className="space-y-2 border-b border-[var(--counter-grid)] px-4 py-3 text-sm milon-v8-muted">
                <p>
                  {text(
                    "التوصيلات والمعلّق من ملخص الشركة العام؛ المسوّى من حركات الفترة المختارة فقط (IQD).",
                    "Deliveries and pending amounts come from the overall company summary; settled amounts reflect only entries in the selected period (IQD)."
                  )}
                </p>
                <p>
                  {text(
                    "نطاق الملف: حركات التوصيل والتسوية المحمّلة ضمن الفترة المختارة. عناوين المستند عربية.",
                    "File scope: loaded delivery and settlement entries within the selected period. Document headings are in Arabic."
                  )}
                </p>
              </div>
              <div className="counter-summary grid grid-cols-3 gap-0 rounded-none border-x-0 border-t-0 p-0">
                <div className="min-w-0 border-s border-[var(--counter-grid)] px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("التوصيلات", "Deliveries")}
                  </p>
                  <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-text)]">
                    {selected.totalDeliveries || 0}
                  </p>
                </div>
                <div className="min-w-0 border-s border-[var(--counter-grid)] px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("المعلّق", "Pending")}
                  </p>
                  <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-warning, #815800)]">
                    {(selected.pendingBalanceDinar || 0).toLocaleString(
                      "en-US"
                    )}{" "}
                    IQD
                  </p>
                </div>
                <div className="min-w-0 px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("المسوّى", "Settled")}
                  </p>
                  <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-success)]">
                    {totalSettled.toLocaleString("en-US")} IQD
                  </p>
                </div>
              </div>
              <div className="px-4 pt-4">
                <DateRangeBar
                  from={dateFrom}
                  to={dateTo}
                  onFromChange={setDateFrom}
                  onToChange={setDateTo}
                  onClear={() => {
                    setDateFrom("");
                    setDateTo("");
                  }}
                />
              </div>
              <div className="mt-4 px-4 pb-4">
                <h4 className="mb-3 text-base font-extrabold text-[var(--counter-text)]">
                  {text("سجل الحركات (", "Entries (")}
                  <bdi className="counter-num">{filteredTxns.length}</bdi>)
                </h4>
                <div
                  className="counter-table-wrap milon-v8-scroll"
                  role="region"
                  tabIndex={0}
                  aria-label={text(
                    "جدول حركات التوصيل",
                    "Delivery entries table"
                  )}
                  aria-describedby="account-statements-scroll-hint"
                >
                  <table className="w-full min-w-[480px]">
                    <caption className="sr-only">
                      {text(
                        "حركات التوصيل والتسوية ضمن الفترة المختارة — المبالغ بالدينار العراقي (IQD)",
                        "Delivery and settlement entries for the selected period — amounts in IQD"
                      )}
                    </caption>
                    <thead>
                      <tr className="bg-[var(--counter-bar)]">
                        <th
                          scope="col"
                          className="px-4 py-3 text-start text-sm font-extrabold"
                        >
                          #
                        </th>
                        <th
                          scope="col"
                          className="px-4 py-3 text-start text-sm font-extrabold"
                        >
                          {text("النوع", "Type")}
                        </th>
                        <th
                          scope="col"
                          className="px-4 py-3 text-start text-sm font-extrabold"
                        >
                          {text("التاريخ", "Date")}
                        </th>
                        <th
                          scope="col"
                          className="px-4 py-3 text-start text-sm font-extrabold"
                        >
                          {text("المبلغ", "Amount")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTxns.map((txn: any, i: number) => (
                        <tr
                          key={txn.id}
                          className="border-t border-[var(--counter-grid)] hover:bg-[var(--counter-hover)]"
                        >
                          <td className="counter-num whitespace-nowrap px-4 py-3 text-sm text-[var(--counter-muted)]">
                            {i + 1}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              {txn.transactionType === "settlement" ? (
                                <ArrowDownCircle
                                  className="h-5 w-5 text-[var(--counter-success)]"
                                  aria-hidden="true"
                                />
                              ) : (
                                <ArrowUpCircle
                                  className="h-5 w-5 text-[var(--counter-warning, #815800)]"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="text-sm font-bold">
                                {txn.transactionType === "settlement"
                                  ? text("تسوية", "Settlement")
                                  : text("توصيل", "Delivery")}
                              </span>
                            </div>
                          </td>
                          <td className="counter-num whitespace-nowrap px-4 py-3 text-sm text-[var(--counter-muted)]">
                            {new Date(txn.createdAt).toLocaleDateString(
                              "en-GB"
                            )}
                          </td>
                          <td
                            className={`counter-num whitespace-nowrap px-4 py-3 text-base font-extrabold ${txn.transactionType === "settlement" ? "text-[var(--counter-success)]" : "text-[var(--counter-warning, #815800)]"}`}
                          >
                            {txn.amountDinar?.toLocaleString("en-US") || 0} IQD
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {filteredTxns.length === 0 && (
                    <p className="py-8 text-center text-base text-[var(--counter-muted)]">
                      {text("لا توجد حركات", "No entries")}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )
        ) : (
          <div className="counter-panel flex flex-col items-center justify-center border-dashed py-24 text-[var(--counter-muted)]">
            <Truck className="mb-4 h-12 w-12 opacity-40" aria-hidden="true" />
            <p className="text-base">
              {text(
                "اختر شركة توصيل لعرض كشف حسابها",
                "Choose a delivery company to view its statement"
              )}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// ===== EMPLOYEE STATEMENT =====
function EmployeeStatement() {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const employeesQuery = trpc.hr.employees.list.useQuery();
  const employees =
    employeesQuery.isError || employeesQuery.isFetching
      ? undefined
      : employeesQuery.data;
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selected = selectedId
    ? (employees || []).find((e: any) => e.id === selectedId)
    : null;
  const now = new Date();
  const payrollQuery = trpc.hr.payroll.list.useQuery(
    { month: now.getMonth() + 1, year: now.getFullYear(), status: "all" },
    { enabled: !!selectedId }
  );
  const advancesQuery = trpc.hr.advances.list.useQuery(
    { status: "all" } as any,
    { enabled: !!selectedId }
  );
  const rewardsQuery = trpc.hr.rewardsPenalties.list.useQuery(
    undefined as any,
    { enabled: !!selectedId }
  );

  const ledgerReady =
    payrollQuery.isSuccess &&
    advancesQuery.isSuccess &&
    rewardsQuery.isSuccess &&
    !payrollQuery.isFetching &&
    !advancesQuery.isFetching &&
    !rewardsQuery.isFetching;
  const payroll = ledgerReady ? payrollQuery.data : undefined;
  const advances = ledgerReady ? advancesQuery.data : undefined;
  const rewards = ledgerReady ? rewardsQuery.data : undefined;
  const employeeStatementQuery = {
    isLoading:
      payrollQuery.isLoading ||
      advancesQuery.isLoading ||
      rewardsQuery.isLoading,
    isFetching:
      payrollQuery.isFetching ||
      advancesQuery.isFetching ||
      rewardsQuery.isFetching,
    isError:
      payrollQuery.isError || advancesQuery.isError || rewardsQuery.isError,
    refetch: () =>
      Promise.all([
        payrollQuery.refetch(),
        advancesQuery.refetch(),
        rewardsQuery.refetch(),
      ]),
  };

  const empPayroll = (payroll || []).filter(
    (p: any) => p.employeeId === selectedId
  );
  const empAdvances = (advances || []).filter(
    (a: any) => a.employeeId === selectedId
  );
  const empRewards = (rewards || []).filter(
    (r: any) => r.employeeId === selectedId
  );
  const totalSalaries = empPayroll.reduce(
    (s: number, p: any) => s + (p.netSalary || 0),
    0
  );
  const totalAdvances = empAdvances.reduce(
    (s: number, a: any) => s + (parseFloat(a.amount) || 0),
    0
  );
  const totalRewards = empRewards
    .filter((r: any) => r.type === "reward")
    .reduce((s: number, r: any) => s + (r.amount || 0), 0);
  const totalPenalties = empRewards
    .filter((r: any) => r.type === "penalty")
    .reduce((s: number, r: any) => s + (r.amount || 0), 0);

  const handleExportPDF = () => {
    if (!selected || !ledgerReady) return;
    generatePDF(
      "كشف حساب",
      selected.name,
      [
        {
          label: uiCopy("الراتب الأساسي"),
          value: `${(selected.baseSalary || 0).toLocaleString("en-US")} IQD`,
        },
        {
          label: uiCopy("إجمالي الرواتب"),
          value: `${totalSalaries.toLocaleString("en-US")} IQD`,
        },
        {
          label: uiCopy("السلف"),
          value: `${totalAdvances.toLocaleString("en-US")} IQD`,
          color: "#ea580c",
        },
        {
          label: uiCopy("مكافآت / خصومات"),
          value: `${totalRewards.toLocaleString("en-US")} / ${totalPenalties.toLocaleString("en-US")}`,
        },
      ],
      ["الفترة", "الحالة", "المبلغ (IQD)"],
      empPayroll.map((p: any) => [
        `راتب ${p.month}/${p.year}`,
        p.status === "paid" ? "مدفوع" : "معلّق",
        `${(p.netSalary || 0).toLocaleString("en-US")}`,
      ])
    );
  };

  const handleExportExcel = () => {
    if (!selected || !ledgerReady) return;
    generateExcel(
      "كشف حساب",
      selected.name,
      ["الفترة", "الحالة", "المبلغ (IQD)"],
      empPayroll.map((p: any) => [
        `راتب ${p.month}/${p.year}`,
        p.status === "paid" ? "مدفوع" : "معلّق",
        `${p.netSalary || 0}`,
      ])
    );
  };

  return (
    <div className="pearl-09-statement-grid">
      <div
        className="counter-panel milon-v8-panel pearl-09-directory milon-v8-scroll"
        role="region"
        tabIndex={0}
        aria-label={text("قائمة الموظفين", "Employee directory")}
      >
        {employeesQuery.isLoading ||
        employeesQuery.isFetching ||
        employeesQuery.isError ? (
          <StatementQueryFeedback query={employeesQuery} directory />
        ) : null}
        {(employees || []).map((e: any) => (
          <button
            type="button"
            key={e.id}
            aria-pressed={selectedId === e.id}
            className={`pearl-09-account-row w-full border p-3 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)] ${selectedId === e.id ? "border-[var(--counter-navy)] bg-[var(--counter-selected)]" : "border-[var(--counter-grid)] bg-[var(--milon-surface)] hover:bg-[var(--counter-hover)]"}`}
            onClick={() => setSelectedId(e.id)}
          >
            <div className="flex items-center justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--counter-selected)] text-[var(--counter-navy)]">
                  <Users className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <span className="break-words text-base font-bold text-[var(--counter-text)]">
                    <bdi>{e.name}</bdi>
                  </span>
                  <p className="mt-0.5 text-sm text-[var(--counter-muted)]">
                    {e.employmentType === "full_time"
                      ? text("دوام كامل", "Full time")
                      : text("دوام جزئي", "Part time")}
                  </p>
                </div>
              </div>
              <Badge
                variant="outline"
                className="counter-status rounded-lg px-2 py-1"
              >
                {text("راتب أساسي:", "Base salary:")}{" "}
                <bdi dir="ltr" className="counter-num">
                  {(e.baseSalary || 0).toLocaleString("en-US")} IQD
                </bdi>
              </Badge>
            </div>
          </button>
        ))}
        {!employeesQuery.isLoading &&
          !employeesQuery.isFetching &&
          !employeesQuery.isError &&
          (!employees || employees.length === 0) && (
            <p className="py-12 text-center text-base text-[var(--counter-muted)]">
              {text("لا يوجد موظفين", "No employees")}
            </p>
          )}
      </div>
      <div className="lg:col-span-2">
        {selected ? (
          !ledgerReady ? (
            <StatementQueryFeedback query={employeeStatementQuery} />
          ) : (
            <div className="counter-panel milon-v8-panel overflow-hidden">
              <div className="border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] p-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-[var(--counter-selected)] text-[var(--counter-navy)]">
                      <Users className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-xl font-extrabold text-[var(--counter-text)]">
                        {text("كشف حساب الموظف", "Employee statement")}
                      </h3>
                      <p className="mt-0.5 text-sm text-[var(--counter-muted)]">
                        {selected.name}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      onClick={handleExportPDF}
                      disabled={!ledgerReady}
                      className="counter-action-secondary h-12 gap-2 px-4"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      {text("طباعة / حفظ PDF", "Print / save PDF")}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleExportExcel}
                      disabled={!ledgerReady}
                      className="counter-action-secondary h-12 gap-2 px-4"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      {text("تصدير CSV (Excel)", "Export CSV (Excel)")}
                    </Button>
                  </div>
                </div>
              </div>
              <div className="space-y-2 border-b border-[var(--counter-grid)] px-4 py-3 text-sm milon-v8-muted">
                <p>
                  {text(
                    "الرواتب للشهر الحالي:",
                    "Payroll for the current month:"
                  )}{" "}
                  <bdi dir="ltr">
                    {now.getMonth() + 1}/{now.getFullYear()}
                  </bdi>
                  .{" "}
                  {text(
                    "الراتب الأساسي من ملف الموظف؛ السلف والمكافآت والخصومات حسب السجلات المتاحة دون فلتر زمني (IQD).",
                    "Base salary comes from the employee profile; advances, rewards and penalties reflect available records without a date filter (IQD)."
                  )}
                </p>
                <p>
                  {text(
                    "نطاق الملف: صفوف رواتب الشهر الحالي فقط، دون صفوف السلف أو المكافآت أو الخصومات. نسخة PDF تتضمن الملخص المعروض؛ CSV يتضمن صفوف الرواتب فقط. عناوين المستند عربية.",
                    "File scope: current-month payroll rows only, excluding advance, reward and penalty rows. The PDF includes the displayed summary; the CSV contains payroll rows only. Document headings are in Arabic."
                  )}
                </p>
              </div>
              <div className="counter-summary grid grid-cols-2 gap-0 rounded-none border-x-0 border-t-0 p-0 md:grid-cols-4">
                <div className="min-w-0 border-b border-s border-[var(--counter-grid)] px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("الراتب الأساسي", "Base salary")}
                  </p>
                  <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-text)]">
                    {(selected.baseSalary || 0).toLocaleString("en-US")} IQD
                  </p>
                </div>
                <div className="min-w-0 border-b border-s border-[var(--counter-grid)] px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("رواتب الشهر الحالي", "Current-month salaries")}
                  </p>
                  <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-text)]">
                    {totalSalaries.toLocaleString("en-US")} IQD
                  </p>
                </div>
                <div className="min-w-0 border-b border-s border-[var(--counter-grid)] px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("السلف", "Advances")}
                  </p>
                  <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-warning, #815800)]">
                    {totalAdvances.toLocaleString("en-US")} IQD
                  </p>
                </div>
                <div className="min-w-0 border-b border-[var(--counter-grid)] px-4 py-3">
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("مكافآت / خصومات", "Rewards / penalties")}
                  </p>
                  <p className="counter-num mt-1 text-lg font-extrabold text-[var(--counter-text)]">
                    {totalRewards.toLocaleString("en-US")} /{" "}
                    {totalPenalties.toLocaleString("en-US")}
                  </p>
                </div>
              </div>
              <div className="space-y-5 px-4 pb-4 pt-4">
                <div>
                  <h4 className="mb-3 text-base font-extrabold text-[var(--counter-text)]">
                    {text(
                      "سجل رواتب الشهر الحالي",
                      "Current-month payroll register"
                    )}
                  </h4>
                  <div
                    className="counter-table-wrap milon-v8-scroll"
                    role="region"
                    tabIndex={0}
                    aria-label={text(
                      "جدول رواتب الشهر الحالي",
                      "Current-month payroll table"
                    )}
                    aria-describedby="account-statements-scroll-hint"
                  >
                    <table className="w-full min-w-[480px]">
                      <caption className="sr-only">
                        {text(
                          "رواتب الموظف للشهر الحالي — المبالغ بالدينار العراقي (IQD)",
                          "Employee payroll for the current month — amounts in IQD"
                        )}
                      </caption>
                      <thead>
                        <tr className="bg-[var(--counter-bar)]">
                          <th
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold"
                          >
                            {text("الفترة", "Period")}
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold"
                          >
                            {text("الحالة", "Status")}
                          </th>
                          <th
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold"
                          >
                            {text("المبلغ", "Amount")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {empPayroll.map((p: any) => (
                          <tr
                            key={p.id}
                            className="border-t border-[var(--counter-grid)] hover:bg-[var(--counter-hover)]"
                          >
                            <td className="counter-num whitespace-nowrap px-4 py-3 text-sm">
                              {text("راتب", "Salary")} {p.month}/{p.year}
                            </td>
                            <td className="px-4 py-3">
                              <Badge
                                variant={
                                  p.status === "paid" ? "default" : "outline"
                                }
                                className={`counter-status rounded-lg ${p.status === "paid" ? "bg-[var(--counter-success)]" : ""}`}
                              >
                                {p.status === "paid"
                                  ? text("مدفوع", "Paid")
                                  : text("معلّق", "Pending")}
                              </Badge>
                            </td>
                            <td className="counter-num whitespace-nowrap px-4 py-3 text-base font-extrabold text-[var(--counter-text)]">
                              {(p.netSalary || 0).toLocaleString("en-US")} IQD
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {empPayroll.length === 0 && (
                      <p className="py-6 text-center text-sm text-[var(--counter-muted)]">
                        {text("لا توجد رواتب مسجلة", "No payroll entries")}
                      </p>
                    )}
                  </div>
                </div>
                {empAdvances.length > 0 && (
                  <div>
                    <h4 className="mb-3 text-base font-extrabold text-[var(--counter-text)]">
                      {text("السلف", "Advances")}
                    </h4>
                    <div
                      className="counter-table-wrap milon-v8-scroll"
                      role="region"
                      tabIndex={0}
                      aria-label={text(
                        "جدول سلف الموظف",
                        "Employee advances table"
                      )}
                      aria-describedby="account-statements-scroll-hint"
                    >
                      <table className="w-full min-w-[480px]">
                        <caption className="sr-only">
                          {text(
                            "سلف الموظف حسب السجلات المتاحة دون فلتر زمني — المبالغ بالدينار العراقي (IQD)",
                            "Employee advances from available records without a date filter — amounts in IQD"
                          )}
                        </caption>
                        <thead>
                          <tr className="bg-[var(--counter-bar)]">
                            <th
                              scope="col"
                              className="px-4 py-3 text-start text-sm font-extrabold"
                            >
                              {text("السبب", "Reason")}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-start text-sm font-extrabold"
                            >
                              {text("التاريخ", "Date")}
                            </th>
                            <th
                              scope="col"
                              className="px-4 py-3 text-start text-sm font-extrabold"
                            >
                              {text("المبلغ", "Amount")}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {empAdvances.map((a: any) => (
                            <tr
                              key={a.id}
                              className="border-t border-[var(--counter-grid)] hover:bg-[var(--counter-hover)]"
                            >
                              <td className="px-4 py-3 text-sm">
                                {a.reason ||
                                  text("بدون سبب", "No reason provided")}
                              </td>
                              <td className="counter-num whitespace-nowrap px-4 py-3 text-sm text-[var(--counter-muted)]">
                                {a.advanceDate}
                              </td>
                              <td className="counter-num whitespace-nowrap px-4 py-3 text-base font-extrabold text-[var(--counter-warning, #815800)]">
                                {parseFloat(a.amount)?.toLocaleString("en-US")}{" "}
                                IQD
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )
        ) : (
          <div className="counter-panel flex flex-col items-center justify-center border-dashed py-24 text-[var(--counter-muted)]">
            <Users className="mb-4 h-12 w-12 opacity-40" aria-hidden="true" />
            <p className="text-base">
              {text(
                "اختر موظفاً لعرض كشف حسابه",
                "Choose an employee to view their statement"
              )}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// ===== MAIN PAGE =====
export default function AccountStatements() {
  const {locale,isRtl}=useWorkspaceLanguage();
  const {canView,isLoading,isError}=usePermissions();
  const search=useSearch();
  const partyId=new URLSearchParams(search).get('partyStatement');
  const t=words(locale==='ckb'||locale==='en'?locale:'ar');
  const ready=!isLoading&&!isError&&canView('accounting');
  if(!ready)return <ClassicStatements/>;
  return <div data-milon-page="AccountStatements" className="min-w-0" dir={isRtl?'rtl':'ltr'}>
    <CounterPage page="account-statements" className="sh-page milon-v8-page">
      <CounterPageHeader title={t('الحسابات والكشوفات','Accounts & statements','هەژمار و کەشفەکان')} icon={FileText}/>
      <ClaimSourceBoundary lang={locale === "ckb" || locale === "en" ? locale : "ar"}>{partyId&&/^[A-Za-z0-9_-]{1,64}$/.test(partyId)?<><a href="/account-statements">{t('العودة إلى الحسابات','Back to accounts','گەڕانەوە بۆ هەژمارەکان')}</a><PartyFinancialPanel key={partyId} normal partyId={partyId}/></>:<Hub/>}</ClaimSourceBoundary>
    </CounterPage></div>;
}
export function ClassicStatements() {
  const { text, isRtl } = useWorkspaceLanguage();
  const { canView, isLoading, isError, refetch } = usePermissions();
  const search = useSearch();
  const [, navigate] = useLocation();
  // These branches use domain directory/payroll reads in addition to accounting.
  const canSuppliers = canView("suppliers") && canView("purchases");
  const canDelivery = canView("sales");
  const canEmployees = ["hrEmployees", "hrPayroll", "hrAdvances", "hrRewards"].every(canView);
  const allowedTabs = canView("accounting")
    ? ["customers", ...(canSuppliers ? ["suppliers"] : []), ...(canDelivery ? ["delivery"] : []), ...(canEmployees ? ["employees"] : [])]
    : [];
  const requestedTab = new URLSearchParams(search).get("tab");
  const activeTab = requestedTab && allowedTabs.includes(requestedTab) ? requestedTab : allowedTabs[0];
  function selectTab(value: string) {
    if (!allowedTabs.includes(value)) return;
    const next = new URLSearchParams(search);
    next.set("tab", value);
    navigate(`/account-statements?${next.toString()}`, { replace: true });
  }
  return (
    <div
      data-milon-page="AccountStatements"
      className="min-w-0"
      dir={isRtl ? "rtl" : "ltr"}
    >
      <CounterPage
        page="account-statements"
        className="pearl-09 milon-v8-page space-y-4"
      >
        <CounterPageHeader
          title={text("كشوفات الحساب", "Account statements")}
          subtitle={text(
            "عرض كشف حساب تفصيلي للعملاء والموردين وشركات التوصيل والموظفين.",
            "Detailed statements for customers, suppliers, delivery companies and employees."
          )}
          eyebrow={text("السجلات المالية", "Financial registers")}
          icon={FileText}
        />
        <p
          id="account-statements-scroll-hint"
          className="text-sm milon-v8-muted"
        >
          {text(
            "على الشاشات الضيقة، مرّر داخل الجدول لرؤية بقية الأعمدة. بلوحة المفاتيح، ركّز منطقة الجدول ثم استخدم الأسهم.",
            "On narrow screens, scroll within each table to view more columns. With a keyboard, focus the table region and use the arrow keys."
          )}
        </p>
        {isLoading ? <OperationalQueryState kind="loading" title={text("جارٍ التحقق من الصلاحيات", "Checking permissions")} />
          : isError ? <OperationalQueryState kind="error" title={text("تعذر التحقق من الصلاحيات", "Could not verify permissions")} onRetry={() => void refetch()} />
          : !activeTab ? <OperationalQueryState kind="error" title={text("لا توجد كشوفات متاحة لحسابك", "No statements are available for your account")} />
          : <Tabs value={activeTab} onValueChange={selectTab} dir={isRtl ? "rtl" : "ltr"}>
          <TabsList className="h-auto w-full justify-start overflow-x-auto border border-[var(--counter-line)] bg-[var(--counter-bar)] p-1 sm:w-auto">
            <TabsTrigger
              value="customers"
              className="h-11 flex-1 gap-2 px-4 sm:flex-none sm:px-5"
            >
              <User className="h-5 w-5" aria-hidden="true" />
              {text("حسابات الزبائن", "Customer accounts")}
            </TabsTrigger>
            {canSuppliers && <TabsTrigger
              value="suppliers"
              className="h-11 flex-1 gap-2 px-4 sm:flex-none sm:px-5"
            >
              <Building2 className="h-5 w-5" aria-hidden="true" />
              {text("الموردين", "Suppliers")}
            </TabsTrigger>}
            {canDelivery && <TabsTrigger
              value="delivery"
              className="h-11 flex-1 gap-2 px-4 sm:flex-none sm:px-5"
            >
              <Truck className="h-5 w-5" aria-hidden="true" />
              {text("التوصيل", "Delivery")}
            </TabsTrigger>}
            {canEmployees && <TabsTrigger
              value="employees"
              className="h-11 flex-1 gap-2 px-4 sm:flex-none sm:px-5"
            >
              <Users className="h-5 w-5" aria-hidden="true" />
              {text("الموظفين", "Employees")}
            </TabsTrigger>}
          </TabsList>
          <TabsContent value="customers" className="mt-4">
            <CustomerStatement />
          </TabsContent>
          {canSuppliers && <TabsContent value="suppliers" className="mt-4">
            <SupplierStatement />
          </TabsContent>}
          {canDelivery && <TabsContent value="delivery" className="mt-4">
            <DeliveryStatement />
          </TabsContent>}
          {canEmployees && <TabsContent value="employees" className="mt-4">
            <EmployeeStatement />
          </TabsContent>}
        </Tabs>}
      </CounterPage>
    </div>
  );
}
