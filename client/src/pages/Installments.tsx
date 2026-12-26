import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";
import "@/styles/pearl-08-debts.css";
import { formatDate } from "@/lib/formatDate";
/**
 * Installments Page (الأقساط)
 * Professional installment sales management with contract tracking and payment recording
 */
import { useState, useMemo, useRef, useEffect } from "react";
import { PosCustomerPicker } from "@/components/sales/pos/PosCustomerPicker";
import type { PosCustomerProfile } from "@/components/sales/pos/customerDirectoryContract";
import { trpc } from "@/lib/trpc";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  CreditCard,
  Plus,
  Search,
  DollarSign,
  Banknote,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Phone,
  User,
  FileText,
  Calendar,
  X,
  ChevronDown,
  ChevronUp,
  Receipt,
  Ban,
  Eye,
} from "lucide-react";
import { toast } from "sonner";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { businessDate } from "@shared/businessDate";
import { suggestedInstallmentPayment } from "@shared/installmentPaymentSuggestion";
import { FinancialStatementDialog } from "@/components/FinancialStatementDialog";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { FinancialFormLayout } from "@/components/financial-forms/FinancialFormLayout";

const formatAmount = (amount: string | number, currency: string) => {
  const num = typeof amount === "string" ? parseFloat(amount) : amount;
  if (currency === "USD") return `$${num.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  return `${num.toLocaleString("en-US")} IQD`;
};

const createStatusConfig = (text: (ar: string, en: string) => string): Record<string, { label: string; color: string; icon: any; bg: string }> => ({
  active: { label: text("نشط", "Active"), color: "milon-v8-status--neutral", icon: Clock, bg: "bg-[var(--milon-surface)] border-[var(--milon-line)]" },
  completed: { label: text("مكتمل", "Completed"), color: "milon-v8-status--success", icon: CheckCircle2, bg: "bg-[var(--milon-surface)] border-[var(--milon-line)]" },
  overdue: { label: text("متأخر", "Overdue"), color: "milon-v8-status--danger", icon: AlertTriangle, bg: "bg-[var(--milon-surface)] border-[var(--milon-line)]" },
  cancelled: { label: text("ملغي", "Cancelled"), color: "milon-v8-status--neutral", icon: Ban, bg: "bg-[var(--milon-surface)] border-[var(--milon-line)]" },
});

/** Show IQD and USD separately; never add the two currencies together. */
function formatCurrencyPair(totals?: { IQD: number; USD: number }) {
  if (!totals) return "—";
  const parts: string[] = [];
  if (totals.IQD || !totals.USD) parts.push(`${totals.IQD.toLocaleString("en-US")} IQD`);
  if (totals.USD) parts.push(`$${totals.USD.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  return parts.join(" · ");
}

export default function Installments({ targetId, startPayment = false, onSettled }: { targetId?: string; startPayment?: boolean; onSettled?: () => void } = {}) {
  const { canView, canManage } = usePermissions();
  const { text, isRtl } = useWorkspaceLanguage();
  const statusConfig = createStatusConfig(text);
  const canReadInstallments = canView("installments");
  const canManageInstallments = canManage("installments");
  const [selectedProfile, setSelectedProfile] = useState<PosCustomerProfile | null>(null);
  const workflow = trpc.customerDirectory?.workflowAvailability?.useQuery({ scope: "installment" }, { enabled: canManageInstallments && !targetId });
  const profileRequired = workflow?.data?.required === true;
  const profileAvailable = workflow?.data?.enabled === true;
  const workflowUnready = !!workflow && (workflow.isLoading || workflow.isError || !workflow.data);
  const openedTarget = useRef<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [listOffset, setListOffset] = useState(0);
  const pageSize = 50;
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [showPaymentDialog, setShowPaymentDialog] = useState(false);
  const [showDetailsDialog, setShowDetailsDialog] = useState(false);
  const [selectedInstallmentId, setSelectedInstallmentId] = useState<string>(targetId || "");
  const [statement, setStatement] = useState<{ id: string; key: number; open: boolean } | null>(null);
  const statementSequence = useRef(0);
  const statementSession = useRef<{ key: number; open: boolean; opener: HTMLButtonElement | null; href: string } | null>(null);
  const detailsOpener = useRef<{ id: string; button: HTMLButtonElement } | null>(null);
  const detailsHandedOff = useRef(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const paymentRequests = useRef(new Map<string, string>());

  // Form state
  const [formData, setFormData] = useState({
    customerName: "",
    customerPhone: "",
    itemDescription: "",
    currency: "IQD" as "IQD" | "USD",
    totalPrice: "",
    downPayment: "",
    numberOfMonths: "",
    startDate: businessDate(),
    notes: "",
  });

  // Payment form state
  const bankEnabled=useV5BankEnabled();
  const [paymentBank,setPaymentBank]=useState<BankDocumentSelection>();
  const [paymentData, setPaymentData] = useState<{
    amount: string;
    paymentDate: string;
    paymentMethod: "cash" | "card" | "transfer";
    notes: string;
  }>({
    amount: "",
    paymentDate: businessDate(),
    paymentMethod: "cash",
    notes: "",
  });

  // Queries
  const { data: listData, isLoading, isError: listError, isFetching: listFetching, refetch } = trpc.installments.list.useQuery({
    status: statusFilter === "all" ? "all" : statusFilter as any,
    search: searchQuery.trim() || undefined,
    ...(listOffset ? { offset: listOffset, limit: pageSize } : {}),
  }, { enabled: canReadInstallments && !targetId });
  const { data: stats, isLoading: statsLoading, isError: statsError, isFetching: statsFetching, refetch: refetchStats } = trpc.installments.stats.useQuery(undefined, { enabled: canReadInstallments && !targetId });
  const { data: detailsData, isLoading: detailsLoading, isError: detailsError, isFetching: detailsFetching, refetch: refetchDetails } = trpc.installments.getById.useQuery(
    { id: selectedInstallmentId },
    { enabled: canReadInstallments && !!selectedInstallmentId && (showDetailsDialog || showPaymentDialog || !!targetId) }
  );
  const utils = trpc.useUtils();
  useEffect(() => {
    if (!targetId || !canReadInstallments) return;
    setSelectedInstallmentId(targetId);
  }, [targetId, canReadInstallments]);
  useEffect(() => {
    if (!targetId || detailsData?.installment?.id !== targetId || openedTarget.current === targetId) return;
    openedTarget.current = targetId;
    if (startPayment && canManageInstallments) {
      setPaymentData({ amount: suggestedInstallmentPayment(detailsData.installment), paymentDate: businessDate(), paymentMethod: "cash", notes: "" });
      setShowPaymentDialog(true);
    } else setShowDetailsDialog(true);
  }, [targetId, startPayment, canManageInstallments, detailsData]);

  const invalidateFinancialQueries = () => {
    void utils.installments.list.invalidate();
    void utils.installments.stats.invalidate();
    void utils.installments.statement.invalidate();
    void utils.accounting.statements.invalidate();
    void utils.customerView?.invalidate?.();
    if (selectedInstallmentId) void utils.installments.getById.invalidate({ id: selectedInstallmentId });
    void utils.cashRegister.invalidate();
    void utils.accounting.overview.invalidate();
    void utils.accounting.receivables.invalidate();
    void utils.accounting.reports.period.invalidate();
  };

  // Mutations
  const createMutation = trpc.installments.create.useMutation({
    onSuccess: () => {
      invalidateFinancialQueries();
      if (!targetId) refetch();
      setShowAddDialog(false);
      resetForm();
      toast.success(text("تم إنشاء عقد التقسيط بنجاح", "Installment contract created successfully"));
    },
    onError: (e: any) => { setCreateError(e.message); toast.error(e.message); },
  });

  const addPaymentMutation = trpc.installments.addPayment.useMutation({
    onSuccess: (result) => {
      paymentRequests.current.clear();
      invalidateFinancialQueries();
      if (!targetId) refetch();
      refetchDetails();
      setShowPaymentDialog(false);
      resetPaymentForm();
      onSettled?.();
      if (result.newStatus === "completed") {
        toast.success(text("تم تسجيل الدفعة - العقد مكتمل! 🎉", "Payment recorded — contract completed"));
      } else {
        toast.success(text("تم تسجيل الدفعة بنجاح", "Payment recorded successfully"));
      }
    },
    onError: (e: any) => { setPaymentError(e.message); toast.error(e.message); },
  });

  const updateStatusMutation = trpc.installments.updateStatus.useMutation({
    onSuccess: () => {
      invalidateFinancialQueries();
      if (!targetId) refetch();
      toast.success(text("تم تحديث الحالة", "Status updated"));
    },
    onError: (e: any) => toast.error(e.message),
  });

  const resetForm = () => { setSelectedProfile(null); setFormData({
    customerName: "", customerPhone: "", itemDescription: "",
    currency: "IQD", totalPrice: "", downPayment: "",
    numberOfMonths: "", startDate: businessDate(), notes: "",
  }); };

  const resetPaymentForm = () => setPaymentData({
    amount: "", paymentDate: businessDate(),
    paymentMethod: "cash", notes: "",
  });

  const handleCreateSubmit = () => {
    if (!canManageInstallments || createMutation.isPending) return;
    if (workflowUnready || (profileRequired && (!profileAvailable || !selectedProfile))) {
      setCreateError(text("اختر ملف عميل محفوظ؛ يجب أن يكون دليل العملاء متاحاً", "Select a saved customer; the customer directory must be available"));
      return;
    }
    if (!formData.customerName || !formData.itemDescription || !formData.totalPrice || !formData.numberOfMonths) {
      toast.error(text("يرجى ملء جميع الحقول المطلوبة", "Please fill in all required fields"));
      return;
    }
    const totalPrice = parseFloat(formData.totalPrice);
    const downPayment = parseFloat(formData.downPayment || "0");
    if (downPayment >= totalPrice) {
      toast.error(text("الدفعة الأولى يجب أن تكون أقل من المبلغ الإجمالي؛ استخدم البيع النقدي للدفع الكامل", "The down payment must be less than the total amount; use a cash sale for full payment"));
      return;
    }
    createMutation.mutate({
      customerProfileId: selectedProfile?.id,
      customerName: formData.customerName,
      customerPhone: formData.customerPhone || undefined,
      itemDescription: formData.itemDescription,
      currency: formData.currency,
      totalPrice,
      downPayment,
      numberOfMonths: parseInt(formData.numberOfMonths),
      startDate: formData.startDate,
      notes: formData.notes || undefined,
    });
  };

  const handlePaymentSubmit = () => {
    if (!canManageInstallments || addPaymentMutation.isPending || detailsError || detailsLoading || detailsFetching || detailsData?.installment?.id !== selectedInstallmentId) return;
    if (!paymentData.amount || parseFloat(paymentData.amount) <= 0) {
      toast.error(text("يرجى إدخال مبلغ صحيح", "Enter a valid amount"));
      return;
    }
    if(bankEnabled) { const problem=bankSelectionProblem(paymentData.paymentMethod,detailsData?.installment?.currency === "USD" ? "USD" : "IQD",paymentBank,paymentData.paymentMethod!=="cash"); if(problem) { toast.error(problem); return; } }
    const payment = {
      ...(bankEnabled && paymentData.paymentMethod!=="cash" && paymentBank ? {bank:paymentBank} : {}),
      installmentId: selectedInstallmentId,
      ...(detailsData?.customerProfileId ? { customerProfileId: detailsData.customerProfileId } : {}),
      amount: parseFloat(paymentData.amount),
      paymentDate: paymentData.paymentDate,
      paymentMethod: paymentData.paymentMethod,
      notes: paymentData.notes || undefined,
    };
    // Keep ambiguous/failed submissions replayable, including after reopening
    // the same draft. Different terms are a new collection, never key reuse.
    const signature = JSON.stringify(payment);
    const requestId = paymentRequests.current.get(signature) ?? crypto.randomUUID();
    paymentRequests.current.set(signature, requestId);
    addPaymentMutation.mutate({ ...payment, requestId });
  };

  const openCreateDialog = () => {
    if (!canManageInstallments) return;
    setCreateError(null);
    setShowAddDialog(true);
  };

  const openPaymentDialog = (item: any) => {
    if (!canManageInstallments) return;
    setPaymentError(null);
    setSelectedInstallmentId(item.id);
    // Each opening is a new payment for this contract, not another contract's draft.
    // A rejected submission stays open with its complete draft for retry.
    setPaymentData({
      amount: suggestedInstallmentPayment(item),
      paymentDate: businessDate(),
      paymentMethod: "cash",
      notes: "",
    });
    setShowPaymentDialog(true);
  };

  const markOverdue = (id: string) => {
    if (!canManageInstallments) return;
    updateStatusMutation.mutate({ id, status: "overdue" });
  };

  const openStatement = (id: string, opener: HTMLButtonElement | null) => {
    if (!canReadInstallments) return;
    const key = ++statementSequence.current;
    statementSession.current = { key, open: true, opener, href: window.location.href };
    setStatement({ id, key, open: true });
  };

  const closeStatement = (key: number) => {
    if (statementSession.current?.key !== key) return;
    statementSession.current.open = false;
    // Retain this instance for Radix's animation presence, not a guessed timer.
    // open=false still disables the statement query immediately.
    setStatement(current => current?.key === key ? { ...current, open: false } : current);
  };

  const finishStatementClose = (key: number) => {
    const session = statementSession.current;
    if (!session || session.key !== key || session.open) return;
    statementSession.current = null;
    setStatement(null);
    if (window.location.href === session.href && session.opener?.isConnected && !session.opener.disabled &&
      !session.opener.closest('[hidden], [inert], [aria-hidden="true"]')) session.opener.focus({ preventScroll: true });
  };

  // Calculate monthly payment preview
  const monthlyPreview = useMemo(() => {
    const total = parseFloat(formData.totalPrice || "0");
    const down = parseFloat(formData.downPayment || "0");
    const months = parseInt(formData.numberOfMonths || "0");
    if (Number.isFinite(total) && Number.isFinite(down) && total > 0 && months > 0 && total > down) {
      const unit = formData.currency === "USD" ? 100 : 1;
      return Math.ceil((Math.round(total * unit) - Math.round(down * unit)) / months) / unit;
    }
    return 0;
  }, [formData.totalPrice, formData.downPayment, formData.numberOfMonths, formData.currency]);

  useEffect(() => {
    if (!targetId && listData && !listFetching && !listError && listOffset > 0 && listOffset >= listData.total) {
      setListOffset(Math.floor(Math.max(0, listData.total - 1) / pageSize) * pageSize);
    }
  }, [listData, listFetching, listError, listOffset, targetId]);
  const installments = targetId ? (detailsData?.installment?.id === targetId ? [detailsData.installment] : []) : listData?.items || [];
  const hasFilters = Boolean(searchQuery) || statusFilter !== "all";

  return (
    <div data-milon-page="Installments" className="min-w-0">
      <CounterPage page="installments" className="pearl-08-finance pearl-08-installments milon-v8-page">
        {/* Page Header */}
        <CounterPageHeader
          icon={CreditCard}
          eyebrow={text("التحصيل والمتابعة", "Collection and follow-up")}
          title={text("الأقساط", "Installments")}
          subtitle={text("إدارة عقود البيع بالتقسيط وتتبع الدفعات", "Manage installment contracts and track their independent payments")}
          actions={canManageInstallments && !targetId ? (
              <Button
                onClick={openCreateDialog}
                className="counter-action-primary h-12 px-5 text-base"
              >
                <Plus className="w-4 h-4 ms-1.5" />
                {text("عقد جديد", "New contract")}
              </Button>
          ) : undefined}
        />
        {!canManageInstallments && canReadInstallments && (
          <div className="counter-summary py-2.5" data-testid="installments-read-only" dir={isRtl ? "rtl" : "ltr"}>
            <Eye className="h-4 w-4 shrink-0 text-[var(--milon-ink)]" aria-hidden="true" />
            <p className="text-sm font-semibold text-[var(--milon-ink)]">
              {text("عرض فقط — تفاصيل العقد وكشف الحساب متاحان.", "View only — contract details and statements remain available.")}
            </p>
          </div>
        )}

        {/* Summary is authoritative and keeps currency balances separate. */}
        {!targetId && <section className="counter-summary pearl-08-installment-summary milon-v8-panel" aria-label={text("ملخص عقود الأقساط", "Installment contract summary")} aria-busy={statsLoading || statsFetching}>
          {statsError || !stats ? (
            <div className="milon-v8-state col-span-full p-4" role={statsError ? "alert" : "status"}>
              <p>{statsError ? text("تعذر تحميل ملخص الأقساط. لا يمكن تأكيد الأرصدة الحالية.", "The installment summary could not load. Current balances cannot be confirmed.") : statsLoading ? text("جارٍ تحميل ملخص الأقساط…", "Loading installment summary…") : text("ملخص الأقساط غير متاح حالياً.", "The installment summary is currently unavailable.")}</p>
              {statsError && <Button variant="outline" className="mt-3" onClick={() => refetchStats()}>{text("إعادة المحاولة", "Retry")}</Button>}
            </div>
          ) : (
            <>
          <div className="pearl-08-contract-counts">
            <div><CreditCard aria-hidden="true" /><span>{text("إجمالي العقود", "Total contracts")}</span><strong className="counter-num">{stats ? stats.totalContracts : "—"}</strong></div>
            <div><Clock aria-hidden="true" /><span>{text("نشطة", "Active")}</span><strong className="counter-num">{stats ? stats.activeContracts : "—"}</strong></div>
            <div><CheckCircle2 aria-hidden="true" /><span>{text("مكتملة", "Completed")}</span><strong className="counter-num">{stats ? stats.completedContracts : "—"}</strong></div>
            <div><AlertTriangle aria-hidden="true" /><span>{text("متأخرة", "Overdue")}</span><strong className="counter-num pearl-08-danger">{stats ? stats.overdueContracts : "—"}</strong></div>
          </div>
          <div className="pearl-08-currency-total"><Banknote aria-hidden="true" /><span>{text("المحصّل", "Collected")}</span><strong className="counter-num milon-v8-number" dir="ltr">{formatCurrencyPair(stats?.collectedByCurrency)}</strong></div>
          <div className="pearl-08-currency-total"><DollarSign aria-hidden="true" /><span>{text("المتبقي", "Remaining")}</span><strong className="counter-num" dir="ltr">{formatCurrencyPair(stats?.remainingByCurrency)}</strong></div>
          {statsFetching && <p className="col-span-full px-4 pb-3 milon-v8-muted" role="status">{text("جارٍ تحديث الملخص — القيم المعروضة آخر قراءة متاحة.", "Updating summary — values shown are the last available reading.")}</p>}
            </>
          )}
        </section>}

        {/* Filters */}
        <CounterToolbar label={text("أدوات تصفية عقود الأقساط", "Installment contract filters")} className="milon-v8-toolbar flex-col items-stretch sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--counter-muted)]" aria-hidden="true" />
            <Input
                    aria-label={text("بحث في السجل", "Search the register")}
              placeholder={text("بحث بالاسم أو المنتج أو الهاتف...", "Search by name, item or phone…")}
              value={searchQuery}
              onChange={(e) => { setListOffset(0); setSearchQuery(e.target.value); }}
              className="h-11 bg-[var(--counter-panel)] ps-10 text-base"
            />
          </div>
          <div className="pearl-08-tabs pearl-08-installment-tabs" role="group" aria-label={text("حالة العقد", "Contract status")}>
            {[
              { value: "all", label: text("الكل", "All") },
              { value: "active", label: text("نشط", "Active") },
              { value: "overdue", label: text("متأخر", "Overdue") },
              { value: "completed", label: text("مكتمل", "Completed") },
              { value: "cancelled", label: text("ملغي", "Cancelled") },
            ].map((s) => (
              <button
                key={s.value}
                onClick={() => { setListOffset(0); setStatusFilter(s.value); }}
                aria-pressed={statusFilter === s.value}
                className={`min-h-11 border px-3 text-sm font-bold transition-colors ${
                  statusFilter === s.value
                    ? "border-[var(--milon-action)] bg-[var(--milon-selected)] text-[var(--milon-ink)]"
                    : "border-transparent text-[var(--counter-muted)] hover:bg-[var(--milon-hover)] hover:text-[var(--milon-ink)]"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </CounterToolbar>

        {/* Installments List */}
        <CounterPanel
          title={text("سجل عقود الأقساط", "Installment contract register")}
          actions={<span role="status" className="counter-num text-sm font-bold text-[var(--counter-muted)]">{listError ? text("تعذر تحميل السجل", "Register unavailable") : isLoading ? text("جارٍ تحميل السجل…", "Loading register…") : `${installments.length}${!targetId && listData && listData.total > installments.length ? ` ${text("من", "of")} ${listData.total}` : ""} ${text("عقد", "contracts")}`}</span>}
          className="milon-v8-panel [&_.counter-panel-body]:p-0"
        >
        {listError ? (
          <div role="alert" className="pearl-08-load-error"><p>{text("تعذر تحميل عقود الأقساط. لا يمكن تأكيد الأرصدة الحالية.", "Installment contracts could not load. Current balances cannot be confirmed.")}</p><Button variant="outline" onClick={() => refetch()}>{text("إعادة المحاولة", "Retry")}</Button></div>
        ) : isLoading ? (
          <div aria-hidden="true" className="divide-y divide-[var(--milon-line)]">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="pearl-08-installment-row">
                <div className="space-y-3 min-w-0"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-1/2" /></div>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">{Array.from({ length: 4 }, (_, column) => <div key={column} className="space-y-2"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-6 w-full" /></div>)}</div>
                <div className="pearl-08-row-actions"><Skeleton className="h-11 w-28" /><Skeleton className="h-11 w-28" /></div>
                <div className="pearl-08-installment-progress"><Skeleton className="h-4 w-1/2 mb-2" /><Skeleton className="h-1.5 w-full" /></div>
              </div>
            ))}
          </div>
        ) : installments.length === 0 ? (
          <div className="milon-v8-state bg-[var(--counter-panel)] px-4 py-16 text-center" role="status">
            <CreditCard className="mx-auto mb-3 h-12 w-12 text-[var(--milon-muted)]" aria-hidden="true" />
            <p className="text-base font-semibold text-[var(--counter-muted)]">{hasFilters ? text("لا توجد نتائج مطابقة للبحث أو الحالة المحددة.", "No contracts match the search or selected status.") : text("لا توجد عقود أقساط", "No installment contracts")}</p>
            {hasFilters ? (
              <Button variant="outline" className="counter-action-secondary mt-4 h-11" onClick={() => { setListOffset(0); setSearchQuery(""); setStatusFilter("all"); }}>{text("مسح الفلاتر", "Clear filters")}</Button>
            ) : canManageInstallments && (
              <Button onClick={openCreateDialog} variant="outline" className="counter-action-secondary mt-4 h-11">
                <Plus className="w-4 h-4 ms-1" />
                {text("إنشاء عقد جديد", "Create new contract")}
              </Button>
            )}
          </div>
        ) : (
          <div className="counter-table-wrap rounded-none border-x-0 border-b-0">
            <div className="pearl-08-installment-head">
              <span>{text("العميل والعقد", "Customer and contract")}</span>
              <span>{text("الملخص المالي", "Financial summary")}</span>
              <span className="text-end">{text("الإجراءات", "Actions")}</span>
            </div>
            <div className="divide-y divide-[var(--counter-grid)]">
              {installments.map((item: any, index: number) => {
                const status = statusConfig[item.status] || statusConfig.active;
                const StatusIcon = status.icon;
                const progress = item.totalPrice && parseFloat(item.totalPrice) > 0
                  ? ((parseFloat(item.paidAmount || "0") / parseFloat(item.totalPrice)) * 100)
                  : 0;

                return (
                  <article
                    key={item.id}
                    aria-labelledby={`installment-customer-${item.id}`}
                    aria-describedby={`installment-reference-${item.id}`}
                    className="pearl-08-installment-row"
                  >
                    <div className="contents">
                      {/* Customer Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <User className="h-4 w-4 shrink-0 text-[var(--counter-muted)]" aria-hidden="true" />
                          <h3 id={`installment-customer-${item.id}`} className="pearl-08-customer-name" dir="auto">{item.customerName}</h3>
                          <span className={`counter-status border ${status.bg} ${status.color}`}>
                            <StatusIcon className="w-3 h-3" aria-hidden="true" />
                            {status.label}
                          </span>
                        </div>
                        <p className="text-sm text-[var(--counter-muted)] pearl-08-wrap" dir="auto">{item.itemDescription}</p>
                        <p id={`installment-reference-${item.id}`} className="pearl-08-reference">{text("مرجع العقد", "Contract reference")}: <bdi dir="ltr">{item.id}</bdi> · <bdi dir="ltr">{item.currency}</bdi></p>
                        <p className="pearl-08-reference">{text("القسط التالي", "Next payment")}: <bdi dir="ltr">{item.nextPaymentDate || "—"}</bdi></p>
                        {item.customerPhone && (
                          <div className="flex items-center gap-1 mt-1">
                            <Phone className="h-3 w-3 text-[var(--counter-muted)]" aria-hidden="true" />
                            <span className="counter-num text-xs text-[var(--counter-muted)]">{item.customerPhone}</span>
                          </div>
                        )}
                      </div>

                      {/* Financial Info */}
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                        <div className="min-w-0">
                          <dt className="text-sm font-bold text-[var(--counter-muted)]">{text("الإجمالي", "Total")}</dt>
                          <dd className="counter-num milon-v8-number mt-1 text-base font-semibold text-[var(--milon-ink)]">
                            {formatAmount(item.totalPrice, item.currency)}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-sm font-bold text-[var(--counter-muted)]">{text("المدفوع", "Paid")}</dt>
                          <dd className="counter-num milon-v8-number mt-1 text-base font-semibold text-[var(--milon-ink)]">
                            {formatAmount(item.paidAmount || "0", item.currency)}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-sm font-bold text-[var(--counter-muted)]">{text("المتبقي", "Remaining")}</dt>
                          <dd className="counter-num milon-v8-number mt-1 text-base font-semibold text-[var(--milon-ink)]">
                            {formatAmount(item.remainingAmount || "0", item.currency)}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-sm font-bold text-[var(--counter-muted)]">{text("القسط الشهري", "Monthly payment")}</dt>
                          <dd className="counter-num milon-v8-number mt-1 text-base font-semibold text-[var(--milon-ink)]">
                            {formatAmount(item.monthlyPayment || "0", item.currency)}
                          </dd>
                        </div>
                      </dl>

                      {/* Actions */}
                      <div className="pearl-08-row-actions">
                        <Button
                          variant="outline"
                          className="counter-action-secondary h-11 px-3 text-sm"
                          data-testid={`installment-statement-${item.id}`}
                          data-statement-opener=""
                          aria-label={`${text("كشف العقد", "Contract statement for")} ${item.customerName}`}
                          onClick={event => openStatement(item.id, event.currentTarget)}
                        >
                          <FileText aria-hidden="true" className="w-4 h-4 ms-1.5" />
                          {text("كشف العقد", "Contract statement")}
                        </Button>
                        <Button
                          variant="outline"
                          className="counter-action-secondary h-11 px-3 text-sm"
                          data-statement-opener=""
                          onClick={event => {
                            detailsOpener.current = { id: item.id, button: event.currentTarget };
                            detailsHandedOff.current = false;
                            setSelectedInstallmentId(item.id);
                            setShowDetailsDialog(true);
                          }}
                        >
                          <Eye className="w-3.5 h-3.5 ms-1" />
                          {text("التفاصيل", "Details")}
                        </Button>
                        {canManageInstallments && (item.status === "active" || item.status === "overdue") ? (
                          <Button
                            className="counter-action-primary h-11 px-3 text-sm"
                            onClick={() => openPaymentDialog(item)}
                          >
                            <Receipt className="w-3.5 h-3.5 ms-1" />
                            {text("تسجيل دفعة", "Record payment")}
                          </Button>
                        ) : null}
                      </div>
                    </div>

                      {/* Progress Bar */}
                      <div className="pearl-08-installment-progress">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <span className="text-sm font-semibold text-[var(--counter-muted)]">
                          {text("الأشهر المسددة:", "Paid months:")} {" "}
                          {item.paidMonths || 0} {text("من", "of")} {item.numberOfMonths} {text("شهر", "months")}
                        </span>
                        <span className="text-sm font-bold text-[var(--counter-muted)]">{text("المسدّد من قيمة العقد:", "Paid share of contract value:")} <bdi dir="ltr">{Math.round(progress)}%</bdi></span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden bg-[var(--milon-line)]" role="progressbar" aria-label={`${text("المسدّد من قيمة العقد", "Paid share of contract value")} — ${item.customerName}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(progress, 100))} aria-valuetext={`${Math.round(progress)}%`}>
                        <div
                          className={`h-full transition-colors ${
                            progress >= 100 ? "bg-[var(--milon-success)]" : "bg-[var(--milon-action)]"
                          }`}
                          style={{ width: `${Math.min(progress, 100)}%` }}
                        />
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
        {!targetId && (listOffset > 0 || (listData?.total ?? 0) > pageSize) && (
          <nav className="flex flex-wrap items-center justify-center gap-3 p-3" aria-label={text("سجل عقود الأقساط", "Installment contract register")}>
            <Button type="button" variant="outline" disabled={listFetching || !listOffset} onClick={() => setListOffset(v => Math.max(0, v - pageSize))}>{text("السابق", "Previous")}</Button>
            <bdi dir="ltr">{1 + listOffset / pageSize}{listData && !listError ? ` / ${Math.ceil(listData.total / pageSize)}` : ""}</bdi>
            <Button type="button" variant="outline" disabled={listFetching || listError || listOffset + pageSize >= (listData?.total ?? 0)} onClick={() => setListOffset(v => v + pageSize)}>{text("التالي", "Next")}</Button>
          </nav>
        )}
        </CounterPanel>

        {/* Create Contract Dialog */}
        <Dialog open={canManageInstallments && showAddDialog} onOpenChange={(open) => { if (!open) setShowAddDialog(false); }}>
          <DialogContent dir={isRtl ? "rtl" : "ltr"} className="xm-financial-dialog pearl-08-dialog max-w-lg rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] p-0 shadow-none">
            <FinancialFormLayout header={
            <DialogHeader>
              <DialogTitle tabIndex={-1} className="text-start text-xl font-semibold text-[var(--milon-ink)]">{text("عقد تقسيط جديد", "New installment contract")}</DialogTitle>
              <DialogDescription>{text("العقد والدفعة الأولى المسجلة كما يحددها النموذج؛ الدفعات اللاحقة إجراءات مستقلة.", "The contract includes the entered down payment; later payments are separate actions.")}</DialogDescription>
              {formData.customerName && <p className="text-sm text-[var(--milon-muted)]" dir="auto">{formData.customerName}</p>}
            </DialogHeader>
            } summary={
              <div aria-busy={createMutation.isPending}>
                <label htmlFor="installment-down" className="text-sm font-bold text-[var(--milon-muted)]">
                  {text("الدفعة الأولى", "Down payment")} · <bdi dir="ltr">{formData.currency}</bdi>
                </label>
                <Input
                  id="installment-down" aria-label={`${text("الدفعة الأولى", "Down payment")} (${formData.currency})`}
                  type="number" dir="ltr"
                  value={formData.downPayment}
                  onChange={(e) => setFormData(prev => ({ ...prev, downPayment: e.target.value }))}
                  placeholder="0"
                  className="h-11 text-base"
                />
              </div>
            } actions={
              <>
                <Button variant="outline" onClick={() => setShowAddDialog(false)} className="counter-action-secondary">
                  {text("إلغاء", "Cancel")}
                </Button>
                <Button onClick={handleCreateSubmit} disabled={createMutation.isPending} className="counter-action-primary">
                  {createMutation.isPending ? text("جاري الإنشاء...", "Creating…") : text("إنشاء العقد", "Create contract")}
                </Button>
              </>
            }>
            <div className="space-y-4" aria-busy={createMutation.isPending}>
              {profileRequired ? (
                <PosCustomerPicker name="" phone="" selected={selectedProfile} required scope="installment" disabled={createMutation.isPending || !profileAvailable}
                  onSelect={(profile) => { setSelectedProfile(profile); setFormData(previous => ({ ...previous, customerName: profile.name, customerPhone: profile.phone || "" })); }}
                  onClear={() => { setSelectedProfile(null); setFormData(previous => ({ ...previous, customerName: "", customerPhone: "" })); }} />
              ) : (
              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="installment-customer" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("اسم العميل *", "Customer name *")}</label>
                  <Input
                    id="installment-customer" aria-required="true" aria-describedby={createError ? "installment-create-error" : undefined} aria-label={text("اسم العميل", "Customer name")}
                    value={formData.customerName}
                    onChange={(e) => setFormData(prev => ({ ...prev, customerName: e.target.value }))}
                    placeholder={text("اسم العميل", "Customer name")}
                    className="h-11 text-base"
                  />
                </div>
                <div>
                  <label htmlFor="installment-phone" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("رقم الهاتف", "Phone number")}</label>
                  <Input type="tel" dir="ltr"
                    id="installment-phone" aria-label={text("رقم الهاتف", "Phone number")}
                    value={formData.customerPhone}
                    onChange={(e) => setFormData(prev => ({ ...prev, customerPhone: e.target.value }))}
                    placeholder="07xxxxxxxxx"
                    className="h-11 text-base"
                  />
                </div>
              </div>
              )}

              <div>
                <label htmlFor="installment-description" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("وصف المنتج/الخدمة *", "Item / service description *")}</label>
                <Input
                    id="installment-description" aria-required="true" aria-describedby={createError ? "installment-create-error" : undefined} aria-label={text("وصف المنتج أو الخدمة", "Item or service description")}
                  value={formData.itemDescription}
                  onChange={(e) => setFormData(prev => ({ ...prev, itemDescription: e.target.value }))}
                  placeholder={text("مثال: iPhone 15 Pro Max 256GB", "Example: iPhone 15 Pro Max 256GB")}
                  className="h-11 text-base"
                />
              </div>

              <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="installment-currency" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("العملة", "Currency")}</label>
                  <Select value={formData.currency} onValueChange={(v: any) => setFormData(prev => ({ ...prev, currency: v }))}>
                    <SelectTrigger id="installment-currency" aria-label={text("العملة", "Currency")}  className="h-11 text-base">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="IQD">{text("دينار عراقي", "Iraqi dinar")}</SelectItem>
                      <SelectItem value="USD">{text("دولار أمريكي", "US dollar")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label htmlFor="installment-total" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("المبلغ الإجمالي *", "Total amount *")}</label>
                  <Input
                    id="installment-total" aria-required="true" aria-describedby={createError ? "installment-create-error" : undefined} aria-label={text("المبلغ الإجمالي", "Total amount")}
                    type="number"
                    value={formData.totalPrice}
                    onChange={(e) => setFormData(prev => ({ ...prev, totalPrice: e.target.value }))}
                    placeholder="0"
                    className="h-11 text-base"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="installment-months" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("عدد الأشهر *", "Number of months *")}</label>
                  <Input
                    id="installment-months" aria-required="true" aria-describedby={createError ? "installment-create-error" : undefined} aria-label={text("عدد الأشهر", "Number of months")}
                    type="number"
                    value={formData.numberOfMonths}
                    onChange={(e) => setFormData(prev => ({ ...prev, numberOfMonths: e.target.value }))}
                    placeholder="12"
                    min="1"
                    className="h-11 text-base"
                  />
                </div>
                <div>
                  <label htmlFor="installment-start" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("تاريخ البدء", "Start date")}</label>
                  <Input
                    id="installment-start" aria-label={text("تاريخ البدء", "Start date")}
                    type="date"
                    value={formData.startDate}
                    onChange={(e) => setFormData(prev => ({ ...prev, startDate: e.target.value }))}
                    className="h-11 text-base"
                  />
                </div>
              </div>

              {/* Monthly Payment Preview */}
              {monthlyPreview > 0 && (
                <div className="border border-[var(--milon-line)] bg-[var(--milon-header)] p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-[var(--milon-muted)]">{text("القسط الشهري المتوقع:", "Expected monthly payment:")}</span>
                    <span className="counter-num text-lg font-semibold text-[var(--milon-ink)]">
                      {formatAmount(monthlyPreview, formData.currency)}
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="installment-create-notes" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("ملاحظات", "Notes")}</label>
                <Input
                    id="installment-create-notes" aria-label={text("ملاحظات", "Notes")}
                  value={formData.notes}
                  onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                  placeholder={text("ملاحظات إضافية...", "Additional notes…")}
                  className="h-11 text-base"
                />
              </div>
            </div>
            {createError && <p id="installment-create-error" className="milon-v8-state milon-v8-status--danger" role="alert" dir="auto">{createError}</p>}
            </FinancialFormLayout>
          </DialogContent>
        </Dialog>

        {/* Record Payment Dialog */}
        <Dialog open={canManageInstallments && showPaymentDialog} onOpenChange={(open) => { if (!open) setShowPaymentDialog(false); }}>
          <DialogContent dir={isRtl ? "rtl" : "ltr"} className="pearl-08-dialog max-h-[calc(100dvh-24px)] overflow-y-auto max-w-sm rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] p-0 shadow-none">
            <DialogHeader className="border-b border-[var(--milon-line)] bg-[var(--milon-header)] px-5 py-4">
              <DialogTitle className="text-start text-xl font-semibold text-[var(--milon-ink)]">{text("تسجيل دفعة", "Record payment")}</DialogTitle>
              <DialogDescription>{text("تُسجّل الدفعة على العقد المحدد وبعملته دون تحويل أو تسجيل تلقائي.", "Record payment on the selected contract in its own currency, without conversion or automatic collection.")}</DialogDescription>
            </DialogHeader>
            <div className="milon-v8-dialog-body space-y-4 px-5 py-4" aria-busy={addPaymentMutation.isPending}>
              <section className="milon-v8-panel border border-[var(--milon-line)] bg-[var(--milon-header)] p-3 text-base" aria-label={text("سياق الدفعة", "Payment context")} aria-busy={detailsLoading || detailsFetching}>
                <p className="pearl-08-reference">{text("مرجع العقد:", "Contract reference:")} <bdi dir="ltr">{selectedInstallmentId}</bdi></p>
                {detailsError ? (
                  <div role="alert" className="milon-v8-state milon-v8-status--danger mt-2">
                    <p>{text("تعذر تحميل سياق الدفعة. لا يمكن تأكيد العميل والرصيد الحالي.", "Payment context could not load. The customer and current balance cannot be confirmed.")}</p>
                    <Button variant="outline" className="mt-3" onClick={() => refetchDetails()}>{text("إعادة المحاولة", "Retry")}</Button>
                  </div>
                ) : detailsData?.installment?.id === selectedInstallmentId ? (
                  <>
                    <p className="font-semibold text-[var(--milon-ink)]" dir="auto">{detailsData.installment.customerName}</p>
                    <p className="mt-1 text-[var(--milon-muted)]">{text("العملة:", "Currency:")} <bdi dir="ltr">{detailsData.installment.currency}</bdi></p>
                    <p className="mt-1 text-[var(--milon-muted)]">{text("المتبقي:", "Remaining:")} <bdi dir="ltr" className="milon-v8-number">{formatAmount(detailsData.installment.remainingAmount || "0", detailsData.installment.currency)}</bdi></p>
                    {detailsFetching && <p className="milon-v8-muted mt-2" role="status">{text("جارٍ تحديث السياق — الرصيد آخر قراءة متاحة.", "Updating context — the balance is the last available reading.")}</p>}
                  </>
                ) : (
                  <p className="milon-v8-state mt-2" role="status">{detailsLoading || detailsFetching ? text("جارٍ تحميل العميل والعملة والمتبقي…", "Loading customer, currency and remaining balance…") : text("سياق الدفعة غير متاح حالياً.", "Payment context is currently unavailable.")}</p>
                )}
              </section>
              <div>
                <label htmlFor="installment-payment-amount" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("المبلغ *", "Amount *")}</label>
                <Input
                    id="installment-payment-amount" aria-required="true" aria-describedby={paymentError ? "installment-payment-error" : undefined} aria-label={text("المبلغ", "Amount")}
                  type="number"
                  value={paymentData.amount}
                  onChange={(e) => setPaymentData(prev => ({ ...prev, amount: e.target.value }))}
                  placeholder="0"
                  className="h-11 text-base"
                />
              </div>
              <div>
                <label htmlFor="installment-payment-date" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("تاريخ الدفع", "Payment date")}</label>
                <Input
                    id="installment-payment-date" aria-label={text("تاريخ الدفع", "Payment date")}
                  type="date"
                  value={paymentData.paymentDate}
                  onChange={(e) => setPaymentData(prev => ({ ...prev, paymentDate: e.target.value }))}
                  className="h-11 text-base"
                />
              </div>
              <div>
                <label htmlFor="installment-payment-method" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("طريقة الدفع", "Payment method")}</label>
                {bankEnabled && <BankDocumentControl enabled disabled={addPaymentMutation.isPending} currency={detailsData?.installment?.currency === "USD" ? "USD" : "IQD"} paymentMethod={paymentData.paymentMethod} value={paymentBank} onChange={setPaymentBank} required />}
                <Select value={paymentData.paymentMethod} onValueChange={(v) => {
                  if (v === "cash" || v === "card" || v === "transfer") {
                    setPaymentData(prev => ({ ...prev, paymentMethod: v }));
                  }
                }}>
                  <SelectTrigger id="installment-payment-method" aria-label={text("طريقة الدفع", "Payment method")}  className="h-11 text-base">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">{text("نقداً", "Cash")}</SelectItem>
                    <SelectItem value="transfer">{text("تحويل", "Transfer")}</SelectItem>
                    <SelectItem value="card">{text("بطاقة", "Card")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label htmlFor="installment-payment-notes" className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">{text("ملاحظات", "Notes")}</label>
                <Input
                    id="installment-payment-notes" aria-label={text("ملاحظات", "Notes")}
                  value={paymentData.notes}
                  onChange={(e) => setPaymentData(prev => ({ ...prev, notes: e.target.value }))}
                  placeholder={text("ملاحظات...", "Notes…")}
                  className="h-11 text-base"
                />
              </div>
            </div>
            {paymentError && <p id="installment-payment-error" className="milon-v8-state milon-v8-status--danger mx-5 mb-4" role="alert" dir="auto">{paymentError}</p>}
            <DialogFooter className="milon-v8-dialog-footer gap-2 border-t border-[var(--milon-line)] bg-[var(--milon-header)] px-5 py-3">
              <Button variant="outline" onClick={() => setShowPaymentDialog(false)} className="counter-action-secondary h-11">
                {text("إلغاء", "Cancel")}
              </Button>
              <Button
                onClick={handlePaymentSubmit}
                disabled={addPaymentMutation.isPending}
                className="counter-action-primary h-12"
              >
                {addPaymentMutation.isPending ? text("جاري التسجيل...", "Recording…") : text("تسجيل الدفعة", "Record payment")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Contract Details Dialog */}
        <Dialog open={showDetailsDialog} onOpenChange={setShowDetailsDialog}>
          <DialogContent
            dir={isRtl ? "rtl" : "ltr"}
            className="pearl-08-dialog max-h-[calc(100dvh-24px)] max-w-lg overflow-y-auto rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] p-0 shadow-none"
            onCloseAutoFocus={event => {
              // The details exit can finish after the statement has focused its
              // heading (or even closed). Never restore its removed inner button.
              if (detailsHandedOff.current) event.preventDefault();
            }}
          >
            <DialogHeader className="border-b border-[var(--milon-line)] bg-[var(--milon-header)] px-5 py-4">
              <DialogTitle className="text-start text-xl font-semibold text-[var(--milon-ink)]">{text("تفاصيل العقد", "Contract details")}</DialogTitle>
              <DialogDescription>{text("بيانات العقد والدفعات المسجلة وكشف الحساب، دون تغيير رصيده.", "Contract details, recorded payments and statement, without changing its balance.")}</DialogDescription>
            </DialogHeader>
            {detailsData?.installment ? (
              <div className="milon-v8-dialog-body space-y-4 px-5 py-4">
                <Button
                  variant="outline"
                  className="counter-action-secondary h-11 w-full"
                  onClick={() => {
                    const id = detailsData.installment.id;
                    detailsHandedOff.current = true;
                    setShowDetailsDialog(false);
                    openStatement(id, detailsOpener.current?.id === id ? detailsOpener.current.button : null);
                  }}
                >
                  <FileText aria-hidden="true" className="w-4 h-4 ms-1.5" />
                  {text("سحب كشف حساب العقد", "Open contract statement")}
                </Button>
                {/* Contract Summary */}
                <div className="space-y-3 border border-[var(--milon-line)] bg-[var(--milon-header)] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-[var(--milon-muted)]">{text("العميل", "Customer")}</span>
                    <span className="pearl-08-wrap font-semibold text-[var(--milon-ink)]" dir="auto">{detailsData.installment.customerName}</span>
                  </div>
                  {detailsData.installment.customerPhone && (
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-[var(--milon-muted)]">{text("الهاتف", "Phone")}</span>
                      <span className="counter-num text-[var(--milon-ink)]">{detailsData.installment.customerPhone}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-[var(--milon-muted)]">{text("المنتج", "Item")}</span>
                    <span className="pearl-08-wrap min-w-0 text-[var(--milon-ink)]" dir="auto">{detailsData.installment.itemDescription}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-[var(--milon-muted)]">{text("تاريخ البدء", "Start date")}</span>
                    <span className="counter-num text-[var(--milon-ink)]">{detailsData.installment.startDate}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-[var(--milon-muted)]">{text("القسط التالي", "Next payment")}</span>
                    <span className="counter-num text-[var(--milon-ink)]">{detailsData.installment.nextPaymentDate || "—"}</span>
                  </div>
                  <hr className="border-[var(--milon-line)]" />
                  <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
                    <div className="border border-[var(--milon-line)] bg-[var(--milon-surface)] p-2 text-center">
                      <p className="text-xs font-bold text-[var(--milon-muted)]">{text("الإجمالي", "Total")}</p>
                      <p className="counter-num font-semibold text-[var(--milon-ink)]">{formatAmount(detailsData.installment.totalPrice, detailsData.installment.currency)}</p>
                    </div>
                    <div className="border border-[var(--milon-line)] bg-[var(--milon-surface)] p-2 text-center">
                      <p className="text-xs font-bold text-[var(--milon-muted)]">{text("الدفعة الأولى", "Down payment")}</p>
                      <p className="counter-num font-semibold text-[var(--milon-ink)]">{formatAmount(detailsData.installment.downPayment || "0", detailsData.installment.currency)}</p>
                    </div>
                    <div className="border border-[var(--milon-line)] bg-[var(--milon-header)] p-2 text-center">
                      <p className="text-xs font-bold text-[var(--milon-muted)]">{text("المدفوع", "Paid")}</p>
                      <p className="counter-num milon-v8-number font-semibold text-[var(--milon-ink)]">{formatAmount(detailsData.installment.paidAmount || "0", detailsData.installment.currency)}</p>
                    </div>
                    <div className="border border-[var(--milon-line)] bg-[var(--milon-header)] p-2 text-center">
                      <p className="text-xs font-bold text-[var(--milon-muted)]">{text("المتبقي", "Remaining")}</p>
                      <p className="counter-num font-semibold text-[var(--milon-ink)]">{formatAmount(detailsData.installment.remainingAmount || "0", detailsData.installment.currency)}</p>
                    </div>
                  </div>
                </div>

                {/* Status Actions */}
                {canManageInstallments && (detailsData.installment.status === "active") && (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      className="h-11 border-[var(--milon-danger)] text-sm text-[var(--milon-danger)] hover:bg-[var(--milon-hover)]"
                      onClick={() => markOverdue(detailsData.installment.id)}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 ms-1" />
                      {text("تحديد كمتأخر", "Mark overdue")}
                    </Button>
                  </div>
                )}

                {/* Payments History */}
                <div>
                  <h3 className="mb-3 border-b border-[var(--milon-line)] pb-2 text-base font-semibold text-[var(--milon-ink)]">{text("سجل الدفعات", "Payment history")}</h3>
                  {detailsData.payments && detailsData.payments.length > 0 ? (
                    <div className="divide-y divide-[var(--milon-line)] border border-[var(--milon-line)]">
                      {detailsData.payments.map((payment: any, idx: number) => (
                        <div key={payment.id} className="flex flex-wrap items-center justify-between gap-3 bg-[var(--milon-surface)] p-3">
                          <div className="flex items-center gap-2">
                            <div className="flex h-7 w-7 items-center justify-center bg-[var(--milon-header)]">
                              <CheckCircle2 className="h-4 w-4 text-[var(--milon-success)]" aria-hidden="true" />
                            </div>
                            <div>
                              <p className="text-sm font-bold text-[var(--milon-ink)]">
                                {payment.monthNumber === 0 ? text("دفعة أولى", "Down payment") : `${text("الشهر", "Month")} ${payment.monthNumber}`}
                              </p>
                              <p className="counter-num text-xs text-[var(--milon-muted)]">{formatDate(payment.paymentDate)}</p>
                            </div>
                          </div>
                          <span className="counter-num milon-v8-number text-base font-semibold text-[var(--milon-ink)]">
                            {formatAmount(payment.amount, detailsData.installment.currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="border border-dashed border-[var(--milon-line)] py-5 text-center text-sm font-semibold text-[var(--milon-muted)]">{text("لا توجد دفعات مسجلة", "No payments recorded")}</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="pearl-08-load-error" role={detailsError ? "alert" : "status"}>
                <p>{detailsError ? text("تعذر تحميل تفاصيل العقد.", "Contract details could not load.") : detailsLoading ? text("جارٍ تحميل تفاصيل العقد…", "Loading contract details…") : text("تفاصيل العقد غير متاحة حالياً.", "Contract details are currently unavailable.")}</p>
                {detailsError && <Button variant="outline" onClick={() => refetchDetails()}>{text("إعادة المحاولة", "Retry")}</Button>}
              </div>
            )}
          </DialogContent>
        </Dialog>
        {statement && (
          <FinancialStatementDialog
            key={statement.key}
            kind="installment"
            recordId={statement.id}
            open={statement.open}
            onOpenChange={open => { if (!open) closeStatement(statement.key); }}
            onAfterClose={() => finishStatementClose(statement.key)}
          />
        )}
      </CounterPage>
    </div>
  );
}
