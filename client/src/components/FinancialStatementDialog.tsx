import "@/styles/pearl-09-statements.css";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import {
  downloadFinancialStatementPdf,
  financialStatementExportErrorMessage,
  formatStatementCurrency,
  formatStatementDate,
  formatStatementStatus,
  formatStatementPaymentMethod,
  printFinancialStatement,
  statementCurrencyLabel,
  statementDirectionLabel,
  statementKindLabel,
} from "@/utils/financialStatementExports";
import type {
  FinancialStatement,
  StatementKind,
} from "@shared/financialStatement";
import {
  AlertCircle,
  CalendarRange,
  Download,
  FileWarning,
  Loader2,
  Printer,
  RefreshCw,
  RotateCcw,
  WalletCards,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

export type FinancialStatementDialogProps = {
  kind: StatementKind;
  recordId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Runs after Radix removes the content, including its CSS exit animation. */
  onAfterClose?: () => void;
};

const STATEMENT_LABEL_EN: Record<string, string> = {
  نقد: "Cash",
  نقداً: "Cash",
  تحويل: "Transfer",
  "تحويل بنكي": "Bank transfer",
  شيك: "Cheque",
  بطاقة: "Card",
  نشط: "Active",
  مسدد: "Settled",
  مدفوع: "Paid",
  مكتمل: "Completed",
  متأخر: "Overdue",
  ملغي: "Cancelled",
  "ديون لنا": "Receivable debts",
  "ديون علينا": "Payable debts",
  "دين لنا": "Receivable debt",
  "دين علينا": "Payable debt",
  لنا: "Receivable",
  علينا: "Payable",
  "كشف حساب دين": "Debt statement",
  "كشف حساب أقساط": "Installment statement",
  "دينار عراقي": "Iraqi dinar",
  "دولار أمريكي": "US dollar",
};
function useStatementLabel() {
  const { text } = useWorkspaceLanguage();
  return (ar: string) => text(ar, STATEMENT_LABEL_EN[ar] || ar);
}

type AppliedPeriod = { dateFrom: string; dateTo: string };
type StatementQueryState = {
  data: FinancialStatement | undefined;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  error: { message?: string } | null;
  refetch: () => Promise<unknown>;
};

type StatementContentProps = FinancialStatementDialogProps & {
  appliedPeriod: AppliedPeriod;
  onAppliedPeriodChange: (period: AppliedPeriod) => void;
  query: StatementQueryState;
};

function errorText(error: { message?: string } | null): string {
  if (!error) return "تعذر تحميل كشف الحساب. تحقق من الاتصال ثم أعد المحاولة.";
  return (
    error.message || "تعذر تحميل كشف الحساب. تحقق من الاتصال ثم أعد المحاولة."
  );
}

function directionClass(direction: FinancialStatement["direction"]) {
  return direction === "payable"
    ? "border-[#DCE1E7] bg-[#F5F6F8] text-[#815800]"
    : "border-[#DCE1E7] bg-[#F5F6F8] text-[#25634A]";
}

function SummaryAmount({
  label,
  value,
  currency,
  hint,
  emphasis = false,
}: {
  label: string;
  value: number;
  currency: FinancialStatement["currency"];
  hint?: string;
  emphasis?: boolean;
}) {
  return (
    <div
      className={`min-w-0 rounded-lg border p-3 ${emphasis ? "border-[#18283E]/45 bg-[#F5F6F8]" : "border-[#18283E]/15 bg-[#FFFFFF]"}`}
    >
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p
        dir="ltr"
        className={`mt-1 text-end text-base font-extrabold tabular-nums ${emphasis ? "text-[#18283E]" : "text-[#18283E]"}`}
      >
        {formatStatementCurrency(value, currency)}
      </p>
      {hint ? (
        <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function StatementRows({ statement }: { statement: FinancialStatement }) {
  const { text } = useWorkspaceLanguage();
  const label = useStatementLabel();
  if (!statement.rows.length) {
    return (
      <div className="rounded-lg border border-dashed border-border bg-muted/30 px-4 py-10 text-center text-sm text-muted-foreground">
        {text(
          "لا توجد حركات ضمن الفترة المختارة.",
          "No entries in the selected period."
        )}
      </div>
    );
  }

  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border border-[#18283E]/15 sm:block">
        <table className="w-full min-w-[810px] border-collapse text-start text-sm">
          <thead className="bg-[#F5F6F8] text-[#18283E]">
            <tr>
              <th
                scope="col"
                className="w-12 px-3 py-2.5 text-xs font-semibold"
              >
                #
              </th>
              <th
                scope="col"
                className="w-28 px-3 py-2.5 text-xs font-semibold"
              >
                {text("التاريخ", "Date")}
              </th>
              <th
                scope="col"
                className="min-w-48 px-3 py-2.5 text-xs font-semibold"
              >
                {text("الوصف والملاحظات", "Description and notes")}
              </th>
              <th
                scope="col"
                className="w-32 px-3 py-2.5 text-xs font-semibold"
              >
                {text("المرجع", "Reference")}
              </th>
              <th
                scope="col"
                className="w-28 px-3 py-2.5 text-xs font-semibold"
              >
                {text("الطريقة", "Method")}
              </th>
              <th
                scope="col"
                className="w-28 px-3 py-2.5 text-xs font-semibold"
              >
                {text("زيادة", "Increase")}
              </th>
              <th
                scope="col"
                className="w-28 px-3 py-2.5 text-xs font-semibold"
              >
                {text("تخفيض", "Decrease")}
              </th>
              <th
                scope="col"
                className="w-32 px-3 py-2.5 text-xs font-semibold"
              >
                {text("الرصيد الجاري", "Running balance")}
              </th>
            </tr>
          </thead>
          <tbody>
            {statement.rows.map((row, index) => (
              <tr
                key={row.id}
                className="border-t border-[#18283E]/10 align-top odd:bg-[#FFFFFF] even:bg-[#F5F6F8]"
              >
                <td
                  dir="ltr"
                  className="px-3 py-3 text-end text-xs tabular-nums text-muted-foreground"
                >
                  {index + 1}
                </td>
                <td
                  dir="ltr"
                  className="px-3 py-3 text-end text-xs tabular-nums text-muted-foreground"
                >
                  {formatStatementDate(row.date)}
                </td>
                <td className="px-3 py-3 leading-5">
                  <p className="font-semibold text-foreground">
                    {row.description}
                  </p>
                  {row.notes ? (
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                      {row.notes}
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-3 break-words text-xs text-muted-foreground">
                  {row.reference || "—"}
                </td>
                <td className="px-3 py-3 break-words text-xs text-muted-foreground">
                  {label(formatStatementPaymentMethod(row.paymentMethod))}
                </td>
                <td
                  dir="ltr"
                  className="px-3 py-3 text-end text-xs font-semibold tabular-nums text-[#25634A]"
                >
                  {row.increase
                    ? formatStatementCurrency(row.increase, statement.currency)
                    : "—"}
                </td>
                <td
                  dir="ltr"
                  className="px-3 py-3 text-end text-xs font-semibold tabular-nums text-[#815800]"
                >
                  {row.decrease
                    ? formatStatementCurrency(row.decrease, statement.currency)
                    : "—"}
                </td>
                <td
                  dir="ltr"
                  className="px-3 py-3 text-end text-xs font-extrabold tabular-nums text-[#18283E]"
                >
                  {formatStatementCurrency(row.balance, statement.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-3 sm:hidden">
        {statement.rows.map((row, index) => (
          <article
            key={row.id}
            className="rounded-lg border border-[#18283E]/15 bg-[#FFFFFF] p-3 shadow-sm"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-foreground">
                  {row.description}
                </p>
                <p
                  dir="ltr"
                  className="mt-1 text-xs tabular-nums text-muted-foreground"
                >
                  {formatStatementDate(row.date)}
                </p>
              </div>
              <span className="rounded-full bg-[#18283E]/8 px-2 py-0.5 text-xs font-bold text-[#18283E]">
                {index + 1}
              </span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[#18283E]/10 pt-3 text-xs">
              <div>
                <dt className="text-muted-foreground">
                  {text("المرجع", "Reference")}
                </dt>
                <dd className="mt-0.5 break-words font-medium">
                  {row.reference || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {text("الطريقة", "Method")}
                </dt>
                <dd className="mt-0.5 break-words font-medium">
                  {label(formatStatementPaymentMethod(row.paymentMethod))}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {text("زيادة", "Increase")}
                </dt>
                <dd
                  dir="ltr"
                  className="mt-0.5 text-end font-bold tabular-nums text-[#25634A]"
                >
                  {row.increase
                    ? formatStatementCurrency(row.increase, statement.currency)
                    : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {text("تخفيض", "Decrease")}
                </dt>
                <dd
                  dir="ltr"
                  className="mt-0.5 text-end font-bold tabular-nums text-[#815800]"
                >
                  {row.decrease
                    ? formatStatementCurrency(row.decrease, statement.currency)
                    : "—"}
                </dd>
              </div>
              <div className="col-span-2 rounded bg-[#18283E]/5 p-2">
                <dt className="text-muted-foreground">
                  {text("الرصيد الجاري", "Running balance")}
                </dt>
                <dd
                  dir="ltr"
                  className="mt-0.5 text-end font-extrabold tabular-nums text-[#18283E]"
                >
                  {formatStatementCurrency(row.balance, statement.currency)}
                </dd>
              </div>
            </dl>
            {row.notes ? (
              <p className="mt-3 whitespace-pre-wrap break-words border-t border-[#18283E]/10 pt-3 text-xs leading-5 text-muted-foreground">
                <b className="text-foreground">{text("ملاحظات:", "Notes:")} </b>
                {row.notes}
              </p>
            ) : null}
          </article>
        ))}
      </div>
    </>
  );
}

function StatementContent({
  kind,
  recordId,
  open,
  onOpenChange,
  onAfterClose,
  appliedPeriod,
  onAppliedPeriodChange,
  query,
}: StatementContentProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  const label = useStatementLabel();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [draftPeriod, setDraftPeriod] = useState<AppliedPeriod>({
    dateFrom: "",
    dateTo: "",
  });
  const [dateError, setDateError] = useState("");
  const [exporting, setExporting] = useState<"pdf" | "print" | null>(null);
  const { settings: businessSettings, isLoaded: brandingLoaded } =
    useBusinessSettings();

  const isDifferentRecord = Boolean(query.data && query.data.id !== recordId);
  const ready = Boolean(
    query.data &&
    query.data.id === recordId &&
    !query.isLoading &&
    !query.isFetching &&
    !query.isError
  );
  const statement = ready ? query.data : undefined;
  const controlsDisabled = !ready || exporting !== null;
  const periodLabel =
    appliedPeriod.dateFrom || appliedPeriod.dateTo
      ? `${formatStatementDate(appliedPeriod.dateFrom || null)} — ${formatStatementDate(appliedPeriod.dateTo || null)}`
      : text("كل الفترة", "All periods");

  const applyPeriod = () => {
    if (
      draftPeriod.dateFrom &&
      draftPeriod.dateTo &&
      draftPeriod.dateFrom > draftPeriod.dateTo
    ) {
      setDateError(
        text(
          "يجب أن يكون تاريخ البداية قبل تاريخ النهاية أو مساوياً له.",
          "The start date must be on or before the end date."
        )
      );
      return;
    }
    setDateError("");
    onAppliedPeriodChange(draftPeriod);
  };

  const clearPeriod = () => {
    setDraftPeriod({ dateFrom: "", dateTo: "" });
    onAppliedPeriodChange({ dateFrom: "", dateTo: "" });
    setDateError("");
  };

  const exportStatement = async (target: "pdf" | "print") => {
    if (!statement || exporting) return;
    setExporting(target);
    try {
      const options = {
        logoUrl: brandingLoaded ? businessSettings.logoUrl : undefined,
      };
      if (target === "pdf")
        await downloadFinancialStatementPdf(statement, options);
      else await printFinancialStatement(statement, options);
    } catch (error) {
      toast.error(financialStatementExportErrorMessage(error));
    } finally {
      setExporting(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir={isRtl ? "rtl" : "ltr"}
        className="pearl-09 pearl-09-financial-dialog flex max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-6xl flex-col gap-0 overflow-hidden border-[#18283E]/20 bg-[#FFFFFF] p-0 shadow-sm sm:max-w-6xl"
        overlayClassName="xm-statement-overlay"
        aria-describedby="financial-statement-description"
        onOpenAutoFocus={event => {
          event.preventDefault();
          headingRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => {
          // No Radix Trigger exists for these list actions. The owning page
          // restores the exact opener and releases this closing instance.
          event.preventDefault();
          onAfterClose?.();
        }}
      >
        <DialogHeader className="shrink-0 border-b border-[#18283E]/15 bg-[#FFFFFF] px-5 py-4 text-start sm:px-6">
          <div className="flex items-start gap-3 pe-8">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-[#18283E]/25 bg-[#FFFFFF] p-1">
              <WalletCards className="size-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <DialogTitle
                ref={headingRef}
                tabIndex={-1}
                data-statement-heading=""
                className="text-xl font-extrabold text-[#18283E]"
              >
                {text(
                  statementKindLabel(kind),
                  kind === "debt" ? "Debt statement" : "Installment statement"
                )}
              </DialogTitle>
              <DialogDescription
                id="financial-statement-description"
                className="mt-1 text-start text-xs leading-5"
              >
                {text(
                  "وثيقة للعرض والتصدير. المبالغ معروضة بعملة السجل فقط ولا تُحوّل أو تُجمع مع عملة أخرى.",
                  "A read-only exportable statement. Amounts remain in the record currency without conversion or cross-currency aggregation."
                )}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div data-statement-period="" className="shrink-0 border-b border-[#18283E]/10 bg-background/65 px-5 py-3 sm:px-6">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <div data-statement-dates="" className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-xs font-semibold text-[#18283E]">
                {text("من تاريخ", "From date")}
                <Input
                  value={draftPeriod.dateFrom}
                  onChange={event =>
                    setDraftPeriod(current => ({
                      ...current,
                      dateFrom: event.target.value,
                    }))
                  }
                  type="date"
                  className="h-11 bg-card"
                  aria-label={text("من تاريخ", "From date")}
                />
              </label>
              <label className="grid gap-1.5 text-xs font-semibold text-[#18283E]">
                {text("إلى تاريخ", "To date")}
                <Input
                  value={draftPeriod.dateTo}
                  onChange={event =>
                    setDraftPeriod(current => ({
                      ...current,
                      dateTo: event.target.value,
                    }))
                  }
                  type="date"
                  className="h-11 bg-card"
                  aria-label={text("إلى تاريخ", "To date")}
                />
              </label>
            </div>
            <div data-statement-period-controls="" className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={applyPeriod}
                disabled={query.isLoading || query.isFetching}
              >
                <CalendarRange aria-hidden="true" />
                {text("تطبيق الفترة", "Apply period")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={clearPeriod}
                disabled={
                  query.isLoading ||
                  query.isFetching ||
                  (!draftPeriod.dateFrom &&
                    !draftPeriod.dateTo &&
                    !appliedPeriod.dateFrom &&
                    !appliedPeriod.dateTo)
                }
              >
                <RotateCcw aria-hidden="true" />
                {text("كل الفترة", "All periods")}
              </Button>
            </div>
          </div>
          {dateError ? (
            <p
              role="alert"
              className="mt-2 text-xs font-medium text-destructive"
            >
              {dateError}
            </p>
          ) : (
            <p className="mt-2 text-[11px] text-muted-foreground">
              {text("الفترة المطبقة:", "Applied period:")}{" "}
              <span dir="ltr" className="font-semibold text-foreground">
                {periodLabel}
              </span>{" "}
              {text(
                "— لا يتم التحميل عند كل كتابة.",
                "— Editing dates does not request data until applied."
              )}
            </p>
          )}
        </div>

        <div data-statement-scroll="" className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
          {query.isLoading || isDifferentRecord ? (
            <div
              role="status"
              aria-live="polite"
              aria-busy="true"
              className="flex min-h-72 flex-col items-center justify-center gap-3 text-center"
            >
              <Loader2
                className="size-7 animate-spin text-[#18283E]"
                aria-hidden="true"
              />
              <p className="font-semibold text-[#18283E]">
                {text("جارٍ تحميل كشف الحساب…", "Loading statement…")}
              </p>
              <p className="max-w-sm text-xs leading-5 text-muted-foreground">
                {text(
                  "لن تُعرض أو تُصدّر بيانات سابقة أثناء تبديل السجل.",
                  "Previous record data is neither shown nor exported while switching records."
                )}
              </p>
            </div>
          ) : query.isError ? (
            <Alert
              variant="destructive"
              className="mx-auto mt-8 max-w-xl border-destructive/35 bg-destructive/5"
            >
              <AlertCircle aria-hidden="true" />
              <AlertTitle>
                {text("تعذر تحميل كشف الحساب", "Unable to load statement")}
              </AlertTitle>
              <AlertDescription>
                <p>{errorText(query.error)}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => void query.refetch()}
                >
                  <RefreshCw aria-hidden="true" />
                  {text("إعادة المحاولة", "Retry")}
                </Button>
              </AlertDescription>
            </Alert>
          ) : query.isFetching || !statement ? (
            <div
              role="status"
              aria-live="polite"
              aria-busy="true"
              className="flex min-h-72 flex-col items-center justify-center gap-3 text-center"
            >
              <Loader2
                className="size-7 animate-spin text-[#18283E]"
                aria-hidden="true"
              />
              <p className="font-semibold text-[#18283E]">
                {text("جارٍ تحديث كشف الحساب…", "Refreshing statement…")}
              </p>
              <p className="text-xs text-muted-foreground">
                {text(
                  "التصدير والطباعة متوقفان حتى يكتمل التحديث.",
                  "Export and print remain disabled until refresh completes."
                )}
              </p>
            </div>
          ) : (
            <div className="space-y-4 pb-2">
              <div className="flex flex-col justify-between gap-3 rounded-xl border border-[#18283E]/15 bg-[#F5F6F8] p-4 sm:flex-row sm:items-start">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#18283E]">
                    {text(
                      statementDirectionLabel(statement.direction),
                      statement.direction === "payable"
                        ? "Payable"
                        : "Receivable"
                    )}
                  </p>
                  <h2 className="mt-1 break-words text-xl font-extrabold text-[#18283E]">
                    {statement.partyName}
                  </h2>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {statement.partyPhone ? (
                      <span dir="ltr">{statement.partyPhone}</span>
                    ) : null}
                    <span>
                      {label(formatStatementStatus(statement.status))}
                    </span>
                    <span>
                      {text(
                        statementCurrencyLabel(statement.currency),
                        statement.currency === "USD"
                          ? "US dollar · USD"
                          : "Iraqi dinar · IQD"
                      )}
                    </span>
                  </div>
                  {statement.description ? (
                    <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">
                      {statement.description}
                    </p>
                  ) : null}
                </div>
                <span
                  className={`shrink-0 rounded-full border px-3 py-1 text-xs font-bold ${directionClass(statement.direction)}`}
                >
                  {text(
                    statementDirectionLabel(statement.direction),
                    statement.direction === "payable" ? "Payable" : "Receivable"
                  )}
                </span>
              </div>

              <section aria-label={text("ملخص الفترة", "Period summary")}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h3 className="font-bold text-[#18283E]">
                    {text("ملخص الفترة", "Period summary")}
                  </h3>
                  <span dir="ltr" className="text-xs text-muted-foreground">
                    {periodLabel}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <SummaryAmount
                    label={text("رصيد أول الفترة", "Opening balance")}
                    value={statement.openingBalance}
                    currency={statement.currency}
                  />
                  <SummaryAmount
                    label={text("زيادات الفترة", "Period increases")}
                    value={statement.periodIncreases}
                    currency={statement.currency}
                  />
                  <SummaryAmount
                    label={text("تخفيضات الفترة", "Period decreases")}
                    value={statement.periodDecreases}
                    currency={statement.currency}
                  />
                  <SummaryAmount
                    label={text("رصيد إقفال الفترة", "Period closing balance")}
                    value={statement.closingBalance}
                    currency={statement.currency}
                    hint={text(
                      "خاص بالفترة المحددة",
                      "For the selected period"
                    )}
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-[#18283E]/25 bg-[#FFFFFF] px-3 py-2 text-xs text-muted-foreground">
                  <span>{text("رصيد أول الفترة", "Opening balance")}</span>
                  <strong dir="ltr" className="tabular-nums text-foreground">
                    {formatStatementCurrency(
                      statement.openingBalance,
                      statement.currency
                    )}
                  </strong>
                  <span className="font-bold text-[#18283E]">+</span>
                  <span>{text("الزيادات", "Increases")}</span>
                  <strong dir="ltr" className="tabular-nums text-foreground">
                    {formatStatementCurrency(
                      statement.periodIncreases,
                      statement.currency
                    )}
                  </strong>
                  <span className="font-bold text-[#18283E]">−</span>
                  <span>{text("التخفيضات", "Decreases")}</span>
                  <strong dir="ltr" className="tabular-nums text-foreground">
                    {formatStatementCurrency(
                      statement.periodDecreases,
                      statement.currency
                    )}
                  </strong>
                  <span className="font-bold text-[#18283E]">=</span>
                  <span>{text("الإقفال", "Closing")}</span>
                  <strong dir="ltr" className="tabular-nums text-[#18283E]">
                    {formatStatementCurrency(
                      statement.closingBalance,
                      statement.currency
                    )}
                  </strong>
                </div>
              </section>

              <section className="rounded-xl border border-[#DCE1E7] bg-[#F5F6F8] p-4">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div>
                    <h3 className="font-extrabold text-[#18283E]">
                      {text("الرصيد الحالي", "Current balance")}
                    </h3>
                    <p className="mt-1 max-w-2xl text-xs leading-5 text-[#5D6A7A]">
                      {text(
                        "قد يشمل حركات لاحقة للفترة المحددة، ولذلك يختلف بوضوح عن رصيد إقفال الفترة عند وجودها.",
                        "May include entries after the selected period and therefore can differ from its closing balance."
                      )}
                    </p>
                  </div>
                  <p
                    dir="ltr"
                    className="text-end text-xl font-extrabold tabular-nums text-[#18283E]"
                  >
                    {formatStatementCurrency(
                      statement.currentBalance,
                      statement.currency
                    )}
                  </p>
                </div>
              </section>

              <div className="grid gap-2 sm:grid-cols-2">
                <SummaryAmount
                  label={text("إجمالي المسجل", "Registered total")}
                  value={statement.registeredTotal}
                  currency={statement.currency}
                />
                <SummaryAmount
                  label={text("إجمالي المسدد", "Paid total")}
                  value={statement.registeredPaid}
                  currency={statement.currency}
                />
              </div>

              {statement.schedule ? (
                <section className="rounded-xl border border-[#18283E]/15 bg-[#F5F6F8] p-4">
                  <h3 className="mb-3 flex items-center gap-2 font-bold text-[#18283E]">
                    <WalletCards
                      aria-hidden="true"
                      className="size-4 text-[#18283E]"
                    />
                    {text("خطة الأقساط", "Installment schedule")}
                  </h3>
                  <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-5">
                    <div>
                      <dt className="text-muted-foreground">
                        {text("تاريخ البدء", "Start date")}
                      </dt>
                      <dd dir="ltr" className="mt-1 font-bold tabular-nums">
                        {formatStatementDate(statement.schedule.startDate)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">
                        {text("عدد الأشهر", "Number of months")}
                      </dt>
                      <dd dir="ltr" className="mt-1 font-bold tabular-nums">
                        {statement.schedule.numberOfMonths}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">
                        {text("القسط الشهري", "Monthly payment")}
                      </dt>
                      <dd dir="ltr" className="mt-1 font-bold tabular-nums">
                        {formatStatementCurrency(
                          statement.schedule.monthlyPayment,
                          statement.currency
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">
                        {text("الدفعة الأولى", "Down payment")}
                      </dt>
                      <dd dir="ltr" className="mt-1 font-bold tabular-nums">
                        {formatStatementCurrency(
                          statement.schedule.downPayment,
                          statement.currency
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">
                        {text("الدفعة القادمة", "Next payment")}
                      </dt>
                      <dd dir="ltr" className="mt-1 font-bold tabular-nums">
                        {formatStatementDate(
                          statement.schedule.nextPaymentDate
                        )}
                      </dd>
                    </div>
                  </dl>
                </section>
              ) : null}

              {statement.warnings.length ? (
                <Alert className="border-[#18283E]/40 bg-[#F5F6F8] text-[#815800]">
                  <FileWarning aria-hidden="true" />
                  <AlertTitle>
                    {text(
                      "تنبيهات وملاحظات المصدر",
                      "Source warnings and notes"
                    )}
                  </AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc space-y-1 ps-4">
                      <>
                        {statement.warnings.map((warning, index) => (
                          <li
                            key={`${index}-${warning}`}
                            className="break-words"
                          >
                            {warning}
                          </li>
                        ))}
                      </>
                    </ul>
                    <p className="mt-2 text-xs">
                      {text(
                        "تُعرض هذه التنبيهات كما وردت في السجل؛ لا تعني وحدها وجود مطابقة محاسبية.",
                        "Warnings are shown as recorded. They do not independently confirm accounting reconciliation."
                      )}
                    </p>
                  </AlertDescription>
                </Alert>
              ) : (
                <div className="rounded-lg border border-[#18283E]/10 bg-muted/25 px-3 py-2 text-xs text-muted-foreground">
                  {text(
                    "لا توجد تنبيهات مسجلة في هذا الكشف.",
                    "No warnings are recorded in this statement."
                  )}
                </div>
              )}

              <section aria-label={text("سجل الحركات", "Entry register")}>
                <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-[#18283E]">
                      {text("سجل الحركات", "Entry register")}
                    </h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {statement.rows.length}{" "}
                      {text(
                        "حركة · الزيادة والتخفيض والرصيد الجاري بعملة السجل",
                        "entries · increases, decreases and running balances in the record currency"
                      )}
                    </p>
                  </div>
                </div>
                <StatementRows statement={statement} />
              </section>
            </div>
          )}
        </div>

        <div data-statement-actions="" className="shrink-0 border-t border-[#18283E]/15 bg-[#FFFFFF] px-5 py-3 sm:px-6">
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[11px] text-muted-foreground">
              {text(
                "يُمنع التصدير والطباعة أثناء التحميل أو التحديث أو الفشل.",
                "Export and print are disabled during loading, refresh or failure."
              )}
            </p>
            <div className="flex flex-col gap-2 xs:flex-row">
              <Button
                type="button"
                variant="outline"
                className="border-[#18283E]/30 bg-[#FFFFFF] text-[#18283E] hover:bg-[#F5F6F8]"
                disabled={controlsDisabled}
                onClick={() => void exportStatement("print")}
              >
                <Printer aria-hidden="true" />
                {exporting === "print"
                  ? text("جارٍ تجهيز الطباعة…", "Preparing print\u2026")
                  : text("طباعة", "Print")}
              </Button>
              <Button
                type="button"
                className="bg-[#18283E] text-white hover:bg-[#18283E]"
                disabled={controlsDisabled}
                onClick={() => void exportStatement("pdf")}
              >
                <Download aria-hidden="true" />
                {exporting === "pdf"
                  ? text("جارٍ إنشاء PDF…", "Preparing PDF\u2026")
                  : text("تنزيل PDF", "Download PDF")}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DebtStatementDialog(
  props: Omit<FinancialStatementDialogProps, "kind">
) {
  const [period, setPeriod] = useState<AppliedPeriod>({
    dateFrom: "",
    dateTo: "",
  });
  const input = useMemo(
    () => ({
      id: props.recordId,
      ...(period.dateFrom ? { dateFrom: period.dateFrom } : {}),
      ...(period.dateTo ? { dateTo: period.dateTo } : {}),
    }),
    [props.recordId, period]
  );
  const query = trpc.debts.statement.useQuery(input, {
    enabled: props.open && Boolean(props.recordId),
  });
  return (
    <StatementContent
      {...props}
      kind="debt"
      appliedPeriod={period}
      onAppliedPeriodChange={setPeriod}
      query={query}
    />
  );
}

function InstallmentStatementDialog(
  props: Omit<FinancialStatementDialogProps, "kind">
) {
  const [period, setPeriod] = useState<AppliedPeriod>({
    dateFrom: "",
    dateTo: "",
  });
  const input = useMemo(
    () => ({
      id: props.recordId,
      ...(period.dateFrom ? { dateFrom: period.dateFrom } : {}),
      ...(period.dateTo ? { dateTo: period.dateTo } : {}),
    }),
    [props.recordId, period]
  );
  const query = trpc.installments.statement.useQuery(input, {
    enabled: props.open && Boolean(props.recordId),
  });
  return (
    <StatementContent
      {...props}
      kind="installment"
      appliedPeriod={period}
      onAppliedPeriodChange={setPeriod}
      query={query}
    />
  );
}

/**
 * Bounded extension for debt and installment lists. The procedural contracts are
 * intentionally separate so TypeScript follows the server's exact tRPC types.
 */
export function FinancialStatementDialog(props: FinancialStatementDialogProps) {
  return props.kind === "debt" ? (
    <DebtStatementDialog key={props.recordId} {...props} />
  ) : (
    <InstallmentStatementDialog key={props.recordId} {...props} />
  );
}
