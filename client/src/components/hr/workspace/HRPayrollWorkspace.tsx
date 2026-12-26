import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";
import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import {
  Banknote,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  FileSpreadsheet,
  FileText,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  WalletCards,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { businessDate } from "@shared/businessDate";
import { usePermissions } from "@/hooks/usePermissions";
import { toast } from "sonner";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  downloadHRPayrollAttendanceExcel,
  downloadHRPayrollAttendancePdf,
} from "@/utils/hrPayrollAttendanceReportExports";

const HRDailyDeductionReport = lazy(() => import("./HRDailyDeductionReport"));

const months = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

const statusLabels: Record<string, string> = {
  draft: "مسودة",
  calculated: "محسوب",
  approved: "معتمد",
  confirmed: "معتمد للصرف",
  paid: "مدفوع",
};

const statusColors: Record<string, string> = {
  draft: "border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-warning-soft)] text-[var(--pearl-hr-warning)]",
  calculated: "border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-ground)] text-[var(--pearl-hr-ink)]",
  approved: "border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-ground)] text-[var(--pearl-hr-ink)]",
  confirmed: "border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-ground)] text-[var(--pearl-hr-ink)]",
  paid: "border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-success-soft)] text-[var(--pearl-hr-success)]",
};

type ExportKind = "pdf" | "xlsx";
type PayrollRecord = {
  id: string;
  employeeId: string;
  baseSalary?: number | string | null;
  overtimePay?: number | string | null;
  bonuses?: number | string | null;
  deductions?: number | string | null;
  advancesDeducted?: number | string | null;
  netSalary?: number | string | null;
  currency?: string | null;
  status?: string | null;
  calculationSnapshot?: unknown;
  employeeName?: string | null;
};
type ReviewEmployee = { id?: string; name?: string | null };
type ReviewMetadata = {
  legacy: ReviewEmployee[];
  manual: ReviewEmployee[];
} | null;

function payrollCurrencyAmount(value: number | string | null | undefined): number {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    const amount = Number(value);
    if (Number.isSafeInteger(amount)) return amount;
  }
  return Number.NaN;
}

function payrollCurrencyTotals(rows: Array<{ currency?: string | null; amount?: number | string | null }>): Record<string, number> {
  return rows.reduce<Record<string, number>>((totals, row) => {
    const currency = row.currency === "IQD" || row.currency === "USD" ? row.currency : "غير معروفة";
    const total = (totals[currency] ?? 0) + payrollCurrencyAmount(row.amount);
    totals[currency] = Number.isSafeInteger(total) ? total : Number.NaN;
    return totals;
  }, {});
}

function formatPayrollMoney(amount: number | string | null | undefined, currency: string): string {
  const value = payrollCurrencyAmount(amount);
  if (!Number.isSafeInteger(value) || (currency !== "IQD" && currency !== "USD")) return "غير متاح";
  return `${value.toLocaleString("en-US")} ${currency === "IQD" ? "د.ع" : currency}`;
}

function formatStoredMoney(value: number | string | null | undefined, currency: unknown): string {
  return typeof currency === "string" ? formatPayrollMoney(value, currency) : "غير متاح";
}

function formatSignedMoney(value: number | string | null | undefined, currency: unknown, sign: "+" | "-"): string {
  const formatted = formatStoredMoney(value, currency);
  return formatted === "غير متاح" ? formatted : `${sign}${formatted}`;
}

function payrollName(payroll: PayrollRecord): string {
  const historicalName = typeof payroll.employeeName === "string" ? payroll.employeeName.trim() : "";
  // The current list contract exposes no restricted employee lookup or historical name.
  // Do not query employees.list just to turn a closed payroll into a name.
  return historicalName || "موظف غير نشط";
}

function reportErrorMessage(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : "تعذر طلب تقرير الحضور والرواتب الجديد";
}

/** Only a fresh successful endpoint response may reach an exporter. */
function useFreshPayrollAttendanceExport(month: number, year: number) {
  const uiCopy = useDisplayCopy();
  const utils = trpc.useUtils();
  const sequence = useRef(0);
  const [busy, setBusy] = useState<"all-pdf" | "all-xlsx" | `employee-${string}-pdf` | `employee-${string}-xlsx` | null>(null);

  const exportReport = async (kind: ExportKind, employeeId?: string) => {
    const request = ++sequence.current;
    const busyKey = employeeId ? `employee-${employeeId}-${kind}` as const : `all-${kind}` as const;
    setBusy(busyKey);
    try {
      const report = await utils.hr.payroll.attendanceReport.fetch(
        { month, year, employeeId },
        { staleTime: 0, retry: false },
      );
      if (request !== sequence.current) return;
      if (kind === "pdf") await downloadHRPayrollAttendancePdf(report, employeeId);
      else await downloadHRPayrollAttendanceExcel(report, employeeId);
      if (request === sequence.current) {
        toast.success(kind === "pdf" ? uiCopy("تم تنزيل تقرير PDF حديث") : uiCopy("تم تنزيل تقرير Excel حديث"));
      }
    } catch (error) {
      if (request === sequence.current) toast.error(reportErrorMessage(error));
    } finally {
      if (request === sequence.current) setBusy(null);
    }
  };

  useEffect(() => {
    // A later selected period makes any earlier response ineligible for download.
    sequence.current += 1;
    setBusy(null);
  }, [month, year]);

  return { busy, exportReport };
}

function ExportButton({
  label,
  kind,
  onClick,
  busy,
  disabled,
  compact = false,
}: {
  label: string;
  kind: ExportKind;
  onClick: () => void;
  busy: boolean;
  disabled?: boolean;
  compact?: boolean;
}) {
  const { text } = useWorkspaceLanguage();
  const Icon = kind === "pdf" ? FileText : FileSpreadsheet;
  return (
    <Button
      type="button"
      variant="outline"
      size={compact ? "sm" : "default"}
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy}
      className={`${compact ? "h-11 text-[0.75rem]" : "h-11"} rounded-[8px]`}
    >
      {busy ? <Spinner className="ms-1 h-3.5 w-3.5" /> : <Icon className="ms-1 h-3.5 w-3.5" />}
      {busy ? text("جارٍ تجهيز الملف...", "Preparing file…") : label}
    </Button>
  );
}

function PayrollStatus({ status }: { status: string | null | undefined }) {
  const { text } = useWorkspaceLanguage();
  const value = typeof status === "string" ? status : "unknown";
  const label = statusLabels[value] || (value === "unknown" ? "الحالة غير متاحة" : value);
  const englishLabels: Record<string, string> = { draft: "Draft", calculated: "Calculated", approved: "Approved", confirmed: "Confirmed for payment", paid: "Paid", unknown: "Status unavailable" };
  return (
    <Badge className={`hr-payroll-status rounded-[8px] ${statusColors[value] || "border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--counter-muted)]"}`}>
      {value === "confirmed" || value === "paid" ? <LockKeyhole className="h-3 w-3" aria-hidden="true" /> : null}
      {text(label, englishLabels[value] ?? value)}
    </Badge>
  );
}

function CurrencyTotals({ payrolls }: { payrolls: PayrollRecord[] }) {
  const { text } = useWorkspaceLanguage();
  const totals = useMemo(
    () => payrollCurrencyTotals(payrolls.map((payroll) => ({ currency: payroll.currency, amount: payroll.netSalary }))),
    [payrolls],
  );
  const entries = Object.entries(totals);
  if (entries.length === 0) return null;
  return (
    <div className="hr-payroll-currency-totals flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label={text("إجمالي الاستحقاق المخزن حسب العملة", "Stored entitlement totals by currency")}>
      <span>{text("إجمالي الاستحقاق المخزن:", "Stored entitlement totals:")}</span>
      {entries.map(([currency, amount]) => (
        <strong key={currency} data-payroll-total-currency={currency} className="counter-num text-sm text-foreground">
          <bdi dir="ltr">{formatPayrollMoney(amount, currency)}</bdi>
        </strong>
      ))}
      <span>{text("لا تُجمع العملات ولا تُحوّل.", "Currencies are not combined or converted.")}</span>
    </div>
  );
}

function StatementTable({ statement }: { statement: any }) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const entries = Array.isArray(statement?.entries) ? statement.entries : [];
  const outstanding = useMemo(() => payrollCurrencyTotals(entries.map((entry: any) => ({
    currency: entry.currency,
    amount: payrollCurrencyAmount(entry.accrued) - payrollCurrencyAmount(entry.paid),
  }))), [entries]);

  return (
    <section className="hr-payroll-statement space-y-3" aria-labelledby="hr-payroll-statement-title">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--counter-grid)] pb-3">
        <div>
          <h3 id="hr-payroll-statement-title" className="text-base font-semibold text-foreground">{text("بيان الموظف المالي", "Employee financial statement")}</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{text("يعرض السجل السنوي المخزن حسب العملة، ولا يستبدل أي كشف أو مبلغ غير متاح.", "Shows the stored annual record by currency without replacing unavailable payrolls or amounts.")}</p>
        </div>
        <div className="text-sm">
          <p className="text-xs text-muted-foreground">{text("غير المصروف ضمن السجلات المعروضة", "Unpaid across displayed records")}</p>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            {Object.entries(outstanding).map(([currency, amount]) => (
              <strong key={currency} className="counter-num text-foreground"><bdi dir="ltr">{formatPayrollMoney(amount, currency)}</bdi></strong>
            ))}
          </div>
        </div>
      </div>
      {entries.length === 0 ? (
        <p className="rounded-[8px] border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-4 text-sm text-muted-foreground">{text("لا توجد قيود بيان متاحة لهذه السنة.", "No statement entries for this year.")}</p>
      ) : (
        <div className="counter-table-wrap rounded-[8px]">
          <div className="milon-v8-scroll overflow-x-auto" tabIndex={0} role="region" aria-label={text("جدول سجلات الرواتب", "Payroll records table")}>
            <table className="w-full min-w-[620px] text-base" data-slot="table">
              <thead>
                <tr className="bg-[var(--counter-bar)] text-start text-xs text-muted-foreground">
                  <th scope="col" className="p-3 font-medium">{text("الفترة", "Period")}</th>
                  <th scope="col" className="p-3 font-medium">{text("الحالة", "Status")}</th>
                  <th scope="col" className="p-3 text-end font-medium">{text("العملة", "Currency")}</th>
                  <th scope="col" className="p-3 text-end font-medium">{text("المستحق", "Accrued")}</th>
                  <th scope="col" className="p-3 text-end font-medium">{text("المدفوع", "Paid")}</th>
                  <th scope="col" className="p-3 text-end font-medium">{text("المتبقي", "Remaining")}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry: any) => (
                  <tr key={entry.id} className="border-t border-[var(--counter-grid)]">
                    <td className="counter-num p-3" dir="ltr">{entry.period || uiCopy("غير متاح")}</td>
                    <td className="p-3"><PayrollStatus status={entry.status} /></td>
                    <td className="counter-num p-3 text-end" dir="ltr">{typeof entry.currency === "string" ? entry.currency : uiCopy("غير متاح")}</td>
                    <td className="counter-num p-3 text-end"><bdi dir="ltr">{formatStoredMoney(entry.accrued, entry.currency)}</bdi></td>
                    <td className="counter-num p-3 text-end"><bdi dir="ltr">{formatStoredMoney(entry.paid, entry.currency)}</bdi></td>
                    <td className="counter-num p-3 text-end"><bdi dir="ltr">{formatStoredMoney(entry.remaining, entry.currency)}</bdi></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function ReviewReasons({ metadata }: { metadata: ReviewMetadata }) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  if (!metadata || (metadata.legacy.length === 0 && metadata.manual.length === 0)) {
    return <p className="text-sm leading-6 text-muted-foreground">{text("لا تفصل قائمة المسيرات سبب كل مسودة بمفردها. عند تشغيل الاحتساب غير المدمر يعيد العقد الحالي أسماء المسودات القديمة أو المعدلة التي تحتاج مراجعة، ولا تُخمن الواجهة سبباً أو اسماً.", "The payroll list alone does not explain each draft. The existing non-destructive calculation returns old or manually edited drafts requiring review. The interface does not guess reasons or names.")}</p>;
  }
  const rows = [
    { label: uiCopy("مسودة قديمة"), entries: metadata.legacy },
    { label: uiCopy("مسودة معدلة يدوياً"), entries: metadata.manual },
  ].filter((group) => group.entries.length > 0);
  return (
    <ul className="space-y-2" aria-label={text("أسباب مراجعة المسودات", "Draft review reasons")}>
      {rows.map((group) => (
        <li key={group.label} className="rounded-[8px] border border-[var(--counter-grid)] bg-[var(--counter-bar)] px-3 py-2 text-sm">
          <strong className="text-foreground">{group.label}:</strong>{" "}
          <span className="text-muted-foreground">{group.entries.map((employee) => employee.name?.trim() || "موظف").join("، ")}</span>
        </li>
      ))}
    </ul>
  );
}

export default function HRPayrollWorkspace({
  initialTask: _initialTask,
  legacyReportFallback = false,
  legacyReviewDialogBehavior = false,
}: {
  initialTask?: string | null;
  /** Compatibility-only flags used by the deprecated HRPayroll adapter. */
  legacyReportFallback?: boolean;
  legacyReviewDialogBehavior?: boolean;
}) {
  const uiCopy = useDisplayCopy();
  const { text, language } = useWorkspaceLanguage();
  const displayMonths = language === "en" ? ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] : months;
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [selectedPayrollId, setSelectedPayrollId] = useState<string | null>(null);
  const [task, setTask] = useState<"list" | "detail" | "review">("list");
  const [deductionReportTarget, setDeductionReportTarget] = useState<{ employeeId?: string } | null>(null);
  const [reviewMetadata, setReviewMetadata] = useState<ReviewMetadata>(null);
  const [draftReviewPeriod, setDraftReviewPeriod] = useState<{ month: number; year: number } | null>(null);
  const [acknowledgeDraftReset, setAcknowledgeDraftReset] = useState(false);
  const [paymentTargetId, setPaymentTargetId] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "bank_transfer">("cash");
  const [paymentReference, setPaymentReference] = useState("");
  const bankEnabled = useV5BankEnabled();
  const [paymentBank, setPaymentBank] = useState<BankDocumentSelection>();
  const paymentRequest = useRef<string | undefined>(undefined);
  const [reversalTargetId, setReversalTargetId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState("");
  const [reversalDate, setReversalDate] = useState(businessDate());
  const recalculating = useRef(false);
  const [salaryEdit, setSalaryEdit] = useState<{ id: string; bonuses: string; deductions: string; notes: string } | null>(null);
  const salaryEditing = useRef(false);
  const confirming = useRef(false);
  const paymentSubmitting = useRef(false);
  const reversalSubmitting = useRef(false);

  const { canManage, canView } = usePermissions();
  const utils = trpc.useUtils();
  const payrollQuery = trpc.hr.payroll.list.useQuery({ month, year }, { refetchOnWindowFocus: true });
  const payrolls = Array.isArray(payrollQuery.data) ? payrollQuery.data as PayrollRecord[] : [];
  const payrollManager = canManage("hrPayroll");
  const reportAllowed = typeof canView === "function"
    ? canView("hrPayroll") && canView("hrAttendance")
    : legacyReportFallback;
  const selectedPayroll = payrolls.find((payroll) => payroll.id === selectedPayrollId) || null;
  const draftCount = payrolls.filter((payroll) => payroll.status === "draft").length;
  const { busy: exporting, exportReport } = useFreshPayrollAttendanceExport(month, year);
  const hasUnconfirmedFinancialDialog = Boolean(
    paymentTargetId
    || reversalTargetId
    || draftReviewPeriod
    || salaryEdit,
  );

  const employeeStatement = trpc.hr.payroll.employeeStatement.useQuery(
    { employeeId: selectedPayroll?.employeeId || "", year },
    { enabled: Boolean(selectedPayroll), staleTime: 0, refetchOnWindowFocus: true },
  );

  const closePayment = () => {
    setPaymentTargetId(null);
    setPaymentMethod("cash");
    setPaymentReference("");
  };
  const closeReversal = () => {
    setReversalTargetId(null);
    setReversalReason("");
    setReversalDate(businessDate());
  };
  const clearPeriodContext = () => {
    setSelectedPayrollId(null);
    setDeductionReportTarget(null);
    setTask("list");
    setReviewMetadata(null);
    setDraftReviewPeriod(null);
    setAcknowledgeDraftReset(false);
    setSalaryEdit(null);
    closePayment();
    closeReversal();
  };
  const changeMonth = (nextMonth: number) => {
    if (!Number.isInteger(nextMonth) || nextMonth < 1 || nextMonth > 12) return;
    setMonth(nextMonth);
    clearPeriodContext();
  };
  const changeYear = (nextYear: number) => {
    if (!Number.isInteger(nextYear) || nextYear < 2020 || nextYear > 2100) return;
    setYear(nextYear);
    clearPeriodContext();
  };

  useEffect(() => {
    if (task === "detail" && !selectedPayroll) setTask("list");
  }, [selectedPayroll, task]);

  useEffect(() => {
    // Statement opening is an explicit fresh read; a period switch closes it first.
    if (selectedPayroll) void employeeStatement.refetch?.();
    // `refetch` is intentionally driven by the selected payroll and requested year only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPayrollId, year]);

  useEffect(() => {
    if (paymentTargetId && paymentTargetId !== selectedPayrollId) closePayment();
    if (reversalTargetId && reversalTargetId !== selectedPayrollId) closeReversal();
    // State reset is intentional when the row task changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPayrollId, paymentTargetId, reversalTargetId]);

  const invalidateAndRefetch = async () => {
    await Promise.all([utils.hr.payroll.invalidate(), payrollQuery.refetch?.()]);
  };

  const generateMutation = trpc.hr.payroll.generate.useMutation({
    onSuccess: async (data: any, variables: { month: number; year: number; refreshPolicy?: string }) => {
      await invalidateAndRefetch();
      const details = data || {};
      const legacy = Array.isArray(details.legacyReviewEmployees) ? details.legacyReviewEmployees : [];
      const manual = Array.isArray(details.manualReviewEmployees) ? details.manualReviewEmployees : [];
      const hasReview = (details.legacyReviewCount || details.manualReviewCount) && variables.month === month && variables.year === year;
      if (hasReview) {
        setReviewMetadata({ legacy, manual });
        if (legacyReviewDialogBehavior) {
          setAcknowledgeDraftReset(false);
          setDraftReviewPeriod({ month: variables.month, year: variables.year });
        } else {
          setTask("review");
        }
      }
      const messages = [
        details.created ? `تم إنشاء ${details.created} كشف` : null,
        details.updated ? `تم تحديث ${details.updated} مسودة تلقائية` : null,
        details.locked ? `تُرك ${details.locked} كشف مقفل دون إعادة احتساب` : null,
        details.inactiveReviewCount ? `تُرك ${details.inactiveReviewCount} مسودة لموظف غير نشط` : null,
        details.legacyReviewCount ? `${details.legacyReviewCount} مسودة قديمة تحتاج مراجعة` : null,
        details.manualReviewCount ? `${details.manualReviewCount} مسودة معدلة يدوياً تحتاج مراجعة` : null,
        details.recalculatedWithReviewCount ? `أعيد حساب ${details.recalculatedWithReviewCount} مسودة بعد المراجعة` : null,
      ].filter(Boolean);
      if (details.count > 0) toast.success(messages.join(" · ") || uiCopy`تم إنشاء كشف رواتب ${details.count} موظف`);
      else toast.info(messages.join(" · ") || uiCopy("لم تتغير مبالغ الكشوف؛ راجع المسودات التي تحتاج موافقة"));
      if (details.warning) toast.info(details.warning);
    },
    onError: (error) => toast.error(error.message),
  });
  const confirmMutation = trpc.hr.payroll.confirm.useMutation({
    onSuccess: async (data: any) => {
      await invalidateAndRefetch();
      toast.success(data.count > 0 ? uiCopy`تم اعتماد ${data.count} كشفاً للصرف` : uiCopy("لا توجد مسودات جديدة لاعتمادها"));
      setTask("list");
    },
    onError: (error) => toast.error(error.message),
  });
  const markPaidMutation = trpc.hr.payroll.markPaid.useMutation({
    onSuccess: async () => {
      paymentSubmitting.current = false;
      closePayment();
      await invalidateAndRefetch();
      toast.success(uiCopy("تم تحديد الراتب كمدفوع"));
    },
    onError: (error) => {
      paymentSubmitting.current = false;
      toast.error(error.message);
    },
  });
  // The procedure exists on the protected production contract. Optional access keeps
  // the legacy isolated test doubles usable without changing their scopes.
  const voidPaymentMutation = trpc.hr.payroll.voidPayment?.useMutation?.({
    onSuccess: async () => {
      reversalSubmitting.current = false;
      closeReversal();
      await invalidateAndRefetch();
      toast.success(uiCopy("تم تسجيل عكس الصرف وإعادة المسير إلى معتمد للصرف"));
    },
    onError: (error) => {
      reversalSubmitting.current = false;
      toast.error(error.message);
    },
  });
  const updateSalaryMutation = trpc.hr.payroll.update?.useMutation?.({
    onSuccess: async () => {
      salaryEditing.current = false;
      setSalaryEdit(null);
      await invalidateAndRefetch();
      toast.success(uiCopy("تم حفظ تعديل المسودة وتسوية استرداد السلفة"));
    },
    onError: (error) => { salaryEditing.current = false; toast.error(error.message); },
  });
  const validSalaryEdit = Boolean(salaryEdit && [salaryEdit.bonuses, salaryEdit.deductions].every(value => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) <= 2147483647) && salaryEdit.notes.trim().length >= 3 && salaryEdit.notes.length <= 500);
  const submitSalaryEdit = () => {
    if (!salaryEdit || !validSalaryEdit || selectedPayroll?.id !== salaryEdit.id || selectedPayroll.status !== "draft" || !payrollManager || !updateSalaryMutation || updateSalaryMutation.isPending || salaryEditing.current) return;
    salaryEditing.current = true;
    updateSalaryMutation.mutate({ id: salaryEdit.id, bonuses: Number(salaryEdit.bonuses), deductions: Number(salaryEdit.deductions), notes: salaryEdit.notes.trim() });
  };

  const financialPending = generateMutation.isPending || confirmMutation.isPending || markPaidMutation.isPending || Boolean(voidPaymentMutation?.isPending) || Boolean(updateSalaryMutation?.isPending);
  useWorkspaceLeaveGuard(hasUnconfirmedFinancialDialog || financialPending, text("توجد تعديلات مسير غير محفوظة. هل تريد تجاهلها والمغادرة؟", "You have unsaved payroll changes. Discard them and leave?"), financialPending);
  useEffect(() => {
    if (!hasUnconfirmedFinancialDialog && !financialPending) return;
    const beforeNavigation = (event: Event) => {
      if (!event.cancelable || event.defaultPrevented) return;
      // The root still owns local financial-dialog discard. A submitted
      // operation is a hard veto and must never offer that override.
      event.preventDefault();
      if (financialPending) {
        const detail = (event as CustomEvent<{ handled?: boolean }>).detail;
        if (detail) detail.handled = true;
      }
    };
    window.addEventListener("milon:hr-before-navigation", beforeNavigation);
    return () => window.removeEventListener("milon:hr-before-navigation", beforeNavigation);
  }, [hasUnconfirmedFinancialDialog, financialPending]);

  const confirmDrafts = async () => {
    if (!payrollManager || draftCount === 0 || confirming.current || confirmMutation.isPending) return;
    confirming.current = true;
    try {
      await confirmMutation.mutateAsync({ month, year });
    } catch {
      // The mutation announces the error and remains an explicit retry.
    } finally {
      confirming.current = false;
    }
  };
  const recalculateReviewedDrafts = async () => {
    if (!payrollManager || !draftReviewPeriod || !acknowledgeDraftReset || recalculating.current || generateMutation.isPending) return;
    if (draftReviewPeriod.month !== month || draftReviewPeriod.year !== year) return;
    recalculating.current = true;
    try {
      await generateMutation.mutateAsync({ ...draftReviewPeriod, refreshPolicy: "recalculate_drafts" });
      setDraftReviewPeriod(null);
      setAcknowledgeDraftReset(false);
      setTask("list");
    } catch {
      // Preserve the reviewed selection for a deliberate retry.
    } finally {
      recalculating.current = false;
    }
  };

  const openDetail = (payroll: PayrollRecord) => {
    closePayment();
    closeReversal();
    setSelectedPayrollId(payroll.id);
    setTask("detail");
  };
  const openReview = () => {
    closePayment();
    closeReversal();
    setTask("review");
  };
  const openRecalculationConfirmation = () => {
    if (!payrollManager || draftCount === 0) return;
    setAcknowledgeDraftReset(false);
    setDraftReviewPeriod({ month, year });
  };
  const openPayment = () => {
    if (!selectedPayroll || selectedPayroll.status !== "confirmed" || !payrollManager) return;
    setPaymentMethod("cash");
    setPaymentReference("");
    setPaymentBank(undefined); paymentRequest.current=undefined;
    setPaymentTargetId(selectedPayroll.id);
  };
  const openReversal = () => {
    if (!selectedPayroll || selectedPayroll.status !== "paid" || !payrollManager || !voidPaymentMutation) return;
    setReversalReason("");
    setReversalDate(businessDate());
    setReversalTargetId(selectedPayroll.id);
  };
  const submitPayment = () => {
    if (!selectedPayroll || paymentSubmitting.current || markPaidMutation.isPending) return;
    if (paymentMethod === "bank_transfer" && paymentReference.trim().length < 3) return;
    if(bankEnabled && bankSelectionProblem(paymentMethod,selectedPayroll.currency === "USD" ? "USD" : "IQD",paymentBank,paymentMethod==="bank_transfer")) return;
    paymentRequest.current ??= crypto.randomUUID();
    paymentSubmitting.current = true;
    markPaidMutation.mutate({
      requestId:paymentRequest.current,
      ...(bankEnabled && paymentMethod === "bank_transfer" && paymentBank ? {bank:paymentBank} : {}),
      ids: [selectedPayroll.id],
      paymentMethod,
      paymentReference: paymentMethod === "bank_transfer" ? paymentReference.trim() : undefined,
    });
  };
  const submitReversal = () => {
    if (!selectedPayroll || !voidPaymentMutation || reversalSubmitting.current || voidPaymentMutation.isPending || reversalReason.trim().length < 3) return;
    reversalSubmitting.current = true;
    voidPaymentMutation.mutate({ id: selectedPayroll.id, reason: reversalReason.trim(), reversalDate });
  };

  const listContent = payrollQuery.isLoading ? (
    <div className="space-y-3" aria-label={text("جارٍ تحميل مسير الرواتب", "Loading payrolls")}>
      {[1, 2, 3].map((item) => <div key={item} className="counter-panel h-16 animate-pulse rounded-[8px]" />)}
    </div>
  ) : payrollQuery.isError ? (
    <section className="counter-panel hr-payroll-query-state rounded-[8px] p-5" aria-live="polite">
      <h2 className="font-semibold text-foreground">{text("تعذر تحميل قائمة المسيرات", "Unable to load payrolls")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{text("لم تعرض الواجهة قيماً مالية بديلة أو أصفاراً غير مؤكدة.", "No substitute amounts or unverified zero values are displayed.")}</p>
      <Button type="button" variant="outline" className="mt-4 h-11 rounded-[8px]" onClick={() => void payrollQuery.refetch?.()}>{text("إعادة المحاولة", "Retry")}</Button>
    </section>
  ) : payrolls.length === 0 ? (
    <section className="counter-panel hr-payroll-empty rounded-[8px] p-6 text-center">
      <WalletCards className="mx-auto h-10 w-10 text-[var(--counter-muted)]" aria-hidden="true" />
      <h2 className="mt-3 font-semibold text-foreground">{text("لا توجد مسيرات لهذه الفترة", "No payrolls for this period")}</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{text("تحديث القائمة يقرأ السجلات فقط. يمكن للمدير تشغيل الاحتساب غير المدمر لإنشاء المسيرات أو تحديث المسودات التلقائية.", "Refresh reads records only. A manager may run the existing non-destructive calculation to create payrolls or update automatic drafts.")}</p>
      {payrollManager ? (
        <Button data-payroll-generate type="button" className="counter-action-primary mt-4 h-11 rounded-[8px]" onClick={() => generateMutation.mutate({ month, year })} disabled={generateMutation.isPending} aria-busy={generateMutation.isPending}>
          {generateMutation.isPending ? <Spinner className="ms-1.5 h-4 w-4" /> : <Calculator className="ms-1.5 h-4 w-4" />}
          {generateMutation.isPending ? text("جارٍ الاحتساب...", "Calculating…") : text("احتساب الفترة غير المدمر", "Non-destructive period calculation")}
        </Button>
      ) : null}
    </section>
  ) : (
    <div className="hr-payroll-review-layout">
      <section className="counter-panel hr-payroll-list rounded-[8px]" aria-labelledby="hr-payroll-list-title">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--counter-grid)] px-4 py-3 sm:px-5">
          <div>
            <h2 id="hr-payroll-list-title" className="font-semibold text-foreground">{text("قائمة المسيرات", "Payroll review")}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{text("اختر مسيراً لعرض مكوناته وسجل موظفه وأفعاله المناسبة.", "Select a payroll to review stored components, the employee statement and state-specific actions.")}</p>
          </div>
          <CurrencyTotals payrolls={payrolls} />
        </div>
        <div className="milon-v8-scroll overflow-x-auto" tabIndex={0} role="region" aria-label={text("جدول سجلات الرواتب", "Payroll records table")}>
          <table className="w-full min-w-[620px] text-base" data-slot="table">
            <thead>
              <tr className="border-b border-[var(--counter-line)] bg-[var(--counter-bar)] text-start text-xs text-muted-foreground">
                <th scope="col" className="px-4 py-3 font-medium">{text("الموظف", "Employee")}</th>
                <th scope="col" className="px-4 py-3 text-end font-medium">{text("الاستحقاق", "Stored entitlement")}</th>
                <th scope="col" className="px-4 py-3 text-end font-medium">{text("العملة", "Currency")}</th>
                <th scope="col" className="px-4 py-3 text-center font-medium">{text("الحالة", "Status")}</th>
                <th scope="col" className="px-4 py-3 text-end font-medium"><span className="sr-only">{text("تفاصيل المسير", "Payroll details")}</span></th>
              </tr>
            </thead>
            <tbody>
              {payrolls.map((payroll) => (
                <tr key={payroll.id} className="border-b border-[var(--counter-grid)] last:border-0 hover:bg-[var(--counter-hover)]">
                  <td className="px-4 py-3 font-medium text-foreground"><p dir="auto">{payroll.employeeName?.trim() ? payrollName(payroll) : text("اسم غير متاح", "Name unavailable")}</p><p className="mt-1 break-all text-sm font-normal text-muted-foreground">{text("معرّف الموظف:", "Employee ID:")} <bdi dir="ltr">{payroll.employeeId}</bdi></p></td>
                  <td className="counter-num px-4 py-3 text-end font-semibold text-foreground"><bdi dir="ltr">{formatStoredMoney(payroll.netSalary, payroll.currency)}</bdi></td>
                  <td className="counter-num px-4 py-3 text-end text-xs" dir="ltr">{typeof payroll.currency === "string" ? payroll.currency : uiCopy("غير متاح")}</td>
                  <td className="px-4 py-3 text-center"><PayrollStatus status={payroll.status} /></td>
                  <td className="px-4 py-3 text-end">
                    <Button type="button" variant="ghost" className="h-11 rounded-[8px] text-[var(--counter-navy)]" onClick={() => openDetail(payroll)}>
                      {text("التفاصيل", "Details")} <ChevronLeft className="pearl-hr-navigation-chevron h-4 w-4" aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {payrollManager && draftCount > 0 ? (
        <aside className="hr-payroll-draft-context rounded-[8px] border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-4" aria-labelledby="hr-payroll-drafts-title">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="hr-payroll-drafts-title" className="font-semibold text-foreground">{text("مسودات الفترة", "Period drafts")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{draftCount} {text("مسودة قابلة للمراجعة قبل الاعتماد. لا يُصرف أي كشف من هذه الحالة.", "drafts can be reviewed before confirmation. Draft payrolls cannot be paid.")}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button data-payroll-review-legacy type="button" variant="outline" className="h-11 rounded-[8px]" onClick={legacyReviewDialogBehavior ? openRecalculationConfirmation : openReview} disabled={generateMutation.isPending || confirmMutation.isPending}>
                {text("مراجعة المسودات", "Review drafts")}
              </Button>
              <Button data-payroll-confirm type="button" className="counter-action-primary h-11 rounded-[8px]" onClick={() => void confirmDrafts()} disabled={confirmMutation.isPending} aria-busy={confirmMutation.isPending}>
                {confirmMutation.isPending ? <Spinner className="ms-1.5 h-4 w-4" /> : <CheckCircle2 className="ms-1.5 h-4 w-4" />}
                {confirmMutation.isPending ? text("جارٍ الاعتماد...", "Confirming…") : text(uiCopy`اعتماد المسودات (${draftCount})`, `Confirm drafts (${draftCount})`)}
              </Button>
            </div>
          </div>
        </aside>
      ) : null}
    </div>
  );

  return (
    <div className="hr-workspace hr-payroll-workspace space-y-4">
      <section className="counter-panel hr-payroll-period rounded-[8px]" aria-labelledby="hr-payroll-period-title">
        <div className="flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
            <div>
              <p className="counter-eyebrow">{text("الفترة ومسير الموظفين", "Period & employee payrolls")}</p>
              <p id="hr-payroll-period-title" className="mt-1 text-sm text-muted-foreground">{displayMonths[month - 1]} <bdi dir="ltr">{year}</bdi> · {text("تحديث القائمة يجلب السجلات فقط؛ لا يحتسب ولا يغيّر مسودة.", "Refresh reads records only; it does not calculate or change drafts.")}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2" aria-label={text("اختيار فترة الرواتب", "Payroll period")}>
              <Select value={month.toString()} onValueChange={(value) => changeMonth(Number(value))}>
                <SelectTrigger className="h-11 w-[128px] rounded-[8px]" aria-label={text("شهر الرواتب", "Payroll month")}><SelectValue /></SelectTrigger>
                <SelectContent>{displayMonths.map((name, index) => <SelectItem key={name} value={String(index + 1)}>{name}</SelectItem>)}</SelectContent>
              </Select>
              <Input type="number" value={year} onChange={(event) => changeYear(Number(event.target.value))} className="h-11 w-[100px] rounded-[8px]" min={2020} max={2100} aria-label={text("سنة الرواتب", "Payroll year")} />
              <Button data-payroll-refresh-list type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => void payrollQuery.refetch?.()} disabled={payrollQuery.isFetching} aria-busy={payrollQuery.isFetching}>
                <RefreshCw className={`ms-1.5 h-4 w-4 ${payrollQuery.isFetching ? "animate-spin" : ""}`} />
                {text("تحديث القائمة", "Refresh list")}
              </Button>
              {payrollManager && payrolls.length > 0 ? (
                <Button data-payroll-generate data-payroll-refresh-drafts={draftCount > 0 ? "" : undefined} type="button" className="counter-action-primary h-11 rounded-[8px]" onClick={() => generateMutation.mutate({ month, year })} disabled={generateMutation.isPending} aria-busy={generateMutation.isPending}>
                  {generateMutation.isPending ? <Spinner className="ms-1.5 h-4 w-4" /> : <Calculator className="ms-1.5 h-4 w-4" />}
                  {generateMutation.isPending ? text("جارٍ إعداد الكشوف...", "Preparing payrolls…") : text("إعداد كشوف الفترة", "Prepare period payrolls")}
                </Button>
              ) : null}
              {reportAllowed ? (
                <div className="hr-payroll-evidence-actions flex gap-2" role="group" aria-label={text("دليل الحضور والتقارير — عند الطلب فقط", "Attendance evidence and reports — on request only")}>
                  <Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => setDeductionReportTarget({})} data-open-daily-deductions>{text("تفاصيل الخصم", "Attendance evidence")}</Button>
                  <ExportButton label={text("PDF للفترة", "Period PDF")} kind="pdf" busy={exporting === "all-pdf"} disabled={Boolean(exporting)} onClick={() => void exportReport("pdf")} />
                  <ExportButton label={text("Excel للفترة", "Period Excel")} kind="xlsx" busy={exporting === "all-xlsx"} disabled={Boolean(exporting)} onClick={() => void exportReport("xlsx")} />
                </div>
              ) : null}
            </div>
          </div>
          <div className="hr-payroll-period-status border-t border-[var(--counter-grid)] pt-3 text-xs text-muted-foreground" aria-live="polite">
            {payrollQuery.isFetching ? text("جارٍ قراءة قائمة المسيرات…", "Reading payrolls…") : payrollQuery.isError ? text("تعذر التحقق من حالة القائمة.", "List status could not be verified.") : text(uiCopy`${payrolls.length} مسير محفوظ لهذه الفترة.`, `${payrolls.length} stored payrolls for this period.`)}
            {reportAllowed ? text(" التقرير يطلب قراءة حديثة مستقلة ولا يستخدم القائمة كبديل.", " Reports require an independent fresh read, not substitute list data.") : null}
          </div>
        </div>
      </section>

      {task === "detail" && selectedPayroll ? (
        <section className="counter-panel hr-payroll-detail rounded-[8px]" aria-labelledby="hr-payroll-detail-title">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--counter-grid)] p-4 sm:p-5">
            <div>
              <p className="counter-eyebrow">{text("تفاصيل المسير", "Payroll details")}</p>
              <h2 id="hr-payroll-detail-title" className="text-lg font-semibold text-foreground" dir="auto">{employeeStatement.data?.employee?.name || (selectedPayroll.employeeName?.trim() ? payrollName(selectedPayroll) : text("اسم غير متاح", "Name unavailable"))}</h2>
              <p className="mt-1 break-all text-sm text-muted-foreground">{text("معرّف الموظف:", "Employee ID:")} <bdi dir="ltr">{selectedPayroll.employeeId}</bdi></p>
              <div className="mt-2 flex flex-wrap items-center gap-2"><PayrollStatus status={selectedPayroll.status} /><span className="text-xs text-muted-foreground">{selectedPayroll.status === "confirmed" || selectedPayroll.status === "paid" ? text("هذا السجل مقفل مالياً وفق حالته.", "This record is financially locked according to its status.") : text("المسودة تبقى خاضعة لعقد الرواتب الحالي.", "The draft remains subject to the existing payroll contract.")}</span></div>
            </div>
            <Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => { closePayment(); closeReversal(); setSelectedPayrollId(null); setTask("list"); }}>
              {text("إغلاق التفاصيل", "Close details")}
            </Button>
          </div>
          <div className="space-y-6 p-4 sm:p-5">
            <section className="grid gap-px overflow-hidden rounded-[8px] border border-[var(--counter-grid)] bg-[var(--counter-grid)] sm:grid-cols-2 lg:grid-cols-3" aria-label={text("مكونات كشف الراتب", "Stored payroll components")}>
              {[
                [text("الراتب الأساسي", "Base salary"), selectedPayroll.baseSalary, ""],
                [text("الإضافي", "Overtime pay"), selectedPayroll.overtimePay, "+"],
                [text("المكافآت", "Bonuses"), selectedPayroll.bonuses, "+"],
                [text("الخصومات", "Deductions"), selectedPayroll.deductions, "-"],
                [text("الاستحقاق قبل السلف", "Compensation before advance recovery"), payrollCurrencyAmount(selectedPayroll.netSalary) + payrollCurrencyAmount(selectedPayroll.advancesDeducted), ""],
                [text("السلف المخصومة", "Deducted advances"), selectedPayroll.advancesDeducted, "-"],
                [text("صافي الاستحقاق", "Net entitlement"), selectedPayroll.netSalary, ""],
              ].map(([label, amount, sign]) => (
                <div key={label as string} className="bg-[var(--counter-panel)] p-4">
                  <p className="text-xs text-muted-foreground">{label as string}</p>
                  <p className="counter-num mt-1 text-base font-semibold text-foreground"><bdi dir="ltr">{sign ? formatSignedMoney(amount as any, selectedPayroll.currency, sign as "+" | "-") : formatStoredMoney(amount as any, selectedPayroll.currency)}</bdi></p>
                </div>
              ))}
            </section>
            <p data-payroll-compensation-policy className="text-sm text-muted-foreground">{text("استرداد السلفة تسوية لدين الموظف وليس تخفيضاً لتكلفة الراتب. يسجل التقرير المالي الاستحقاق قبل السلف عند الصرف، والعكس في تاريخه دون محو الفترة الأصلية. هذا الكشف يعرض القيم الحالية وليس سجل أحداث التكلفة التاريخية.", "Advance recovery settles employee debt; it does not reduce payroll cost. Financial reports recognize compensation before recovery at payment and the reversal on its own date, preserving the original period. This payroll shows current values, not historical cost events.")}</p>

            <section className="hr-payroll-detail-actions rounded-[8px] border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-4" aria-labelledby="hr-payroll-actions-title">
              <h3 id="hr-payroll-actions-title" className="font-semibold text-foreground">{text("إجراءات هذا المسير", "This payroll’s actions")}</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{text("تظهر الأفعال المتاحة لحالة هذا الصف فقط، ولا يمكن صرف مسودة أو تجاوز قفل الدورة. لا تستنتج الواجهة أن مسيرًا جاهز؛ يتحقق الخادم عند الطلب من أي مراجعة حضور معلقة ثم يرفض الاعتماد أو الصرف برسالة دقيقة إن لم تُعالج.", "Only actions for this row’s status are shown. Drafts cannot be paid and locks cannot be bypassed. This view does not certify readiness: the server checks outstanding attendance reviews and rejects confirmation or payment if unresolved.")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {payrollManager && selectedPayroll.status === "draft" && updateSalaryMutation ? <Button data-payroll-edit type="button" variant="outline" onClick={() => setSalaryEdit({ id: selectedPayroll.id, bonuses: String(selectedPayroll.bonuses ?? ""), deductions: String(selectedPayroll.deductions ?? ""), notes: "" })}>{text("تعديل المسودة", "Edit draft")}</Button> : null}
                {payrollManager && selectedPayroll.status === "confirmed" ? (
                  <Button data-payroll-pay type="button" className="counter-action-primary h-11 rounded-[8px]" onClick={openPayment}>
                    <Banknote className="ms-1.5 h-4 w-4" />{text("تسجيل الصرف", "Record payment")}
                  </Button>
                ) : null}
                {payrollManager && selectedPayroll.status === "paid" && voidPaymentMutation ? (
                  <Button data-payroll-reverse type="button" variant="outline" className="h-11 rounded-[8px] border-[var(--pearl-hr-danger)]/40 text-[var(--pearl-hr-danger)] hover:bg-[var(--pearl-hr-danger-soft)]" onClick={openReversal}>
                    <RotateCcw className="ms-1.5 h-4 w-4" />{text("عكس صرف موثق", "Documented payment reversal")}
                  </Button>
                ) : null}
                {reportAllowed ? (
                  <>
                    <Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => setDeductionReportTarget({ employeeId: selectedPayroll.employeeId })} data-open-employee-deductions>{text("لماذا خُصم من هذا الموظف؟", "Why was this employee’s pay deducted?")}</Button>
                    <ExportButton compact label={text("PDF للموظف", "Employee PDF")} kind="pdf" busy={exporting === `employee-${selectedPayroll.employeeId}-pdf`} disabled={Boolean(exporting)} onClick={() => void exportReport("pdf", selectedPayroll.employeeId)} />
                    <ExportButton compact label={text("Excel للموظف", "Employee Excel")} kind="xlsx" busy={exporting === `employee-${selectedPayroll.employeeId}-xlsx`} disabled={Boolean(exporting)} onClick={() => void exportReport("xlsx", selectedPayroll.employeeId)} />
                  </>
                ) : null}
              </div>
            </section>

            {employeeStatement.isLoading || employeeStatement.isFetching ? (
              <div className="h-36 animate-pulse rounded-[8px] border border-[var(--counter-grid)] bg-[var(--counter-bar)]" aria-label={uiCopy("جارٍ تحميل بيان الموظف")} />
            ) : employeeStatement.isError ? (
              <section className="rounded-[8px] border border-[var(--pearl-hr-danger)]/35 bg-[var(--pearl-hr-danger-soft)] p-4">
                <h3 className="font-semibold text-[var(--pearl-hr-danger)]">{text("تعذر تحميل بيان الموظف", "Unable to load employee statement")}</h3>
                <p className="mt-1 text-sm text-[var(--pearl-hr-danger)]">{text("بقيت تفاصيل المسير المخزنة ظاهرة، ولم تستبدل الواجهة البيان ببيانات قائمة الرواتب.", "Stored payroll details remain visible. The statement has not been replaced with payroll-list data.")}</p>
                <Button type="button" variant="outline" className="mt-3 h-11 rounded-[8px]" onClick={() => void employeeStatement.refetch?.()}>{text("إعادة المحاولة", "Retry")}</Button>
              </section>
            ) : <StatementTable statement={employeeStatement.data} />}
          </div>
        </section>
      ) : task === "review" ? (
        <section className="counter-panel hr-payroll-review rounded-[8px]" aria-labelledby="hr-payroll-review-title">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--counter-grid)] p-4 sm:p-5">
            <div>
              <p className="counter-eyebrow">{text("مراجعة مسودات الفترة", "Review period drafts")}</p>
              <h2 id="hr-payroll-review-title" className="text-lg font-semibold text-foreground">{displayMonths[month - 1]} {year}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{text("هذه مهمة فترة واحدة؛ لا تغيّر كشفاً معتمداً أو مدفوعاً ولا تصرف راتباً.", "This is a single-period review. It does not change confirmed or paid payrolls or pay a salary.")}</p>
            </div>
            <Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => setTask("list")}>{text("إغلاق المراجعة", "Close review")}</Button>
          </div>
          <div className="space-y-4 p-4 sm:p-5">
            <ReviewReasons metadata={reviewMetadata} />
            <div className="rounded-[8px] border border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-warning-soft)] p-4 text-sm leading-7 text-[var(--pearl-hr-warning)]">
              {text("إعادة الحساب تستبدل مكونات الحضور والمكافآت والخصومات للمسودات التي يحددها العقد فقط. يحفظ العقد الراتب الأساسي، السلف المخصومة، العملة، والملاحظات البشرية، ويسجل قبل/بعد في أثر التدقيق وبنفس تسلسل القفل القائم.", "Recalculation replaces attendance, bonus and deduction components only for drafts selected by the existing contract. Base salary, deducted advances, currency and human notes are preserved, with before/after audit evidence and the existing locking order.")}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button data-payroll-review-legacy type="button" className="counter-action-primary h-11 rounded-[8px]" onClick={openRecalculationConfirmation} disabled={!payrollManager || draftCount === 0 || generateMutation.isPending}>
                {text("مراجعة أثر إعادة الحساب", "Review recalculation impact")}
              </Button>
              {payrollManager && draftCount > 0 ? (
                <Button data-payroll-confirm type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => void confirmDrafts()} disabled={confirmMutation.isPending} aria-busy={confirmMutation.isPending}>
                  {text("اعتماد المسودات", "Confirm drafts")} ({draftCount})
                </Button>
              ) : null}
            </div>
          </div>
        </section>
      ) : listContent}

      {reportAllowed && deductionReportTarget ? <Dialog open onOpenChange={(open) => { if (!open) setDeductionReportTarget(null); }}>
        <DialogContent className="pearl-hr-dialog w-[calc(100vw-2rem)] max-w-[1200px] max-h-[90vh] overflow-y-auto rounded-[8px]">
          <DialogHeader><DialogTitle>{text("تقرير الخصم اليومي", "Daily deduction evidence")} — {displayMonths[month - 1]} {year}</DialogTitle><DialogDescription>{text("قراءة مستقلة للوقت والقاعدة والمبلغ؛ لا تعيد حساب الراتب أو تغيّر خصماً محفوظاً.", "Independent evidence of time, rules and amounts. It does not recalculate salary or change stored deductions.")}</DialogDescription></DialogHeader>
          <Suspense fallback={<p className="p-4 text-sm" role="status">{text("جارٍ تحميل شاشة تفاصيل الخصم...", "Loading deduction evidence…")}</p>}><HRDailyDeductionReport month={month} year={year} employeeId={deductionReportTarget.employeeId} /></Suspense>
          <DialogFooter><Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => setDeductionReportTarget(null)}>{text("إغلاق التقرير", "Close report")}</Button></DialogFooter>
        </DialogContent>
      </Dialog> : null}

      <Dialog open={Boolean(draftReviewPeriod)} onOpenChange={(open) => {
        if (generateMutation.isPending) return;
        if (!open) { setDraftReviewPeriod(null); setAcknowledgeDraftReset(false); }
      }}>
        <DialogContent className="pearl-hr-dialog max-w-2xl rounded-[8px]">
          <DialogHeader>
            <DialogTitle>{text("تأكيد إعادة حساب المسودات", "Confirm draft recalculation")} — {draftReviewPeriod ? `${displayMonths[draftReviewPeriod.month - 1]} ${draftReviewPeriod.year}` : ""}</DialogTitle>
            <DialogDescription>{text("تأكيد واحد للتغيير المقصود على المسودات فقط.", "One explicit confirmation for changes to drafts only.")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm leading-7">
            <ReviewReasons metadata={reviewMetadata} />
            <p className="rounded-[8px] bg-[var(--pearl-hr-warning-soft)] p-3 text-[var(--pearl-hr-warning)]">{text("قد تُستبدل تعديلاتك اليدوية على الإضافي والمكافآت والخصومات بسجلات الفترة الحالية. تبقى الكشوف المقفلة، والراتب الأساسي، والسلف المخصومة، والعملة، والملاحظات محفوظة وفق العقد، ويسجل أثر التدقيق قبل/بعد.", "Manual overtime, bonus and deduction edits may be replaced with current-period records. Locked payrolls, base salary, deducted advances, currency and notes are preserved under the contract, with before/after audit evidence.")}</p>
            <label className="flex cursor-pointer items-start gap-3 rounded-[8px] border border-[var(--counter-grid)] p-3">
              <Checkbox id="acknowledge-payroll-draft-reset" checked={acknowledgeDraftReset} onCheckedChange={(checked) => setAcknowledgeDraftReset(checked === true)} disabled={generateMutation.isPending} className="mt-1" />
              <span>{text("أوافق على إعادة حساب مسودات هذه الفترة بعد مراجعة الأثر، من دون تغيير الكشوف المقفلة أو خصم السلف مرة أخرى.", "I approve recalculating this period’s drafts after reviewing the impact, without changing locked payrolls or deducting advances again.")}</span>
            </label>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className="h-11 rounded-[8px]" disabled={generateMutation.isPending} onClick={() => { setDraftReviewPeriod(null); setAcknowledgeDraftReset(false); }}>{text("إلغاء", "Cancel")}</Button>
            <Button data-payroll-reviewed-recalculate type="button" className="counter-action-primary h-11 rounded-[8px]" disabled={!acknowledgeDraftReset || generateMutation.isPending} aria-busy={generateMutation.isPending} onClick={() => void recalculateReviewedDrafts()}>
              {generateMutation.isPending ? text("جارٍ إعادة الحساب...", "Recalculating…") : text("تأكيد إعادة حساب المسودات", "Confirm draft recalculation")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(salaryEdit && salaryEdit.id === selectedPayroll?.id)} onOpenChange={(open) => { if (!open && !updateSalaryMutation?.isPending) setSalaryEdit(null); }}>
        <DialogContent className="pearl-hr-dialog max-w-lg rounded-[8px]">
          <DialogHeader><DialogTitle>{text("تعديل مسودة الراتب", "Edit payroll draft")}</DialogTitle><DialogDescription>{text("التعديل قبل الاعتماد فقط. إذا انخفض الاستحقاق يحرر الخادم الاسترداد الزائد إلى السلفة الأصلية. لا يغيّر راتباً مصروفاً أو تكلفة تاريخية.", "Drafts only. If compensation falls, the server releases excess recovery back to its source advance. Paid payrolls and historical cost are not changed.")}</DialogDescription></DialogHeader>
          {salaryEdit ? <div className="space-y-3">
            <Label htmlFor="payroll-edit-bonuses">{text("المكافآت", "Bonuses")}</Label><Input id="payroll-edit-bonuses" inputMode="numeric" value={salaryEdit.bonuses} disabled={updateSalaryMutation?.isPending} onChange={e => setSalaryEdit({ ...salaryEdit, bonuses: e.target.value })} />
            <Label htmlFor="payroll-edit-deductions">{text("الخصومات", "Deductions")}</Label><Input id="payroll-edit-deductions" inputMode="numeric" value={salaryEdit.deductions} disabled={updateSalaryMutation?.isPending} onChange={e => setSalaryEdit({ ...salaryEdit, deductions: e.target.value })} />
            <Label htmlFor="payroll-edit-notes">{text("سبب التعديل", "Adjustment reason")}</Label><Textarea id="payroll-edit-notes" maxLength={500} value={salaryEdit.notes} disabled={updateSalaryMutation?.isPending} onChange={e => setSalaryEdit({ ...salaryEdit, notes: e.target.value })} />
          </div> : null}
          <DialogFooter><Button variant="outline" disabled={updateSalaryMutation?.isPending} onClick={() => setSalaryEdit(null)}>{text("إلغاء", "Cancel")}</Button><Button data-payroll-save-edit disabled={!validSalaryEdit || updateSalaryMutation?.isPending} onClick={submitSalaryEdit}>{text("حفظ تعديل المسودة", "Save draft adjustment")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(selectedPayroll && paymentTargetId === selectedPayroll.id)} onOpenChange={(open) => { if (!open) closePayment(); }}>
        <DialogContent className="pearl-hr-dialog max-w-lg rounded-[8px]">
          <DialogHeader>
            <DialogTitle>{text("تأكيد صرف المسير", "Confirm payroll payment")}</DialogTitle>
            <DialogDescription>{text("يسجل الصرف لهذا الصف المعتمد فقط، مع الأثر المالي والتدقيقي اللذين يفرضهما العقد. فتح هذه النافذة ليس دليلاً على الجاهزية؛ يعيد الخادم التحقق من المراجعات المعلقة قبل الصرف.", "Records payment for this confirmed row only, with the required financial and audit effects. Opening this dialog is not proof of readiness; the server checks outstanding reviews again before payment.")}</DialogDescription>
          </DialogHeader>
          {selectedPayroll ? <div className="space-y-4">
            <div className="rounded-[8px] border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 text-sm">
              <span className="text-muted-foreground">{text("الاستحقاق:", "Entitlement:")} </span><strong className="counter-num text-foreground"><bdi dir="ltr">{formatStoredMoney(selectedPayroll.netSalary, selectedPayroll.currency)}</bdi></strong>
            </div>
            <div className="space-y-2">
              <Label htmlFor="payroll-payment-method">{text("طريقة الصرف", "Payment method")}</Label>
              <Select value={paymentMethod} onValueChange={(value: "cash" | "bank_transfer") => { setPaymentMethod(value); if (value === "cash") setPaymentReference(""); }}>
                <SelectTrigger id="payroll-payment-method" className="h-11 w-full rounded-[8px]"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="cash">{text("نقد من القاصة", "Cash from register")}</SelectItem><SelectItem value="bank_transfer">{text("تحويل بنكي", "Bank transfer")}</SelectItem></SelectContent>
              </Select>
            </div>
            {bankEnabled && <BankDocumentControl enabled disabled={markPaidMutation.isPending} currency={selectedPayroll?.currency === "USD" ? "USD" : "IQD"} paymentMethod={paymentMethod} value={paymentBank} onChange={setPaymentBank} required />}
            {paymentMethod === "bank_transfer" ? (
              <div className="space-y-2">
                <Label htmlFor="payroll-transfer-reference">{text("مرجع التحويل البنكي", "Bank transfer reference")}</Label>
                <Input id="payroll-transfer-reference" name="paymentReference" value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} placeholder={text("3 أحرف على الأقل", "At least 3 characters")} className="h-11 rounded-[8px]" />
              </div>
            ) : <p className="text-xs leading-5 text-muted-foreground">{text("الصرف النقدي يستمر عبر قيد القاصة الموجود؛ لا تنشئ هذه الشاشة قيداً بديلاً.", "Cash payment uses the existing register entry. This screen does not create a substitute entry.")}</p>}
          </div> : null}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className="h-11 rounded-[8px]" disabled={markPaidMutation.isPending} onClick={closePayment}>{text("إلغاء", "Cancel")}</Button>
            <Button data-payroll-confirm-payment type="button" className="counter-action-primary h-11 rounded-[8px]" disabled={!selectedPayroll || markPaidMutation.isPending || (paymentMethod === "bank_transfer" && paymentReference.trim().length < 3)} aria-busy={markPaidMutation.isPending} onClick={submitPayment}>
              {markPaidMutation.isPending ? text("جارٍ تسجيل الصرف...", "Recording payment…") : text("تأكيد الصرف", "Confirm payment")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(selectedPayroll && reversalTargetId === selectedPayroll.id)} onOpenChange={(open) => { if (!open) closeReversal(); }}>
        <DialogContent className="pearl-hr-dialog max-w-lg rounded-[8px]">
          <DialogHeader>
            <DialogTitle>{text("تأكيد عكس صرف المسير", "Confirm payroll payment reversal")}</DialogTitle>
            <DialogDescription>{text("لا يحذف العكس سجل الصرف الأصلي؛ يعيد المسير إلى معتمد للصرف ويترك أثر العكس المالي والتدقيقي.", "Reversal does not delete the original payment. It returns the payroll to confirmed for payment and records financial and audit reversal evidence.")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2"><Label htmlFor="payroll-reversal-date">{text("تاريخ العكس", "Reversal date")}</Label><Input id="payroll-reversal-date" type="date" value={reversalDate} onChange={(event) => setReversalDate(event.target.value)} className="h-11 rounded-[8px]" /></div>
            <div className="space-y-2"><Label htmlFor="payroll-reversal-reason">{text("سبب العكس", "Reversal reason")}</Label><Textarea id="payroll-reversal-reason" value={reversalReason} onChange={(event) => setReversalReason(event.target.value)} rows={3} placeholder={text("سبب موثق، 3 أحرف على الأقل", "Documented reason, at least 3 characters")} /></div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className="h-11 rounded-[8px]" disabled={Boolean(voidPaymentMutation?.isPending)} onClick={closeReversal}>{text("إلغاء", "Cancel")}</Button>
            <Button data-payroll-confirm-reversal type="button" variant="destructive" className="h-11 rounded-[8px]" disabled={!selectedPayroll || !voidPaymentMutation || Boolean(voidPaymentMutation.isPending) || reversalReason.trim().length < 3} aria-busy={voidPaymentMutation?.isPending} onClick={submitReversal}>
              {voidPaymentMutation?.isPending ? text("جارٍ تسجيل العكس...", "Recording reversal…") : text("تأكيد عكس الصرف", "Confirm payment reversal")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
