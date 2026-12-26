import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";
import { DebtGrid, DebtInspector, DebtViewSwitch, useDebtView } from "@/components/debts/DebtBoard";
import { useDebtAgingLocale } from "@/components/debts/DebtAgingReport";
import { DebtPagedAgingReport } from "@/components/debts/DebtPagedAgingReport";
import { DebtDueStatus } from "@/components/debts/DebtDueStatus";
import { debtSearchPageForKey, type DebtSearchPagination } from "@/lib/debtPagedSearchState";
import { DEBT_AGING_BUCKETS, useDebtBusinessDay, type DebtAgingFilter, type DebtDateBasis } from "@/components/debts/DebtAgingModel";
import "@/styles/pearl-08-debts.css";
import { lazy, Suspense, useState, useMemo, useRef, useEffect } from "react";
import { PosCustomerPicker } from "@/components/sales/pos/PosCustomerPicker";
import type { PosCustomerProfile } from "@/components/sales/pos/customerDirectoryContract";
import { trpc } from "@/lib/trpc";
import { TableSkeleton } from "@/components/TableSkeleton";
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
  BookOpen,
  Plus,
  Edit,
  Search,
  CheckCircle2,
  Clock,
  CreditCard,
  Phone,
  User,
  FileText,
  Filter,
  ArrowUpDown,
  Calendar,
  X,
  ChevronDown,
  ChevronUp,
  ArrowDownLeft,
  ArrowUpRight,
} from "lucide-react";
import { toast } from "sonner";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { businessDate } from "@shared/businessDate";
import { debtPaymentPreview } from "@shared/debtPaymentPreview";
import { DEBT_DIRECTION_LABELS, normalizeDebtDirection, type DebtDirection } from "@shared/debtDirection";
import { FinancialStatementDialog } from "@/components/FinancialStatementDialog";
import { DebtAccountAdditionDialog, type DebtAccountSummary } from "@/components/debts/DebtAccountAdditionDialog";
import { DebtControls } from "@/components/debts/DebtControls";
import { parseDebtAccountAmount } from "@/lib/debtAccountForm";
import { ExistingDebtAccountPicker } from "@/components/debts/ExistingDebtAccountPicker";
import { resolveUnifiedDebtCustomer } from "@/components/debts/unifiedDebtCustomer";

const formatAmount = (amount: string | number, currency: string) => {
  const num = typeof amount === "string" ? parseFloat(amount) : amount;
  if (currency === "USD") return `$${num.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  return `${num.toLocaleString("en-US")} IQD`;
};

const createStatusLabels = (text: (ar: string, en: string) => string): Record<string, { label: string; color: string; icon: any }> => ({
  active: { label: text("نشط", "Active"), color: "milon-v8-status--warning", icon: Clock },
  paid: { label: text("مسدد", "Settled"), color: "milon-v8-status--success", icon: CheckCircle2 },
});

// لنا = the party owes the store (money comes in); علينا = the store owes the party (money goes out).
const DIRECTION_STYLE: Record<DebtDirection, { badge: string; amount: string; choice: string; icon: typeof ArrowDownLeft }> = {
  receivable: {
    badge: "milon-v8-status--success",
    amount: "text-[var(--milon-ink)]",
    choice: "border-[var(--milon-success)] bg-[var(--milon-selected)]",
    icon: ArrowDownLeft,
  },
  payable: {
    badge: "milon-v8-status--warning",
    amount: "text-[var(--milon-ink)]",
    choice: "border-[var(--milon-warning)] bg-[var(--milon-selected)]",
    icon: ArrowUpRight,
  },
};
type DirectionFilter = "all" | DebtDirection;

/** IQD line, plus a USD line when the store has USD debts. Never summed together. */
function CurrencyLines({ iqd, usd, showUsd }: { iqd: number; usd: number; showUsd: boolean }) {
  return (
    <span className="counter-num milon-v8-number flex flex-col gap-0.5">
      <bdi dir="ltr">{formatAmount(iqd, "IQD")}</bdi>
      {showUsd && <bdi dir="ltr" className="text-[0.85em]">{formatAmount(usd, "USD")}</bdi>}
    </span>
  );
}

const DebtCustomerDrawer = lazy(() => import("@/components/sales/pos/CustomerCard").then(module => ({ default: module.CustomerCard })));

type SortField = "customerName" | "totalAmount" | "remainingAmount" | "createdAt";
type SortDirection = "asc" | "desc";

// A transport/internal failure can arrive after a commit; it is not permission to replay.
const isManualDebtRejection = (error: any) => ["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "CONFLICT", "PRECONDITION_FAILED"].includes(error?.data?.code);

export default function Debts({ targetId, startPayment = false, onSettled }: { targetId?: string; startPayment?: boolean; onSettled?: () => void } = {}) {
  const { canView, canManage, permissions } = usePermissions();
  const { text, isRtl, locale: workspaceLocale } = useWorkspaceLanguage();
  const manualCopy = (ar: string, en: string, ckb: string) => workspaceLocale === "ckb" ? ckb : text(ar, en);
  const statusLabels = createStatusLabels(text);
  const DIRECTION_TABS: Array<{ key: DirectionFilter; label: string }> = [
    { key: "all", label: text("الكل", "All accounts") },
    { key: "receivable", label: text("ديون لنا", "Owed to us") },
    { key: "payable", label: text("ديون علينا", "Owed by us") },
  ];
  const netWord = (value: number) => value > 0 ? text("لنا", "to us") : value < 0 ? text("علينا", "by us") : text("متعادل", "balanced");
  const directionLabels = {
    receivable: {
      ...DEBT_DIRECTION_LABELS.receivable,
      title: text(DEBT_DIRECTION_LABELS.receivable.title, "Owed to us"),
      short: text(DEBT_DIRECTION_LABELS.receivable.short, "to us"),
      party: text(DEBT_DIRECTION_LABELS.receivable.party, "Customer name (debtor)"),
      hint: text(DEBT_DIRECTION_LABELS.receivable.hint, "The party owes the store; collection is a separate action."),
      settled: text(DEBT_DIRECTION_LABELS.receivable.settled, "Collected"),
      paymentAction: text(DEBT_DIRECTION_LABELS.receivable.paymentAction, "Collect debt"),
      paymentDone: text(DEBT_DIRECTION_LABELS.receivable.paymentDone, "Collection recorded"),
    },
    payable: {
      ...DEBT_DIRECTION_LABELS.payable,
      title: text(DEBT_DIRECTION_LABELS.payable.title, "Owed by us"),
      short: text(DEBT_DIRECTION_LABELS.payable.short, "by us"),
      party: text(DEBT_DIRECTION_LABELS.payable.party, "Creditor name (who we owe)"),
      hint: text(DEBT_DIRECTION_LABELS.payable.hint, "The store owes the party; payment is a separate action."),
      settled: text(DEBT_DIRECTION_LABELS.payable.settled, "Paid"),
      paymentAction: text(DEBT_DIRECTION_LABELS.payable.paymentAction, "Pay debt"),
      paymentDone: text(DEBT_DIRECTION_LABELS.payable.paymentDone, "Payment recorded"),
    },
  };
  const [controlId, setControlId] = useState<string | null>(null);
  const canReadDebts = canView("debts");
  const canOpenCustomer = canReadDebts && !targetId && permissions?.salesAdd === true;
  const [profileDebtId, setProfileDebtId] = useState<string | null>(null);
  const profileOpener = useRef<HTMLButtonElement | null>(null);
  const canEdit = canManage("debts");
  // Paying a debt we owe takes money out of the store; the server also requires accountingManage.
  const canPayOut = canManage("accounting");
  const utils = trpc.useUtils();

  const identityContext = JSON.stringify([sessionStorage.getItem("currentStoreId"), sessionStorage.getItem("authOpenId")]);
  const identityIsCurrent = () => identityContext === JSON.stringify([sessionStorage.getItem("currentStoreId"), sessionStorage.getItem("authOpenId")]);
  const [selectedProfile, setSelectedProfile] = useState<PosCustomerProfile | null>(null);
  const selectedProfileContext = useRef<string | null>(null);
  const workflow = trpc.customerDirectory?.workflowAvailability?.useQuery({ scope: "debt" }, { enabled: canEdit && !targetId });
  const profileRequired = workflow?.data?.required === true;
  const profileAvailable = workflow?.data?.enabled === true;
  const workflowUnready = !!workflow && (workflow.isLoading || workflow.isError || !workflow.data);
  const openedTarget = useRef<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [directionFilter, setDirectionFilter] = useState<DirectionFilter>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "paid" | "overdue">("all");
  const [currencyFilter, setCurrencyFilter] = useState<"all" | "IQD" | "USD">("all");
  const [sortField, setSortField] = useState<SortField>("createdAt");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [documentFilter, setDocumentFilter] = useState<"all" | "sale" | "repair" | "purchase" | "none">("all");
  const [creatorFilter, setCreatorFilter] = useState("");
  const ownerFilters = canReadDebts && !targetId && sessionStorage.getItem("authRole") === "store_admin";
  const details = trpc.debts.searchCreators.useQuery(undefined, { enabled: ownerFilters && (showAdvancedFilters || !!creatorFilter || documentFilter !== "all"), retry: false });
  const creators = useMemo(() => (details.data || []).map(row => [row.creator, row.name] as const), [details.data]);
  const [agingFilter, setAgingFilter] = useState<DebtAgingFilter>("all");
  const [dateBasis, setDateBasis] = useState<DebtDateBasis>("created");
  const agingToday = useDebtBusinessDay();
  const agingLocale = useDebtAgingLocale();
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [editingDebt, setEditingDebt] = useState<any>(null);
  const [showPaymentDialog, setShowPaymentDialog] = useState(false);
  const [selectedDebtId, setSelectedDebtId] = useState<string>("");
  const [statement, setStatement] = useState<{ id: string; key: number; open: boolean } | null>(null);
  const statementSequence = useRef(0);
  const statementSession = useRef<{ key: number; open: boolean; opener: HTMLButtonElement | null; href: string } | null>(null);
  const [additionOpen, setAdditionOpen] = useState(false);
  const [additionAccount, setAdditionAccount] = useState<DebtAccountSummary | null>(null);
  const [additionDraft, setAdditionDraft] = useState<{ amount: string; description: string; notes: string } | null>(null);
  const [additionContext, setAdditionContext] = useState("");
  const [secondaryAccountMode, setSecondaryAccountMode] = useState(false);
  const [secondaryAccount, setSecondaryAccount] = useState<DebtAccountSummary | null>(null);
  const [secondaryAccountValid, setSecondaryAccountValid] = useState(false);
  const [formError, setFormError] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const formLock = useRef(false);
  const paymentLock = useRef(false);
  const bankEnabled = useV5BankEnabled();
  const [paymentBank, setPaymentBank] = useState<BankDocumentSelection>();
  const paymentRequest = useRef<string | undefined>(undefined);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [createUncertain, setCreateUncertain] = useState(false);
  const [paymentUncertain, setPaymentUncertain] = useState(false);
  const attemptedPaymentDebt = useRef<any>(null);
  // A retry of the same correction reuses its request key; any changed payload gets a new one.
  const correctionRequest = useRef<{ fingerprint: string; id: string } | null>(null);

  const [unifiedCustomerLoading, setUnifiedCustomerLoading] = useState(false);
  const unifiedCustomerRequest = useRef({ version: 0, pending: false });
  const cancelUnifiedCustomer = () => {
    unifiedCustomerRequest.current.version++;
    unifiedCustomerRequest.current.pending = false;
    setUnifiedCustomerLoading(false);
  };

  // Form state
  const [formData, setFormData] = useState({
    direction: "receivable" as DebtDirection,
    customerName: "",
    customerPhone: "",
    description: "",
    currency: "IQD" as "IQD" | "USD",
    totalAmount: "",
    notes: "",
    amountReason: "",
  });

  // Look past the 500 recent rows only when opening a saved-profile account.
  // Never reuse cached suggestions for a different profile, currency or store.
  const checkProfile = !!(showAddDialog && !editingDebt && canReadDebts && canEdit &&
    !secondaryAccountMode && !workflowUnready && profileAvailable && selectedProfile &&
    selectedProfileContext.current === identityContext && formData.direction === "receivable");
  const accountLookup = trpc.debts.accountOptions.useQuery({
    direction: "receivable", currency: formData.currency, scope: "manual-adjustment",
    customerProfileId: selectedProfile?.id,
  }, { enabled: checkProfile, staleTime: 0, gcTime: 0, placeholderData: undefined, retry: false });
  const checkingAccount = checkProfile && (accountLookup.isFetching || accountLookup.isLoading);
  const lookupFailed = checkProfile && !checkingAccount && (accountLookup.isError || accountLookup.isPlaceholderData || !accountLookup.data);
  const profileAccounts = checkProfile && !checkingAccount && !lookupFailed
    ? (accountLookup.data || []).filter(account => "customerProfileId" in account &&
      account.customerProfileId === selectedProfile?.id && account.currency === formData.currency && account.direction === "receivable")
    : [];
  const blockNewAccount = checkingAccount || lookupFailed || profileAccounts.length > 0;
  // Registration suggestions are a separate legacy caller, never the filtered/page-sized register.
  // Keep its existing behavior and all mutation rules outside this screen-query change.
  const legacySuggestions = trpc.debts.list.useQuery(undefined, {
    enabled: !!(showAddDialog && !editingDebt && !profileRequired && !profileAvailable && !workflowUnready && !secondaryAccountMode && !selectedProfile && canReadDebts && canEdit),
  });

  // Payment form state
  const [paymentData, setPaymentData] = useState({
    amount: "",
    paymentDate: businessDate(),
    paymentMethod: "cash",
    notes: "",
  });

  // Queries
  const searchFilters = {
    search: searchQuery.trim(), direction: directionFilter, status: statusFilter, currency: currencyFilter,
    aging: agingFilter, dateBasis, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined,
    creator: ownerFilters ? creatorFilter : "", document: ownerFilters ? documentFilter : "all" as const,
    sortField, sortDirection,
  };
  const searchKey = JSON.stringify([searchFilters, agingToday]);
  const [pagination, setPagination] = useState<DebtSearchPagination>({ key: searchKey, page: 1 });
  const requestedPage = debtSearchPageForKey(pagination, searchKey);
  useEffect(() => {
    setPagination(previous => previous.key === searchKey ? previous : { key: searchKey, page: 1 });
  }, [searchKey]);
  const { data: debtPage, isLoading, isFetching: listFetching, isError: listError, refetch } = trpc.debts.searchPage.useQuery(
    { ...searchFilters, page: requestedPage, pageSize: 50 },
    { enabled: canReadDebts && !targetId, retry: false, staleTime: 0 },
  );
  const debts = debtPage?.rows || [];
  const { data: stats, isLoading: statsLoading, isFetching: statsFetching, isError: statsError, refetch: refetchStats } = trpc.debts.stats.useQuery(undefined, { enabled: canReadDebts && !targetId });
  // A failed or unread list has no confirmed count; only a successful empty read is zero.
  const listCountsAvailable = canReadDebts && !targetId && !!stats && !statsError;
  const profileDebt = canOpenCustomer && !listError && profileDebtId
    ? debts.find(row => row.id === profileDebtId && row.direction === "receivable" && row.customerProfileId) : undefined;
  const targetDebt = trpc.debts.getById.useQuery(targetId || "", { enabled: canReadDebts && !!targetId });
  useEffect(() => {
    // A long-lived screen crosses Baghdad midnight without trusting a client aging date.
    if (canReadDebts && !targetId) void refetch();
  }, [agingToday, canReadDebts, targetId, refetch]);
  useEffect(() => {
    if (!targetId || !canReadDebts || targetDebt.data?.id !== targetId || openedTarget.current === targetId) return;
    openedTarget.current = targetId;
    setSelectedDebtId(targetId);
    if (startPayment && canEdit && (normalizeDebtDirection(targetDebt.data.direction) !== "payable" || canPayOut)) {
      setShowPaymentDialog(true);
    } else {
      const key = ++statementSequence.current;
      statementSession.current = { key, open: true, opener: null, href: window.location.href };
      setStatement({ id: targetId, key, open: true });
    }
  }, [targetId, startPayment, canReadDebts, canEdit, canPayOut, targetDebt.data]);
  const refreshDebts = () => {
    if (!targetId) refetch();
    void utils.debts.stats.invalidate();
    void utils.debts.getById.invalidate();
    void utils.debts.statement.invalidate();
    void utils.debts.searchPage.invalidate();
    void utils.debts.searchCreators.invalidate();
    void utils.customerView?.invalidate?.();
    void utils.cashRegister.invalidate();
    void utils.accounting?.statements?.invalidate?.();
  };

  // Read-only refresh is separate from the acknowledged write; never replay either mutation.
  const refreshManualDebts = async () => {
    const reads = await Promise.allSettled([
      () => utils.debts.stats.invalidate(undefined, undefined, { throwOnError: true }),
      () => utils.debts.getById.invalidate(undefined, undefined, { throwOnError: true }),
      () => utils.debts.statement.invalidate(undefined, undefined, { throwOnError: true }),
      () => utils.debts.searchPage.invalidate(undefined, undefined, { throwOnError: true }),
      () => utils.debts.searchCreators.invalidate(undefined, undefined, { throwOnError: true }),
      () => utils.customerView?.invalidate?.(undefined, undefined, { throwOnError: true }),
      () => utils.cashRegister.invalidate(undefined, undefined, { throwOnError: true }),
      () => utils.accounting?.statements?.invalidate?.(undefined, undefined, { throwOnError: true }),
    ].map(read => Promise.resolve().then(read)));
    if (reads.some(read => read.status === "rejected")) throw new Error("debt-display-refresh");
  };
  const savedRefreshWarning = () => toast.warning(manualCopy(
    "تم الحفظ، لكن تعذر تحديث العرض. حدّث القراءة وراجع كشف الحساب؛ لا تسجل العملية مرة ثانية.",
    "Saved, but the display could not refresh. Refresh the readings and check the account statement; do not record the operation again.",
    "پاشەکەوت کرا، بەڵام نوێکردنەوەی پیشاندان سەرکەوتوو نەبوو. خوێندنەوەکان نوێ بکەرەوە و کشفی هەژمار بپشکنە؛ کردارەکە دووبارە تۆمار مەکە."
  ));
  const manualRejectionMessage = manualCopy(
    "رُفض الطلب. راجع البيانات والصلاحيات قبل إرسال طلب جديد.",
    "The request was rejected. Review the entered data and permissions before submitting a new request.",
    "داواکارییەکە ڕەت کرایەوە. پێش داواکارییەکی نوێ داتا و دەسەڵاتەکان بپشکنە."
  );
  const manualUncertainMessage = manualCopy(
    "نتيجة الحفظ غير مؤكدة؛ قد تكون العملية سُجلت. لن تُعاد تلقائياً ولا يمكن إرسالها ثانية من هذه النافذة. احتفظ بالمبلغ والعملة والتاريخ والملاحظات، وحدّث القراءة فقط. راجع سجل الديون وكشف الحساب للبحث عن العملية قبل أي طلب جديد؛ إذا تعذر الحسم تواصل مع مدير المتجر. فشل التحديث أو عدم ظهورها في قائمة مفلترة ليس دليلاً على عدم الحفظ.",
    "The save outcome is uncertain; the operation may have been recorded. It will not be replayed automatically or resubmitted from this dialog. Keep the amount, currency, date and notes, and refresh readings only. Check the debt register and account statement for the operation before any new request; contact the store manager if you cannot verify it. A failed refresh or absence from a filtered list does not prove it was not saved.",
    "ئەنجامی پاشەکەوتکردن نادیارە؛ لەوانەیە کردارەکە تۆمار کرابێت. خۆکارانە دووبارە ناکرێتەوە و لەم پەنجەرەیە دووبارە نانێردرێت. بڕ، دراو، بەروار و تێبینییەکان بپارێزە و تەنها خوێندنەوەکان نوێ بکەرەوە. پێش داواکارییەکی نوێ تۆماری قەرز و کشفی هەژمار بپشکنە؛ ئەگەر دڵنیا نەبوویت پەیوەندی بە بەڕێوەبەری فرۆشگا بکە. شکستی نوێکردنەوە یان نەبوونی لە لیستی پاڵاوتراو بەڵگەی پاشەکەوت نەکردن نییە."
  );
  const verifyManualDebt = () => {
    void refreshManualDebts().then(() => toast.info(manualCopy(
      "تم تحديث القراءة فقط. راجع السجل وكشف الحساب؛ لم تُعد أي عملية ولم تُحسم نتيجة الحفظ تلقائياً.",
      "Readings refreshed only. Check the register and statement; no operation was replayed and the save outcome was not automatically verified.",
      "تەنها خوێندنەوەکان نوێ کرانەوە. تۆمار و کشفی هەژمار بپشکنە؛ هیچ کردارێک دووبارە نەکرایەوە و ئەنجامی پاشەکەوتکردن خۆکارانە پشتڕاست نەکرایەوە."
    ))).catch(() => toast.warning(manualCopy(
      "تعذر تحديث القراءة؛ نتيجة العملية ما زالت غير مؤكدة. لا تكررها، وراجع مدير المتجر.",
      "Readings could not refresh; the operation outcome remains uncertain. Do not repeat it; contact the store manager.",
      "خوێندنەوەکان نوێ نەکرانەوە؛ ئەنجامی کردارەکە هێشتا نادیارە. دووبارەی مەکە و بەڕێوەبەری فرۆشگا ئاگادار بکەرەوە."
    )));
  };

  // Mutations
  const createMutation = trpc.debts.create.useMutation({
    retry: false,
    onSuccess: (result) => { setCreateSubmitting(false); setShowAddDialog(false); resetForm(); toast.success(result?.direction === "payable" ? text("تم تسجيل دين علينا", "Debt owed by us registered") : text("تم تسجيل دين لنا", "Debt owed to us registered")); void refreshManualDebts().catch(savedRefreshWarning); },
    onError: (e: any) => {
      setCreateSubmitting(false);
      const rejected = isManualDebtRejection(e);
      formLock.current = !rejected;
      setCreateUncertain(!rejected);
      if (checkProfile && e.data?.code === "CONFLICT") void accountLookup.refetch();
      setFormError(rejected ? manualRejectionMessage : manualUncertainMessage);
      toast.error(rejected ? manualRejectionMessage : manualUncertainMessage);
    },
  });
  const updateMutation = trpc.debts.update.useMutation({
    onSuccess: () => { formLock.current = false; refreshDebts(); setEditingDebt(null); toast.success(text("تم تحديث السجل بنجاح", "Account updated successfully")); },
    onError: (e: any) => { formLock.current = false; setFormError(e.message); toast.error(e.message); },
  });
  const recordPaymentMutation = trpc.debts.recordPayment.useMutation({
    retry: false,
    onSuccess: (result) => { paymentRequest.current=undefined; setPaymentBank(undefined); setPaymentSubmitting(false); setShowPaymentDialog(false); resetPaymentForm(); toast.success(directionLabels[normalizeDebtDirection(result?.direction)].paymentDone); void refreshManualDebts().catch(savedRefreshWarning); void Promise.resolve().then(() => onSettled?.()).catch(savedRefreshWarning); },
    onError: (e: any) => {
      setPaymentSubmitting(false);
      const rejected = isManualDebtRejection(e);
      paymentLock.current = !rejected;
      setPaymentUncertain(!rejected);
      setPaymentError(rejected ? manualRejectionMessage : manualUncertainMessage);
      toast.error(rejected ? manualRejectionMessage : manualUncertainMessage);
    },
  });
  const formPending = createSubmitting || createMutation.isPending || updateMutation.isPending;
  const paymentPending = paymentSubmitting || recordPaymentMutation.isPending;
  const formBlocked = formPending || (!editingDebt && createUncertain);
  const paymentBlocked = paymentPending || paymentUncertain;

  const unifiedCustomerContext = JSON.stringify([identityContext, showAddDialog, editingDebt?.id, canReadDebts, canEdit, targetId, profileAvailable, workflowUnready, secondaryAccountMode, formBlocked, formData.direction, formData.currency]);
  const latestUnifiedCustomerContext = useRef(unifiedCustomerContext);
  latestUnifiedCustomerContext.current = unifiedCustomerContext;
  useEffect(() => {
    cancelUnifiedCustomer();
    return () => { unifiedCustomerRequest.current.version++; unifiedCustomerRequest.current.pending = false; };
  }, [unifiedCustomerContext]);

  useEffect(() => {
    cancelUnifiedCustomer();
    selectedProfileContext.current = null;
    setSelectedProfile(null);
    setSecondaryAccount(null);
    setSecondaryAccountValid(false);
    setAdditionOpen(false);
  }, [identityContext, canReadDebts, canEdit]);

  const selectUnifiedCustomer = async (choice: PosCustomerProfile) => {
    if (!showAddDialog || editingDebt || !canReadDebts || !canEdit || targetId || secondaryAccountMode || workflowUnready || !profileAvailable || !identityIsCurrent() || formBlocked || formLock.current ) return;
    const request = ++unifiedCustomerRequest.current.version;
    const storeId = sessionStorage.getItem("currentStoreId");
    const userId = sessionStorage.getItem("authOpenId");
    const current = () => unifiedCustomerRequest.current.version === request &&
      latestUnifiedCustomerContext.current === unifiedCustomerContext &&
      sessionStorage.getItem("currentStoreId") === storeId && sessionStorage.getItem("authOpenId") === userId;
    unifiedCustomerRequest.current.pending = true;
    setUnifiedCustomerLoading(true);
    setFormError("");
    // Do not retain the previously selected customer while resolving another explicit choice.
    setSelectedProfile(null);
    selectedProfileContext.current = null;
    setFormData(previous => ({ ...previous, customerName: "", customerPhone: "" }));
    try {
      const profile = await resolveUnifiedDebtCustomer(choice.id,
        input => utils.customerDirectory.debtById.fetch(input, { staleTime: 0, gcTime: 0, retry: false }), current);
      if (!current()) return;
      if (!profile) throw new Error("unified-debt-customer-unavailable");
      selectedProfileContext.current = identityContext;
      setSelectedProfile(profile);
      setFormData(previous => ({ ...previous, customerName: profile.name, customerPhone: profile.phone || "" }));
    } catch {
      if (current()) setFormError(manualCopy("تعذر التحقق من ملف الزبون. أعد اختياره قبل الحفظ.", "Could not verify the customer profile. Select it again before saving.", "پەڕگەی کڕیار پشتڕاست نەکرایەوە. پێش پاشەکەوتکردن دووبارە هەڵیبژێرە."));
    } finally {
      if (unifiedCustomerRequest.current.version === request) {
        unifiedCustomerRequest.current.pending = false;
        setUnifiedCustomerLoading(false);
      }
    }
  };

  const resetForm = () => { cancelUnifiedCustomer(); selectedProfileContext.current = null; setSelectedProfile(null); setSecondaryAccountMode(false); setSecondaryAccount(null); setSecondaryAccountValid(false); setFormData({ direction: directionFilter === "payable" ? "payable" : "receivable", customerName: "", customerPhone: "", description: "", currency: "IQD", totalAmount: "", notes: "", amountReason: "" }); };
  const resetPaymentForm = () => setPaymentData({ amount: "", paymentDate: businessDate(), paymentMethod: "cash", notes: "" });

  // Check if any advanced filters are active
  const hasActiveFilters = !!creatorFilter || documentFilter !== "all" || currencyFilter !== "all" || agingFilter !== "all" || dateFrom || dateTo || dateBasis !== "created" || sortField !== "createdAt" || sortDirection !== "desc";
  const hasSearchFilters = !!(searchQuery.trim() || statusFilter !== "all" || hasActiveFilters);

  // Clear all filters
  const clearAllFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setCurrencyFilter("all");
    setSortField("createdAt");
    setSortDirection("desc");
    setDateFrom("");
    setDateTo("");
    setCreatorFilter(""); setDocumentFilter("all");
    setAgingFilter("all");
    setDateBasis("created");
  };

  // Server filters and stable ordering run before pagination; never filter a page again.
  const filteredDebts = targetId ? (targetDebt.data?.id === targetId ? [targetDebt.data] : []) : debts;
  const filteredSummary = debtPage?.summary || { count: 0, receivable: { iqd: 0, usd: 0 }, payable: { iqd: 0, usd: 0 } };
  // Direction tabs retain their original all-store meaning, not page-sized counts.
  const directionCounts: Record<DirectionFilter, number> = {
    all: stats?.allRecords || 0, receivable: stats?.receivable.count || 0, payable: stats?.payable.count || 0,
  };

  const paymentDebt: any = paymentUncertain ? attemptedPaymentDebt.current : debts.find((d: any) => d.id === selectedDebtId) || (targetDebt.data?.id === selectedDebtId ? targetDebt.data : undefined);
  const paymentDirection = normalizeDebtDirection(paymentDebt?.direction);
  const paymentPreview = showPaymentDialog && paymentDebt && !paymentBlocked &&
    !(targetId ? targetDebt.isFetching || targetDebt.isError : listFetching || listError)
    ? debtPaymentPreview(paymentDebt, paymentData.amount, paymentData.paymentMethod) : null;
  const showUsd = !!stats && (stats.receivable.totalUSD > 0 || stats.payable.totalUSD > 0);
  const netHelper = !stats
    ? ""
    : showUsd
      ? `${text("الدينار", "IQD")}: ${netWord(stats.netIQD)} · ${text("الدولار", "USD")}: ${netWord(stats.netUSD)}`
      : stats.netIQD === 0
        ? text("لا فرق بين ما لنا وما علينا", "Amounts owed to us and by us are balanced")
        : `${text("الصافي", "Net owed")} ${netWord(stats.netIQD)}`;

  const changeDebtDirection = (direction: DebtDirection) => {
    if (editingDebt || formPending || formLock.current || direction === formData.direction) return;
    setFormError("");
    cancelUnifiedCustomer();
    setSelectedProfile(null);
    selectedProfileContext.current = null;
    setSecondaryAccount(null); setSecondaryAccountValid(false);
    // Direction changes require an explicit identity re-selection; one profile may own both sides.
    setFormData(previous => ({ ...previous, direction, customerName: "", customerPhone: "" }));
  };

  const handleSubmit = () => {
    if (!canEdit || !identityIsCurrent() || secondaryAccountMode || formBlocked || formLock.current || blockNewAccount || unifiedCustomerRequest.current.pending) return;
    if (!editingDebt && (workflowUnready || (formData.direction === "receivable" && (profileRequired || profileAvailable) &&
      (!canReadDebts || !profileAvailable || !selectedProfile || selectedProfileContext.current !== identityContext || !checkProfile)))) {
      setFormError(manualCopy("اختر ملف زبون محفوظاً؛ يجب أن يكون دليل الزبائن والتحقق من الحساب متاحين.", "Select a saved customer; the directory and account verification must be available.", "پەڕگەیەکی پاشەکەوتکراوی کڕیار هەڵبژێرە؛ ڕێبەری کڕیاران و پشکنینی هەژمار دەبێت بەردەست بن."));
      return;
    }
    if (!editingDebt && selectedProfile && selectedProfileContext.current !== identityContext) {
      setFormError(text("أعد اختيار الملف المحفوظ بعد تغيير سياق النموذج", "Select the saved profile again after the form context changes"));
      return;
    }
    if (!formData.customerName || !formData.totalAmount) {
      const message = text("يرجى ملء الحقول المطلوبة", "Please fill in the required fields");
      setFormError(message);
      toast.error(message);
      return;
    }
    if (!editingDebt && parseDebtAccountAmount(formData.totalAmount) === null) {
      const message = text("أدخل مبلغاً أكبر من صفر بمنزلتين عشريتين كحد أقصى", "Enter an amount greater than zero with at most two decimals");
      setFormError(message);
      toast.error(message);
      return;
    }
    formLock.current = true;
    setFormError("");
    if (editingDebt) {
      const parsedTotal = parseDebtAccountAmount(formData.totalAmount);
      const originalTotal = Number(editingDebt.totalAmount);
      const paidAmount = Number(editingDebt.paidAmount) || 0;
      const amountChanged = parsedTotal === null || parsedTotal !== originalTotal;
      if (amountChanged) {
        const reason = formData.amountReason.trim();
        const fail = (message: string) => { formLock.current = false; setFormError(message); toast.error(message); };
        if (parsedTotal === null) return fail(text("أدخل مبلغاً صحيحاً أكبر من صفر بمنزلتين عشريتين كحد أقصى.", "Enter a valid amount above zero with at most two decimals."));
        if (parsedTotal < paidAmount) return fail(text("لا يمكن أن يكون المبلغ أقل مما سُدد فعلاً من هذا الدين.", "The amount cannot be lower than what has already been settled."));
        if (reason.length < 3) return fail(text("اكتب سبب تصحيح المبلغ ليظهر في كشف الحساب.", "Enter the reason for correcting the amount; it appears in the statement."));
      }
      const parsedForRequest = amountChanged ? parsedTotal : null;
      const metadata = {
        id: editingDebt.id,
        customerProfileId: editingDebt.customerProfileId || undefined,
        customerName: formData.customerName,
        // Empty strings explicitly clear metadata; undefined means leave it unchanged.
        customerPhone: formData.customerPhone,
        description: formData.description,
        notes: formData.notes || null,
      };
      let amountCorrection: { totalAmount: number; expectedTotalAmount: number; expectedPaidAmount: number; reason: string; requestId: string } | undefined;
      if (amountChanged && parsedForRequest !== null) {
        const fingerprint = JSON.stringify([metadata, parsedForRequest, formData.amountReason.trim()]);
        if (correctionRequest.current?.fingerprint !== fingerprint) correctionRequest.current = { fingerprint, id: crypto.randomUUID() };
        amountCorrection = {
          totalAmount: parsedForRequest,
          expectedTotalAmount: originalTotal,
          expectedPaidAmount: paidAmount,
          reason: formData.amountReason.trim(),
          requestId: correctionRequest.current.id,
        };
      }
      updateMutation.mutate({
        ...metadata,
        ...(amountCorrection ? { amountCorrection } : {}),
      });
    } else {
      setCreateSubmitting(true);
      createMutation.mutate({
        direction: formData.direction,
        customerProfileId: selectedProfileContext.current === identityContext ? selectedProfile?.id : undefined,
        customerName: formData.customerName,
        customerPhone: formData.customerPhone || undefined,
        description: formData.description || undefined,
        currency: formData.currency,
        totalAmount: parseDebtAccountAmount(formData.totalAmount) as number,
        notes: formData.notes || undefined,
      });
    }
  };

  const handleRecordPayment = () => {
    if (!canEdit || paymentBlocked || paymentLock.current || !paymentDebt || paymentDebt.id !== selectedDebtId) return;
    if (!paymentData.amount || parseFloat(paymentData.amount) <= 0) {
      const message = text("يرجى إدخال مبلغ صحيح", "Enter a valid amount");
      setPaymentError(message);
      toast.error(message);
      return;
    }
    if (paymentDirection === "payable" && !canPayOut) {
      const message = text("سداد دين علينا يحتاج صلاحية إدارة الحسابات", "Paying a debt we owe requires accounting management permission");
      setPaymentError(message);
      toast.error(message);
      return;
    }
    if(bankEnabled) { const problem=bankSelectionProblem(paymentData.paymentMethod,paymentDebt.currency,paymentBank,paymentData.paymentMethod!=="cash"); if(problem) { setPaymentError(problem); return; } }
    paymentRequest.current ??= crypto.randomUUID();
    paymentLock.current = true;
    attemptedPaymentDebt.current = { ...paymentDebt };
    setPaymentSubmitting(true);
    setPaymentError("");
    recordPaymentMutation.mutate({
      requestId: paymentRequest.current,
      ...(bankEnabled && paymentData.paymentMethod!=="cash" && paymentBank ? {bank:paymentBank} : {}),
      debtId: selectedDebtId,
      customerProfileId: paymentDebt?.customerProfileId || undefined,
      amount: parseFloat(paymentData.amount),
      paymentDate: paymentData.paymentDate,
      paymentMethod: paymentData.paymentMethod as "cash" | "transfer" | "card",
      notes: paymentData.notes || undefined,
    });
  };

  const openEdit = (debt: any) => {
    if (!canEdit || formPending || createUncertain) return;
    formLock.current = false;
    setFormError("");
    setFormData({
      direction: normalizeDebtDirection(debt.direction),
      customerName: debt.customerName,
      customerPhone: debt.customerPhone || "",
      description: debt.description || "",
      currency: debt.currency,
      totalAmount: debt.totalAmount,
      notes: debt.notes || "",
      amountReason: "",
    });
    correctionRequest.current = null;
    setEditingDebt(debt);
  };

  const openPayment = (debtId: string) => {
    if (!canEdit || paymentPending) return;
    if (paymentUncertain) { setShowPaymentDialog(true); return; }
    const debt = debts.find((item: any) => item.id === debtId);
    if (normalizeDebtDirection(debt?.direction) === "payable" && !canPayOut) return;
    paymentLock.current = false;
    setSelectedDebtId(debtId);
    setPaymentError("");
    resetPaymentForm();
    setShowPaymentDialog(true);
  };

  const openStatement = (id: string, opener: HTMLButtonElement) => {
    if (!canReadDebts) return;
    const key = ++statementSequence.current;
    statementSession.current = { key, open: true, opener, href: window.location.href };
    setStatement({ id, key, open: true });
  };

  const closeStatement = (key: number) => {
    if (statementSession.current?.key !== key) return;
    statementSession.current.open = false;
    // Keep the same React instance so Radix can observe data-state="closed"
    // and finish the CSS exit. Its query is disabled as soon as open is false.
    setStatement(current => current?.key === key ? { ...current, open: false } : current);
  };

  const finishStatementClose = (key: number) => {
    const session = statementSession.current;
    // Radix autofocus cleanup is deferred; never dismiss or refocus a newer open.
    if (!session || session.key !== key || session.open) return;
    statementSession.current = null;
    setStatement(null);
    if (window.location.href === session.href && session.opener?.isConnected && !session.opener.disabled &&
      !session.opener.closest('[hidden], [inert], [aria-hidden="true"]')) {
      const summary = session.opener.closest('.db-extra:not([open])')?.querySelector('summary');
      (summary ?? session.opener).focus({ preventScroll: true });
    }
  };

  const openHistory = (debt: any, opener: HTMLButtonElement) => {
    openStatement(debt.id, opener);
  };

  const openCreateDialog = () => {
    if (!canEdit || formPending) return;
    if (createUncertain) { setShowAddDialog(true); return; }
    formLock.current = false;
    setFormError("");
    resetForm();
    setShowAddDialog(true);
  };

  const openAccountAddition = (account: DebtAccountSummary | null = null, draft: { amount: string; description: string; notes: string } | null = null) => {
    if (!canEdit || !canReadDebts || !identityIsCurrent()) return;
    setAdditionContext(identityContext);
    setAdditionAccount(account);
    setAdditionDraft(draft);
    setAdditionOpen(true);
  };

  const continueAccountAddition = (account: DebtAccountSummary) => {
    if (formBlocked || formLock.current || unifiedCustomerRequest.current.pending || !identityIsCurrent() || !canReadDebts || !canEdit) return;
    if (secondaryAccountMode ? !secondaryAccountValid || secondaryAccount?.id !== account.id :
      selectedProfile ? checkingAccount || lookupFailed || profileAccounts.length !== 1 || profileAccounts[0].id !== account.id : false) return;
    cancelUnifiedCustomer();
    setShowAddDialog(false);
    openAccountAddition(account, { amount: formData.totalAmount, description: formData.description, notes: formData.notes });
  };

  const matchingExistingAccounts = selectedProfile ? profileAccounts : (profileRequired || profileAvailable || workflowUnready || legacySuggestions.isError ? [] : legacySuggestions.data || []).filter(account =>
    normalizeDebtDirection(account.direction) === formData.direction &&
    account.currency === formData.currency &&
    (!account.customerProfileId &&
    ((formData.customerPhone.trim() && account.customerPhone === formData.customerPhone.trim()) ||
      (formData.customerName.trim() && account.customerName.trim().toLocaleLowerCase() === formData.customerName.trim().toLocaleLowerCase())))
  );
  const registrationBlocked = formBlocked || blockNewAccount || unifiedCustomerLoading || (!editingDebt && workflowUnready) || secondaryAccountMode ||
    (!editingDebt && formData.direction === "receivable" && (profileRequired || profileAvailable) &&
      (!canReadDebts || !profileAvailable || !selectedProfile || selectedProfileContext.current !== identityContext));

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDirection("desc");
    }
  };

  const sortLabels: Record<SortField, string> = {
    customerName: text("الاسم", "Name"),
    totalAmount: text("المبلغ الإجمالي", "Total amount"),
    remainingAmount: text("المبلغ المتبقي", "Remaining amount"),
    createdAt: text("تاريخ الإنشاء", "Created date"),
  };

  const view = useDebtView();
  const board = !targetId && view.grid && canReadDebts;
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [compactTools, setCompactTools] = useState(false);
  const inspectOpener = useRef<HTMLButtonElement | null>(null);
  // Resolve against the latest filtered list; never reuse a balance from a prior selection.
  const inspected = board && !listError && !isLoading && inspectId
    ? filteredDebts.find(row => row.id === inspectId) : undefined;
  useEffect(() => {
    if (!inspected && inspectId) setInspectId(null);
  }, [inspectId, inspected]);
  const boardActions = {
    canEdit, canPayOut, canOpenCustomer,
    canControl: canPayOut && ownerFilters,
    format: formatAmount, statement: openStatement, payment: openPayment,
    edit: openEdit, add: openAccountAddition, manage: setControlId,
    profile: (id: string, button: HTMLButtonElement) => {
      if (!canOpenCustomer) return;
      profileOpener.current = button;
      setProfileDebtId(id);
    },
  };

  return (
    <>
      {profileDebt?.customerProfileId && <Suspense fallback={<p role="status">{text("جارٍ فتح الملف…", "Opening profile…")}</p>}>
        <DebtCustomerDrawer drawerOnly profile={{ id: profileDebt.customerProfileId, name: profileDebt.customerName, phone: profileDebt.customerPhone, publicCode: "" }}
          disabled={false} onChange={() => {}} onSaved={() => {}} onOpenChange={open => {
            if (!open) {
              setProfileDebtId(null); void refetch(); void refetchStats();
              requestAnimationFrame(() => {
                const from = profileOpener.current;
                (from?.closest('.db-extra:not([open])')?.querySelector('summary') ?? from)?.focus();
              });
            }
          }} />
      </Suspense>}
      <CounterPage page="debts" className={`pearl-08-finance pearl-08-debts milon-v8-page tp-debt-page${board ? " db-board" : ""}${inspected ? " db-open" : ""}${board && compactTools ? " db-tools-open" : ""}`}>
      {targetId && targetDebt.isError && <p role="alert">{text("تعذر تحميل حساب الدين المحدد", "The selected debt account could not load")}</p>}
      {targetId && targetDebt.isLoading && <p role="status">{text("جارٍ تحميل حساب الدين المحدد…", "Loading the selected debt account…")}</p>}
      <div className="min-w-0 space-y-4" data-milon-page="Debts" data-launcher-page-pending={(canReadDebts && !listError && isLoading) || undefined} dir={isRtl ? "rtl" : "ltr"}>
        <CounterPageHeader
          className="tp-debt-header"
          icon={BookOpen}
          eyebrow={text("إدارة الذمم", "Debt accounts")}
          title={text("دفتر الديون", "Debt ledger")}
          subtitle={text("حساب متراكم لكل زبون: أضف على رصيده السابق وتابع الزيادات والدفعات بكشف واحد لكل عملة.", "A cumulative account for each customer: track additions and payments in one statement per currency.")}
          actions={canEdit && !targetId ? (
            <>
              {!profileRequired && !profileAvailable && !workflowUnready && canReadDebts && <Button onClick={() => openAccountAddition()} className="counter-action-primary" data-testid="debt-add-existing"><Plus aria-hidden="true" className="w-4 h-4" />{text("إضافة إلى حساب سابق", "Add to existing account")}</Button>}
              <Button onClick={openCreateDialog} disabled={workflowUnready} variant="outline" className="counter-action-secondary" data-testid="debt-register"><Plus aria-hidden="true" className="w-4 h-4 ms-2" />{profileRequired || profileAvailable || workflowUnready ? manualCopy("تسجيل دين", "Register debt", "تۆمارکردنی قەرز") : text("إضافة دين جديد", "Register new debt")}</Button>
            </>
          ) : undefined}
        />
        {!canEdit && canReadDebts && (
          <p
            className="counter-status border milon-v8-status--neutral"
            data-testid="debts-read-only"
            dir={isRtl ? "rtl" : "ltr"}
          >
            {text("عرض فقط — السجل والتفاصيل وكشف الحساب متاحة.", "View only — history, details, and statements remain available.")}
          </p>
        )}

        {/* Summary: لنا / علينا / الصافي (IQD and USD shown separately) */}
        {canReadDebts && !targetId && (
          <section className="space-y-3 tp-debt-overview" aria-label={text("ملخص جميع الحسابات", "All-account summary")} aria-busy={statsFetching}>
            <p className="milon-v8-section-title text-base font-semibold">{text("ملخص جميع الحسابات — لا يتغير بفلاتر السجل", "All-account summary — unaffected by register filters")}</p>
            {statsError ? (
              <div role="alert" className="milon-v8-state milon-v8-status--danger flex flex-wrap items-center gap-3">
                <p>{text("تعذر تأكيد ملخص الأرصدة. لا تمثل الأرقام السابقة قراءة مؤكدة الآن.", "The balance summary cannot be confirmed. Previous figures are not a confirmed current reading.")}</p>
                <Button variant="outline" onClick={() => refetchStats()}>{text("تحديث الملخص", "Refresh summary")}</Button>
              </div>
            ) : stats ? (
              <>
                {statsFetching && <p role="status" className="milon-v8-muted text-sm">{text("جارٍ تحديث الملخص — الأرقام المعروضة آخر قراءة معروفة.", "Updating summary — displayed figures are the last known reading.")}</p>}
                <div className="counter-summary pearl-08-summary milon-v8-panel tp-debt-summary" data-testid="debts-summary">
                  <div className="border-b border-[var(--counter-grid)] p-4 xl:border-b-0 xl:border-s"><p className="text-sm font-semibold text-[var(--milon-ink)]">{text("لنا · المتبقي عند الآخرين", "Owed to us · outstanding")}</p><p className="mt-2 text-xl font-semibold text-[var(--milon-ink)]"><CurrencyLines iqd={stats.receivable.remainingIQD} usd={stats.receivable.remainingUSD} showUsd={showUsd} /></p><p className="mt-1 text-sm milon-v8-muted">{stats.receivable.active} {text("دين نشط لنا", "active receivable accounts")}</p></div>
                  <div className="border-b border-[var(--counter-grid)] p-4 sm:border-s xl:border-b-0"><p className="text-sm font-semibold text-[var(--milon-ink)]">{text("علينا · المتبقي للآخرين", "Owed by us · outstanding")}</p><p className="mt-2 text-xl font-semibold text-[var(--milon-ink)]"><CurrencyLines iqd={stats.payable.remainingIQD} usd={stats.payable.remainingUSD} showUsd={showUsd} /></p><p className="mt-1 text-sm milon-v8-muted">{stats.payable.active} {text("دين نشط علينا", "active payable accounts")}</p></div>
                  <div className="border-b border-[var(--counter-grid)] p-4 sm:border-b-0 xl:border-s"><p className="text-sm font-semibold text-[var(--milon-ink)]">{text("الصافي (لنا − علينا)", "Net (to us − by us)")}</p><p className="mt-2 text-xl font-semibold text-[var(--milon-ink)]"><CurrencyLines iqd={Math.abs(stats.netIQD)} usd={Math.abs(stats.netUSD)} showUsd={showUsd} /></p><p className="mt-1 text-sm milon-v8-muted">{netHelper}</p></div>
                  <div className="p-4 sm:border-s"><p className="text-sm font-semibold text-[var(--milon-ink)]">{text("كل السجلات", "All accounts")}</p><p className="counter-num milon-v8-number mt-2 text-xl font-semibold text-[var(--milon-ink)]">{stats.allRecords}</p><p className="mt-1 text-sm milon-v8-muted">{text("لنا", "To us")} {stats.receivable.count} · {text("علينا", "By us")} {stats.payable.count}</p></div>
                </div>
              </>
            ) : statsLoading ? <p role="status" className="milon-v8-state milon-v8-muted">{text("جارٍ تحميل ملخص الحسابات…", "Loading account summary…")}</p> : null}
          </section>
        )}

        {canReadDebts && !targetId && listError && (
          <CounterPanel><div role="alert" className="pearl-08-load-error" data-testid="debts-list-error">
            <p>{text("تعذّر تحميل القائمة. الملخص أعلاه مستقل عن نتائج البحث", "The list could not load. The summary above is independent of search results.")}</p>
            <Button variant="outline" onClick={() => refetch()} disabled={listFetching}>{text("إعادة تحميل القائمة", "Reload list")}</Button>
          </div></CounterPanel>
        )}

        {/* Direction tabs */}
        <section className="pearl-08-filter-region" aria-label={text("نوع الدين والبحث", "Debt direction and search")}>
          <div className="db-tab-row">
          <div role="group" aria-label={text("نوع الدين", "Debt direction")} className="pearl-08-tabs" data-testid="debt-direction-tabs">
          {DIRECTION_TABS.map(({ key, label }) => {
            const active = directionFilter === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setDirectionFilter(key)}
                className={`min-h-11 px-2 text-sm font-semibold transition-colors ${active ? "bg-[var(--milon-selected)] text-[var(--milon-ink)]" : "text-[var(--milon-muted)] hover:bg-[var(--milon-hover)] hover:text-[var(--milon-ink)]"}`}
              >
                {label} <span className="counter-num opacity-80">({listCountsAvailable ? directionCounts[key] : "—"})</span>
              </button>
            );
          })}
          </div>

          {board && <button className="db-tools" type="button" aria-expanded={compactTools}
            onClick={() => setCompactTools(open => !open)}>
            <Filter size={16} aria-hidden="true" />
            {agingLocale.copy("تصفية وترتيب", "Filter and sort", "پاڵاوتن و ڕیزکردن")}
            {(hasActiveFilters || statusFilter !== "all") && <span aria-hidden="true">•</span>}
            {compactTools ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>}
          {canReadDebts && !targetId && <DebtViewSwitch grid={view.grid} change={view.change} />}
          </div>
        {/* Search & Filter Section */}
        <div className="pearl-08-filter-body">
          <div className="space-y-4">
          {/* Main search row */}
          <CounterToolbar label={text("أدوات البحث والتصفية", "Search and filter tools")} className="flex-col md:flex-row tp-debt-search">
            <div className="relative flex-1">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                    aria-label={text("بحث في السجل", "Search the register")}
                placeholder={text("بحث بالاسم أو الهاتف أو الوصف...", "Search by name, phone or description…")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                maxLength={200}
                className="ps-10"
              />
            </div>
            <Select value={statusFilter} onValueChange={value => setStatusFilter(value as typeof statusFilter)}>
              <SelectTrigger aria-label={text("الحالة", "Status")} className="w-full md:w-[140px]">
                <SelectValue placeholder={text("الحالة", "Status")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{text("كل الحالات", "All statuses")}</SelectItem>
                <SelectItem value="active">{text("نشط", "Active")}</SelectItem>
                <SelectItem value="paid">{text("مسدد", "Settled")}</SelectItem>
                <SelectItem value="overdue">{agingLocale.copy("متأخر", "Overdue", "دواخراو")}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={currencyFilter} onValueChange={value => setCurrencyFilter(value as typeof currencyFilter)}>
              <SelectTrigger aria-label={text("العملة", "Currency")} className="w-full md:w-[140px]">
                <SelectValue placeholder={text("العملة", "Currency")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{text("كل العملات", "All currencies")}</SelectItem>
                <SelectItem value="IQD">{text("دينار (IQD)", "Iraqi dinar (IQD)")}</SelectItem>
                <SelectItem value="USD">{text("دولار (USD)", "US dollar (USD)")}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={agingFilter} onValueChange={(value) => setAgingFilter(value as DebtAgingFilter)}>
              <SelectTrigger aria-label={agingLocale.copy("عمر الدين", "Debt aging", "تەمەنی قەرز")} className="w-full md:w-[180px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{agingLocale.copy("كل أعمار الديون", "All aging buckets", "هەموو تەمەنی قەرزەکان")}</SelectItem>
                {DEBT_AGING_BUCKETS.map(bucket => <SelectItem key={bucket} value={bucket}>{agingLocale.label(bucket)}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              aria-expanded={showAdvancedFilters}
              aria-controls="pearl-08-debt-advanced-filters"
              aria-label={text("فلاتر متقدمة", "Advanced filters")}
              onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
              className={`counter-action-secondary gap-2 ${hasActiveFilters ? "!border-[var(--milon-warning)] !text-[var(--milon-warning)]" : ""}`}
            >
              <Filter className="w-4 h-4" />
              <span className="inline">{text("فلاتر متقدمة", "Advanced filters")}</span>
              {showAdvancedFilters ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              {hasActiveFilters && (
                <span className="w-2 h-2 rounded-full bg-primary" />
              )}
            </Button>
          </CounterToolbar>

          {/* Advanced filters (collapsible) */}
          {showAdvancedFilters && (
            <div id="pearl-08-debt-advanced-filters" className="border-t border-[var(--counter-grid)] pt-4 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {ownerFilters && <>
                  <label className="grid w-full min-w-0 gap-1 text-sm sm:w-52">{agingLocale.copy("منشئ الحساب","Created by","دروستکەر")}
                    <select value={creatorFilter} onChange={e=>setCreatorFilter(e.target.value)} className="h-11 min-w-0 rounded-md border bg-background px-2">
                      <option value="">{agingLocale.copy("جميع المستخدمين","All users","هەموو بەکارهێنەران")}</option>
                      {creators.map(([id,name])=><option key={id} value={id}>{name || agingLocale.copy("مستخدم سابق","Previous user","بەکارهێنەری پێشوو")} · {id.slice(-6)}</option>)}
                    </select>
                  </label>
                  <label className="grid w-full min-w-0 gap-1 text-sm sm:w-52">{agingLocale.copy("ارتباطات الحركات","Movement links","بەستەرەکانی جووڵە")}
                    <select value={documentFilter} onChange={e=>setDocumentFilter(e.target.value as typeof documentFilter)} className="h-11 min-w-0 rounded-md border bg-background px-2">
                      <option value="all">{agingLocale.copy("جميع المصادر","All sources","هەموو سەرچاوەکان")}</option>
                      <option value="sale">{agingLocale.copy("بيع","Sale","فرۆشتن")}</option>
                      <option value="repair">{agingLocale.copy("صيانة","Repair","چاککردنەوە")}</option>
                      <option value="purchase">{agingLocale.copy("شراء من زبون","Customer purchase","کڕین لە کڕیار")}</option>
                      <option value="none">{agingLocale.copy("دون هذه الروابط","None of these links","بێ ئەم بەستەرانە")}</option>
                    </select>
                  </label>
                  {details?.isError && <span role="alert">{agingLocale.copy("تعذر تحميل روابط الحسابات. امسح الفلاتر لإظهار الكل.","Links unavailable. Clear filters to show all.","بەستەرەکان بەردەست نین. پاڵاوتنەکان بسڕەوە.")}</span>}
                </>}
                <label htmlFor="debt-filter-date-basis" className="text-sm text-muted-foreground">{agingLocale.copy("تصفية حسب", "Date filter basis", "پاڵاوتن بەپێی")}</label>
                <Select value={dateBasis} onValueChange={(value) => setDateBasis(value as DebtDateBasis)}>
                  <SelectTrigger id="debt-filter-date-basis" aria-label={agingLocale.copy("أساس فلتر التاريخ", "Date filter basis", "بنەمای پاڵاوتنی بەروار")} className="w-full sm:w-[200px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="created">{agingLocale.copy("تاريخ إنشاء الحساب", "Account creation date", "بەرواری دروستکردنی هەژمار")}</SelectItem>
                    <SelectItem value="due">{agingLocale.copy("تاريخ الاستحقاق", "Due date", "بەرواری شایستەبوون")}</SelectItem>
                  </SelectContent>
                </Select>
                <span className="text-xs milon-v8-muted">{agingLocale.copy("الأيام بتوقيت بغداد؛ الأرصدة حالية لا تاريخية", "Baghdad dates; current, not historical balances", "بەرواری بەغدا؛ باڵانسی ئێستا نەک مێژوویی")}</span>
              </div>
              <div className="flex flex-col md:flex-row gap-3 items-end">
                {/* Date range */}
                <div className="flex-1 space-y-1.5">
                  <label htmlFor="debt-filter-from" className="text-sm font-medium text-muted-foreground flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    {text("من تاريخ", "From date")}
                  </label>
                  <Input
                    id="debt-filter-from"
                    aria-label={text("من تاريخ", "From date")}
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="h-12 text-base"
                  />
                </div>
                <div className="flex-1 space-y-1.5">
                  <label htmlFor="debt-filter-to" className="text-sm font-medium text-muted-foreground flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    {text("إلى تاريخ", "To date")}
                  </label>
                  <Input
                    id="debt-filter-to"
                    aria-label={text("إلى تاريخ", "To date")}
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="h-12 text-base"
                  />
                </div>

                {/* Sort */}
                <div className="flex-1 space-y-1.5">
                  <label htmlFor="debt-filter-sort" className="text-sm font-medium text-muted-foreground flex items-center gap-1">
                    <ArrowUpDown className="w-3 h-3" />
                    {text("ترتيب حسب", "Sort by")}
                  </label>
                  <Select value={sortField} onValueChange={(v) => setSortField(v as SortField)}>
                    <SelectTrigger id="debt-filter-sort" aria-label={text("ترتيب حسب", "Sort by")} className="h-12">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="createdAt">{text("تاريخ الإنشاء", "Created date")}</SelectItem>
                      <SelectItem value="customerName">{text("اسم العميل", "Customer name")}</SelectItem>
                      <SelectItem value="totalAmount">{text("المبلغ الإجمالي", "Total amount")}</SelectItem>
                      <SelectItem value="remainingAmount">{text("المبلغ المتبقي", "Remaining amount")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Sort direction */}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSortDirection(sortDirection === "asc" ? "desc" : "asc")}
                  className="min-h-11 min-w-11 shrink-0 px-3"
                  style={{ minWidth: 44, minHeight: 44 }}
                  title={sortDirection === "asc" ? text("تصاعدي", "Ascending") : text("تنازلي", "Descending")}
                >
                  <ArrowUpDown className="w-4 h-4" />
                  <span className="text-xs me-1">{sortDirection === "asc" ? text("تصاعدي", "Ascending") : text("تنازلي", "Descending")}</span>
                </Button>

                {/* Clear filters */}
                {(hasActiveFilters || searchQuery || statusFilter !== "all") && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={clearAllFilters}
                    className="text-[var(--milon-muted)] hover:bg-[var(--milon-hover)] hover:text-[var(--milon-ink)]"
                  >
                    <X className="w-4 h-4 ms-1" />
                    {text("مسح فلاتر البحث", "Clear search filters")}
                  </Button>
                )}
              </div>
              {dateFrom && dateTo && dateFrom > dateTo && <p role="alert" className="text-sm text-[var(--milon-danger)]">{agingLocale.copy("تاريخ البداية يجب ألا يتجاوز تاريخ النهاية", "From date must not be later than to date", "بەرواری دەستپێک نابێت لە بەرواری کۆتایی دواتر بێت")}</p>}
            </div>
          )}

          {/* Results summary */}
          {!isLoading && !listError && (directionFilter !== "all" || searchQuery || statusFilter !== "all" || hasActiveFilters) && (
            <div className="flex flex-wrap items-center gap-3 border-t border-[var(--counter-grid)] pt-3">
              <span className="text-sm text-muted-foreground">
                {text("النتائج:", "Results:")} <span className="font-bold text-foreground">{filteredSummary.count}</span> {text("سجل", "accounts")}
              </span>
              {(["receivable", "payable"] as DebtDirection[]).map((dir) => {
                const sums = filteredSummary[dir];
                if (sums.iqd <= 0 && sums.usd <= 0) return null;
                const parts = [sums.iqd > 0 ? formatAmount(sums.iqd, "IQD") : null, sums.usd > 0 ? formatAmount(sums.usd, "USD") : null].filter(Boolean);
                return (
                  <span key={dir} className={`counter-status text-xs border ${DIRECTION_STYLE[dir].badge}`}>
                    {text("متبقي النتائج", "Remaining in results")} {directionLabels[dir].short}: <bdi dir="ltr">{parts.join(" · ")}</bdi>
                  </span>
                );
              })}
              {/* Active filter badges */}
              {agingFilter !== "all" && <span className="counter-status text-xs border border-[var(--milon-line)]">
                {agingLocale.label(agingFilter)}
                <button type="button" onClick={() => setAgingFilter("all")} className="inline-flex min-h-11 min-w-11 items-center justify-center" aria-label={agingLocale.copy("إزالة فلتر عمر الدين", "Remove aging filter", "لابردنی پاڵاوتنی تەمەنی قەرز")}><X aria-hidden="true" className="w-4 h-4" /></button>
              </span>}
              {statusFilter !== "all" && (
                  <span className="counter-status text-xs border border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-ink)]">
                    {text("الحالة:", "Status:")} {statusFilter === "active" ? text("نشط", "Active") : statusFilter === "overdue" ? agingLocale.copy("متأخر", "Overdue", "دواخراو") : text("مسدد", "Settled")}
                    <button type="button" onClick={() => setStatusFilter("all")} className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-[var(--milon-danger)]" aria-label={text("إزالة فلتر الحالة", "Remove status filter")}><X aria-hidden="true" className="w-4 h-4" /></button>
                  </span>
                )}
                {currencyFilter !== "all" && (
                  <span className="counter-status text-xs border border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-ink)]">
                    {text("العملة:", "Currency:")} {currencyFilter}
                    <button type="button" onClick={() => setCurrencyFilter("all")} className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-[var(--milon-danger)]" aria-label={text("إزالة فلتر العملة", "Remove currency filter")}><X aria-hidden="true" className="w-4 h-4" /></button>
                  </span>
                )}
                {(dateFrom || dateTo) && (
                  <span className="counter-status text-xs border border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-ink)]">
                    {dateBasis === "due" ? agingLocale.copy("الاستحقاق:", "Due date:", "شایستەبوون:") : text("التاريخ:", "Date:")} {dateFrom || "..."} → {dateTo || "..."}
                    <button type="button" onClick={() => { setDateFrom(""); setDateTo(""); }} className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-[var(--milon-danger)]" aria-label={text("إزالة فلتر التاريخ", "Remove date filter")}><X aria-hidden="true" className="w-4 h-4" /></button>
                  </span>
                )}
              {(hasActiveFilters || searchQuery || statusFilter !== "all") && (
                <Button type="button" variant="ghost" onClick={clearAllFilters}>
                  <X aria-hidden="true" className="h-4 w-4" />
                  {text("مسح فلاتر البحث", "Clear search filters")}
                </Button>
              )}
            </div>
          )}
          {canReadDebts && !targetId && !isLoading && !listError && debtPage && <DebtPagedAgingReport report={debtPage.agingReport} today={debtPage.today} busy={listFetching} />}
          </div>
        </div>
        </section>

        {/* Sort quick buttons (visible when list is shown) */}
        {!isLoading && !listError && filteredDebts.length > 0 && (
          <CounterToolbar label={text("الترتيب السريع", "Quick sort")} className="py-2 tp-debt-sort">
            <span className="text-xs text-muted-foreground">{text("ترتيب سريع:", "Quick sort:")}</span>
            {(Object.entries(sortLabels) as [SortField, string][]).map(([field, label]) => (
              <button
                key={field}
                type="button"
                onClick={() => toggleSort(field)}
                data-debt-sort={field}
                style={{ minWidth: 44, minHeight: 44 }}
                className={`min-h-11 min-w-11 shrink-0 text-sm px-2.5 py-1 border transition-colors ${
                  sortField === field
                    ? "bg-[var(--milon-hover)] text-[var(--milon-ink)] border-[var(--milon-line)]"
                    : "bg-[var(--milon-surface)] text-[var(--milon-muted)] border-[var(--counter-line)] hover:border-[var(--milon-line)] hover:text-[var(--milon-ink)]"
                }`}
              >
                {label}
                {sortField === field && (
                  <span className="me-1">{sortDirection === "asc" ? "↑" : "↓"}</span>
                )}
              </button>
            ))}
          </CounterToolbar>
        )}

        {/* Debts List */}
        {listFetching && !isLoading && !listError && <p role="status" className="milon-v8-muted text-sm">{text("جارٍ تحديث السجل — الأرصدة المعروضة آخر قراءة معروفة.", "Updating register — displayed balances are the last known reading.")}</p>}
        {!canReadDebts || listError ? null : isLoading ? (
          <div className="milon-v8-state" aria-busy="true">
            <p role="status" className="milon-v8-muted">{text("جارٍ تحميل حسابات الديون…", "Loading debt accounts…")}</p>
            <TableSkeleton rows={5} columns={4} showStats={0} />
          </div>
        ) : filteredDebts.length === 0 ? (
          <CounterPanel>
          <div className="text-center py-12 text-muted-foreground">
            <BookOpen className="w-12 h-12 mx-auto mb-3 opacity-30" />
            <p role="status">{hasSearchFilters ? manualCopy("لا توجد نتائج مطابقة للبحث", "No accounts match your search", "هیچ هەژمارێک لەگەڵ گەڕانەکەت ناگونجێت") : directionFilter === "payable" ? manualCopy("لا توجد ديون علينا", "No debts owed by us", "هیچ قەرزێک لەسەرمان نییە") : directionFilter === "receivable" ? manualCopy("لا توجد ديون لنا", "No debts owed to us", "هیچ قەرزێک بۆمان نییە") : manualCopy("لا توجد سجلات ديون", "No debt accounts", "هیچ هەژماری قەرزێک نییە")}</p>
            {hasSearchFilters && (
              <Button variant="ghost" size="sm" onClick={clearAllFilters} className="mt-2 text-primary">
                {manualCopy("مسح فلاتر البحث", "Clear search filters", "سڕینەوەی پاڵاوتنەکانی گەڕان")}
              </Button>
            )}
          </div>
          </CounterPanel>
        ) : board ? (
          <DebtGrid rows={filteredDebts} selected={inspected?.id} actions={boardActions} today={agingToday}
            select={(id, opener) => { inspectOpener.current = opener; setInspectId(id); }} />
        ) : (
          <CounterPanel className="tp-debt-register" title={text("سجل الحسابات", "Account register")} actions={<span className="counter-num text-sm font-semibold text-[var(--milon-ink)]">{filteredSummary.count} {text("سجل", "accounts")}</span>}>
          <div className="counter-table-wrap pearl-08-account-list" role="list" aria-label={text("سجل حسابات الديون", "Debt account register")}>
            {filteredDebts.map((debt: any) => {
              const statusInfo = statusLabels[debt.status] || statusLabels.active;
              const StatusIcon = statusInfo.icon;
              const remaining = parseFloat(debt.remainingAmount) || 0;
              const total = parseFloat(debt.totalAmount) || 0;
              const paid = parseFloat(debt.paidAmount) || 0;
              const progress = total > 0 ? (paid / total) * 100 : 0;
              const direction = normalizeDebtDirection(debt.direction);
              const dirLabels = directionLabels[direction];
              const dirStyle = DIRECTION_STYLE[direction];
              const DirIcon = dirStyle.icon;
              const payBlocked = direction === "payable" && !canPayOut;

              return (
                <article key={debt.id} role="listitem" data-account-direction={direction} className="pearl-08-account-row">
                  <div className="pearl-08-account-grid">
                    {/* Customer Info */}
                    <div className="flex-1 min-w-0 tp-debt-identity">
                      <p className="tp-debt-reference mb-1 text-sm font-medium text-muted-foreground">{text("حساب", "Account")} {debt.currency} · <bdi dir="ltr" className="break-all">{debt.id}</bdi></p>
                      <div className="tp-debt-name-line flex flex-wrap items-center gap-2 mb-1">
                        <User className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                        <bdi dir="auto" className="pearl-08-customer-name">{debt.customerName}</bdi>
                        <span className={`counter-status text-xs border ${dirStyle.badge}`} data-debt-direction={direction}>
                          <DirIcon className="w-3 h-3" />
                          {dirLabels.title}
                        </span>
                        <span className={`counter-status text-xs border ${statusInfo.color}`}>
                          <StatusIcon className="w-3 h-3" />
                          {total === 0 && paid === 0 && remaining === 0 ? (workspaceLocale === "ckb" ? "داخراو بەبێ پارەدان" : text("مسوّى دون دفعة", "Settled without payment")) : statusInfo.label}
                        </span>
                        <span className="border border-[var(--counter-grid)] bg-[var(--counter-bar)] px-1.5 py-0.5 text-xs text-[var(--milon-muted)]">
                          {debt.currency}
                        </span>
                      </div>
                      <DebtDueStatus row={debt} today={agingToday} />
                      {direction === "receivable" && !targetId && (debt.customerProfileId ? (
                        canOpenCustomer ? <Button type="button" variant="outline" className="my-1 min-h-11 gap-2" onClick={event => {
                          profileOpener.current = event.currentTarget;
                          setProfileDebtId(debt.id);
                        }}><User aria-hidden="true" className="h-4 w-4" />{workspaceLocale === "ckb" ? "پەڕگەی کڕیار" : text("ملف الزبون", "Customer profile")}</Button>
                          : <p className="text-sm text-muted-foreground">{workspaceLocale === "ckb" ? "بە پەڕگەوە بەستراوەتەوە" : text("مرتبط بملف", "Profile linked")}</p>
                      ) : <p className="my-1 text-sm text-muted-foreground" data-unassigned-debt="true">{workspaceLocale === "ckb" ? "بێ پەڕگە · هەژمارێکی سەربەخۆ" : text("بدون ملف · حساب مستقل", "No profile · separate account")}</p>)}
                      {debt.customerPhone && (
                        <div className="flex items-center gap-1 text-sm text-muted-foreground">
                          <Phone aria-hidden="true" className="w-3 h-3 shrink-0" />
                          <bdi dir="ltr" className="break-all">{debt.customerPhone}</bdi>
                        </div>
                      )}
                      {debt.description && (
                        <div className="flex items-start gap-1 text-sm text-muted-foreground mt-0.5">
                          <FileText aria-hidden="true" className="w-3 h-3 shrink-0 mt-1" />
                          <bdi dir="auto" className="pearl-08-wrap min-w-0">{debt.description}</bdi>
                        </div>
                      )}
                    </div>

                    {/* Amount Info */}
                    <div className="pearl-08-account-money">
                      <div className="tp-debt-total text-sm text-muted-foreground">
                        {text("الإجمالي:", "Total:")} <span className="counter-num font-medium text-foreground">{formatAmount(total, debt.currency)}</span>
                      </div>
                      <div className="tp-debt-remaining text-sm">
                        {direction === "payable" ? text("المتبقي علينا", "Remaining owed by us") : text("المتبقي لنا", "Remaining owed to us")}: <span className={`counter-num font-bold ${dirStyle.amount}`}>{formatAmount(remaining, debt.currency)}</span>
                      </div>
                      {/* Progress bar */}
                      <div className="tp-debt-progress w-full h-1.5 bg-[var(--counter-grid)] overflow-hidden mt-1">
                        <div
                          className="h-full bg-[var(--milon-success)] transition-all"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {dirLabels.settled}: <span className="counter-num">{formatAmount(paid, debt.currency)} ({progress.toFixed(0)}%)</span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="pearl-08-row-actions">
                      <Button
                        variant="outline"
                        className="counter-action-secondary"
                        size="sm"
                        data-testid={`debt-statement-${debt.id}`}
                        data-statement-opener=""
                        aria-label={`${text("كشف الدين", "Debt statement for")} ${debt.customerName}`}
                        onClick={event => openStatement(debt.id, event.currentTarget)}
                      >
                        <FileText aria-hidden="true" className="w-4 h-4 ms-1.5" />
                        {text("كشف الدين", "Debt statement")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        data-statement-opener=""
                        onClick={event => openHistory(debt, event.currentTarget)}
                        title={text("كل حركات الحساب: زيادات وتسديدات ورصيد جارٍ", "All account movements: additions, payments and running balance")}
                        aria-label={`${text("سجل حركات", "Movements for")} ${debt.customerName}`}
                      >
                        <FileText aria-hidden="true" className="w-3.5 h-3.5" />
                        {text("الحركات", "Movements")}
                      </Button>
                    {canEdit && (
                      <>
                        <Button variant="outline" className="counter-action-secondary" data-testid={`debt-add-to-${debt.id}`} aria-label={`${text("إضافة دين إلى حساب", "Add debt to account")} ${debt.customerName} ${debt.currency}`} onClick={() => openAccountAddition(debt)}><Plus aria-hidden="true" className="w-4 h-4" />{text("زيادة على الحساب", "Add to balance")}</Button>
                        <Button
                          size="sm"
                          variant="outline"
                          data-debt-payment={direction}
                          onClick={() => openPayment(debt.id)}
                          className={direction === "payable" ? "border-[var(--milon-warning)] text-[var(--milon-warning)] hover:bg-[var(--milon-hover)]" : "border-[var(--milon-success)] text-[var(--milon-success)] hover:bg-[var(--milon-hover)]"}
                          disabled={debt.status === "paid" || payBlocked}
                          title={payBlocked ? text("سداد دين علينا يحتاج صلاحية إدارة الحسابات", "Paying a debt we owe requires accounting management permission") : dirLabels.paymentAction}
                        >
                          <CreditCard aria-hidden="true" className="w-3.5 h-3.5 ms-1" />
                          {direction === "payable" ? text("سداد", "Pay") : text("تحصيل", "Collect")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openEdit(debt)}
                          title={text("تعديل", "Edit")}
                          aria-label={`${text("تعديل حساب", "Edit account")} ${debt.customerName}`}
                        >
                          <Edit aria-hidden="true" className="w-3.5 h-3.5" />
                          {text("تعديل", "Edit")}
                        </Button>
                        {canPayOut && sessionStorage.getItem("authRole") === "store_admin" && (
                          <Button type="button" variant="outline" size="sm" data-debt-controls={debt.id}
                            aria-haspopup="dialog" onClick={() => setControlId(debt.id)}>
                            {workspaceLocale === "ckb" ? "بەڕێوەبردنی هەژمار" : text("إدارة الحساب", "Manage account")}
                          </Button>
                        )}
                      </>
                    )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          </CounterPanel>
        )}

        {canReadDebts && !targetId && !isLoading && !listError && debtPage && (
          <nav aria-label={agingLocale.copy("صفحات سجل الديون", "Debt register pages", "پەڕەکانی تۆماری قەرز")} className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--counter-grid)] pt-3" data-testid="debts-pagination" aria-busy={listFetching}>
            <p role="status" className="counter-num text-sm milon-v8-muted">
              {agingLocale.copy("الصفحة", "Page", "پەڕە")} {debtPage.page} / {debtPage.pageCount} · {debtPage.totalCount} {agingLocale.copy("حساب مطابق", "matching accounts", "هەژماری گونجاو")}
            </p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" disabled={listFetching || debtPage.page <= 1} onClick={() => setPagination({ key: searchKey, page: debtPage.page - 1 })}>
                {agingLocale.copy("السابق", "Previous", "پێشوو")}
              </Button>
              <Button type="button" variant="outline" disabled={listFetching || debtPage.page >= debtPage.pageCount} onClick={() => setPagination({ key: searchKey, page: debtPage.page + 1 })}>
                {agingLocale.copy("التالي", "Next", "دواتر")}
              </Button>
            </div>
          </nav>
        )}

        {controlId && canReadDebts && canEdit && canPayOut && (
          <DebtControls key={controlId} id={controlId} close={() => setControlId(null)} refresh={() => {
            refreshDebts();
            void utils.debts.invalidate();
            void utils.accounting.invalidate();
          }} />
        )}
        {/* Add/Edit Debt Dialog */}
        <Dialog open={canEdit && (showAddDialog || !!editingDebt)} onOpenChange={(open) => { if (!open && !formPending && (!formLock.current || createUncertain)) { cancelUnifiedCustomer(); setShowAddDialog(false); setEditingDebt(null); } }}>
          <DialogContent className="pearl-08-dialog max-w-md max-h-[92dvh] overflow-y-auto border-[var(--counter-line)] bg-[var(--counter-panel)] shadow-none" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle>{editingDebt ? text("تعديل السجل", "Edit account") : profileRequired || profileAvailable ? manualCopy("تسجيل دين", "Register debt", "تۆمارکردنی قەرز") : text("إضافة دين جديد", "Register new debt")}</DialogTitle>
              <DialogDescription>{text("بيانات الحساب بعملة واحدة واتجاه واحد؛ التسجيل والتعديل ليسا قبضاً أو سداداً.", "One currency and one direction per account; registration and editing are not collection or payment.")}</DialogDescription>
            </DialogHeader>
            <form noValidate onSubmit={(event) => { event.preventDefault(); handleSubmit(); }} aria-busy={formPending} aria-describedby={formError ? "debt-form-error" : undefined}>
            <fieldset disabled={formBlocked} className="milon-v8-dialog-body min-w-0 space-y-4 py-4">
              <fieldset disabled={!!editingDebt} className="space-y-2" data-testid="debt-direction-choice">
                <legend className="text-sm font-medium mb-1">{text("نوع الدين *", "Debt direction *")}</legend>
                <div role="radiogroup" aria-label={text("نوع الدين", "Debt direction")} className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                  {(["receivable", "payable"] as DebtDirection[]).map((dir) => {
                    const active = formData.direction === dir;
                    const style = DIRECTION_STYLE[dir];
                    const Icon = style.icon;
                    return (
                      <button
                        key={dir}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        data-direction={dir}
                        tabIndex={active ? 0 : -1}
                        onKeyDown={(event) => {
                          if (editingDebt || formPending || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
                          event.preventDefault();
                          const next: DebtDirection = event.key === "Home" ? "receivable" : event.key === "End" ? "payable" : dir === "receivable" ? "payable" : "receivable";
                          changeDebtDirection(next);
                          event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-direction="${next}"]`)?.focus();
                        }}
                        onClick={() => changeDebtDirection(dir)}
                        className={`border-2 p-3 text-start transition-colors disabled:cursor-not-allowed disabled:opacity-70 ${active ? style.choice : "border-[var(--counter-line)] bg-[var(--counter-panel)] hover:border-[var(--milon-focus)]"}`}
                      >
                        <span className={`flex items-center gap-1.5 text-base font-bold ${style.amount}`}>
                          <Icon className="h-4 w-4" />
                          {directionLabels[dir].title}
                        </span>
                        <span className="mt-1 block text-xs leading-5 text-muted-foreground">{directionLabels[dir].hint}</span>
                      </button>
                    );
                  })}
                </div>
                {editingDebt && <p className="text-xs text-muted-foreground">{text("نوع الدين ثابت بعد التسجيل.", "Debt direction is fixed after registration.")}</p>}
              </fieldset>
              {!editingDebt && canReadDebts && (profileRequired || profileAvailable) && <div className="space-y-2" data-testid="debt-secondary-route">
                <Button type="button" variant="link" disabled={formBlocked || unifiedCustomerLoading} onClick={() => {
                  cancelUnifiedCustomer(); setFormError(""); setSecondaryAccount(null); setSecondaryAccountValid(false);
                  setSecondaryAccountMode(previous => !previous);
                }}>{secondaryAccountMode ? manualCopy("العودة إلى ملف الزبون", "Back to customer profile", "گەڕانەوە بۆ پەڕگەی کڕیار") : manualCopy("دين سابق بلا ملف أو دين علينا", "Existing debt without a profile or owed by us", "قەرزی پێشوو بێ پەڕگە یان قەرز لەسەر ئێمە")}</Button>
                {secondaryAccountMode && <>
                  <p className="text-sm text-muted-foreground">{manualCopy("اختر الحساب السابق صراحةً بالعملة والاتجاه المحددين؛ ستُنقل تفاصيل الدين إلى نموذج الزيادة دون حفظ تلقائي.", "Explicitly choose the existing account in this currency and direction. Debt details carry into the addition form; nothing is saved automatically.", "هەژماری پێشوو بە دراو و ئاراستەی دیاریکراو بە ئاشکرا هەڵبژێرە؛ وردەکارییەکان بۆ فۆڕمی زیادکردن دەگوازرێنەوە و خۆکارانە پاشەکەوت ناکرێن.")}</p>
                  <ExistingDebtAccountPicker key={`${identityContext}:${formData.direction}:${formData.currency}`} value={secondaryAccount?.id || ""} direction={formData.direction} currency={formData.currency} scope="manual-adjustment" disabled={formBlocked}
                    onValidityChange={setSecondaryAccountValid} onChange={(_id, account) => {
                      if (!identityIsCurrent() || !canReadDebts || !canEdit || formBlocked) return;
                      if (account?.direction === "receivable" && account.customerProfileId) {
                        setSecondaryAccount(null); setFormError(manualCopy("لهذا الحساب ملف زبون؛ اختره من بحث ملف الزبون.", "This account has a customer profile; select it using customer profile search.", "ئەم هەژمارە پەڕگەی کڕیاری هەیە؛ لە گەڕانی پەڕگەی کڕیار هەڵیبژێرە.")); return;
                      }
                      setFormError(""); setSecondaryAccount(account || null);
                    }} emptyOptionLabel={manualCopy("اختر حساباً سابقاً", "Choose an existing account", "هەژمارێکی پێشوو هەڵبژێرە")} />
                </>}
              </div>}
              {!editingDebt && !secondaryAccountMode && formData.direction === "payable" && profileAvailable && canReadDebts && <div className="space-y-2">
                <p className="text-sm text-muted-foreground">{manualCopy("ربط الدائن بملف محفوظ اختياري؛ يبقى الالتزام علينا مستقلاً عن ديونه لنا ولا تحدث مقاصة أو حركة نقد.", "Optionally link this creditor to a saved profile; payable and receivable obligations remain independent with no offset or cash movement.", "بەستنی قەرزدەر بە پەڕگەی پاشەکەوتکراو هەڵبژاردەییە؛ قەرزی سەرمان و بۆمان جیا دەمێننەوە، بێ گۆڕینی نەقد.")}</p>
                <PosCustomerPicker key={`${identityContext}:creditor`} name="" phone="" selected={selectedProfileContext.current === identityContext ? selectedProfile : null} scope="debt" disabled={formBlocked || unifiedCustomerLoading || workflowUnready}
                  onSelect={selectUnifiedCustomer} onClear={() => { cancelUnifiedCustomer(); selectedProfileContext.current = null; setSelectedProfile(null); setFormData(previous => ({ ...previous, customerName: "", customerPhone: "" })); }} />
              </div>}
              {!editingDebt && secondaryAccountMode ? null : !editingDebt && formData.direction === "receivable" && (profileRequired || profileAvailable || workflowUnready) ? (
                <>
                {unifiedCustomerLoading && <p role="status">{manualCopy("جارٍ التحقق من ملف الزبون…", "Verifying customer profile…", "پشتڕاستکردنەوەی پەڕگەی کڕیار…")}</p>}
                <PosCustomerPicker key={identityContext} name="" phone="" selected={selectedProfileContext.current === identityContext ? selectedProfile : null} required scope="debt" disabled={formBlocked || unifiedCustomerLoading || workflowUnready || !profileAvailable || !canReadDebts}
                  onSelect={selectUnifiedCustomer}
                  onClear={() => { cancelUnifiedCustomer(); selectedProfileContext.current = null; setFormError(""); setSelectedProfile(null); setFormData(previous => ({ ...previous, customerName: "", customerPhone: "" })); }} />
                {(!profileAvailable || workflowUnready) && <p role="alert">{manualCopy("دليل الزبائن غير متاح؛ لا يمكن تسجيل دين جديد قبل التحقق.", "The customer directory is unavailable; new debt registration requires verification.", "ڕێبەری کڕیاران بەردەست نییە؛ پێش پشکنین قەرزێکی نوێ تۆمار ناکرێت.")}</p>}
                </>
              ) : (<>
              <div>
                <label className="text-sm font-medium mb-1 block" htmlFor="debt-party-name">{directionLabels[formData.direction].party} *</label>
                <Input
                  aria-label={directionLabels[formData.direction].party}
                  id="debt-party-name" disabled={!!editingDebt?.customerProfileId || !!selectedProfile}
                  value={formData.customerName}
                  onChange={(e) => setFormData({ ...formData, customerName: e.target.value })}
                  placeholder={formData.direction === "payable" ? text("مثال: محل الأمين للهواتف", "Example: a phone store") : text("اسم الزبون", "Customer name")}
                />
              </div>
              <div>
                <label htmlFor="debt-party-phone" className="text-sm font-medium mb-1 block">{text("رقم الهاتف", "Phone number")}</label>
                <Input id="debt-party-phone" disabled={!!editingDebt?.customerProfileId || !!selectedProfile} type="tel" dir="ltr"
                    aria-label={text("رقم الهاتف", "Phone number")}
                  value={formData.customerPhone}
                  onChange={(e) => setFormData({ ...formData, customerPhone: e.target.value })}
                  placeholder={text("رقم الهاتف", "Phone number")}
                />
              </div>
              </>)}
              <div>
                <label htmlFor="debt-description" className="text-sm font-medium mb-1 block">{text("الوصف (بضاعة أو مبلغ)", "Description (goods or amount)")}</label>
                <Input
                  id="debt-description"
                    aria-label={text("الوصف", "Description")}
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder={text("مثال: iPhone 15 Pro Max أسود", "Example: iPhone 15 Pro Max Black")}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="debt-currency" className="text-sm font-medium mb-1 block">{text("العملة", "Currency")}</label>
                  <Select disabled={!!editingDebt || formPending} value={formData.currency} onValueChange={(v: "IQD" | "USD") => { cancelUnifiedCustomer(); setSecondaryAccount(null); setSecondaryAccountValid(false); setFormError(""); setFormData({ ...formData, currency: v }); }}>
                    <SelectTrigger id="debt-currency" aria-label={text("العملة", "Currency")} >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="IQD">{text("دينار (IQD)", "Iraqi dinar (IQD)")}</SelectItem>
                      <SelectItem value="USD">{text("دولار (USD)", "US dollar (USD)")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label htmlFor="debt-total-amount" className="text-sm font-medium mb-1 block">{text("المبلغ الإجمالي *", "Total amount *")}</label>
                  <Input
                    id="debt-total-amount"
                    aria-label={text("المبلغ الإجمالي", "Total amount")}
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    autoComplete="off"
                    value={formData.totalAmount}
                    onChange={(e) => setFormData({ ...formData, totalAmount: e.target.value })}
                    placeholder="0"
                  />
                </div>
              </div>
              {editingDebt && (() => {
                const parsed = parseDebtAccountAmount(formData.totalAmount);
                const changed = parsed === null || parsed !== Number(editingDebt.totalAmount);
                return changed ? (
                  <div data-testid="debt-amount-correction">
                    <label htmlFor="debt-amount-reason" className="text-sm font-medium mb-1 block">{text("سبب تصحيح المبلغ *", "Reason for correcting the amount *")}</label>
                    <Input
                      id="debt-amount-reason"
                      aria-label={text("سبب تصحيح المبلغ", "Reason for correcting the amount")}
                      value={formData.amountReason}
                      maxLength={500}
                      onChange={(e) => setFormData({ ...formData, amountReason: e.target.value })}
                      placeholder={text("مثال: أُدخل المبلغ بالخطأ", "Example: the amount was entered by mistake")}
                    />
                  </div>
                ) : null;
              })()}
              {!editingDebt && (
                <p className="border border-[var(--counter-grid)] bg-[var(--counter-bar)] px-3 py-2 text-xs text-muted-foreground">
                  {text("تسجيل الدين لا يحرّك القاصة. المال يتحرك عند", "Registering debt does not move the cash register. Money moves upon")} {formData.direction === "payable" ? text("السداد (يخرج من القاصة)", "payment (cash leaves the register)") : text("التحصيل (يدخل إلى القاصة)", "collection (cash enters the register)")}.
                </p>
              )}
              {checkingAccount && <p role="status">{workspaceLocale === "ckb" ? "پشکنینی هەژمار…" : text("جارٍ التحقق من الحساب…", "Checking account…")}</p>}
              {lookupFailed && <div role="alert">{workspaceLocale === "ckb" ? "پشکنینی هەژمار سەرکەوتوو نەبوو." : text("تعذّر التحقق من الحساب.", "Could not verify this account.")}
                <Button type="button" variant="outline" onClick={() => void accountLookup.refetch()}>{workspaceLocale === "ckb" ? "دووبارە هەوڵبدەوە" : text("إعادة المحاولة", "Retry")}</Button>
              </div>}
              {profileAccounts.length > 1 && <p role="alert">{workspaceLocale === "ckb" ? "زیاتر لە هەژمارێک هەیە. پێش زیادکردن قەرزەکان بپشکنە." : text("يوجد أكثر من حساب لهذا الملف بنفس العملة. راجع سجل الديون قبل إضافة أي حركة.", "Multiple accounts match this profile and currency. Review the register before posting.")}</p>}
              {checkProfile && !checkingAccount && !lookupFailed && profileAccounts.length < 2 && <section className="border border-[var(--milon-line)] bg-[var(--milon-hover)] p-3" data-testid="debt-registration-outcome" role="status">
                <p className="font-semibold">{profileAccounts.length === 0 ? manualCopy("أول دين", "First debt", "یەکەم قەرز") : manualCopy("زيادة على الحساب", "Add to account", "زیادکردن بۆ هەژمار")}</p>
                <p><bdi dir="auto">{selectedProfile?.name}</bdi> · <bdi dir="ltr">{selectedProfile?.publicCode}</bdi> · {formData.currency}</p>
                <p>{manualCopy("الرصيد السابق:", "Previous balance:", "باڵانسی پێشوو:")} <bdi dir="ltr">{formatAmount(profileAccounts[0]?.remainingAmount ?? 0, formData.currency)}</bdi></p>
                {profileAccounts.length === 1 && <><p className="text-xs"><bdi dir="ltr">{profileAccounts[0].id}</bdi></p><p className="text-sm">{manualCopy("ستُضاف الزيادة إلى الحساب نفسه. تابع إلى نموذج الزيادة ثم أكد الحفظ؛ لا ينشأ حساب ثانٍ.", "The addition goes to the same account. Continue to the addition form and explicitly confirm saving; no second account is created.", "زیادەکە بۆ هەمان هەژمارە. بۆ فۆڕمی زیادکردن بەردەوام بە و پاشەکەوتکردن پشتڕاست بکەرەوە؛ هەژماری دووەم دروست ناکرێت.")}</p></>}
              </section>}
              {!editingDebt && !selectedProfile && !secondaryAccountMode && canReadDebts && matchingExistingAccounts.length > 0 && <section className="border border-[var(--milon-line)] bg-[var(--milon-hover)] p-3" data-testid="existing-debt-suggestions">
                <p className="text-sm font-semibold">{text("توجد حسابات مشابهة — هل تقصد إضافة الدين على حساب سابق؟", "Similar accounts found — did you mean to add to an existing account?")}</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{text("تأكد من الهاتف ومعرّف الحساب قبل الاختيار. الأسماء المتشابهة ليست دليلاً على أن الزبون نفسه، ولن يُدمج أي رصيد تلقائياً.", "Check the phone and account ID before selecting. Similar names do not identify the same customer; balances are never automatically merged.")}</p>
                <div className="mt-2 grid gap-2">{matchingExistingAccounts.slice(0, 5).map(account => <Button key={account.id} type="button" disabled={formPending} variant="outline" className="h-auto min-h-11 justify-start whitespace-normal text-start" onClick={() => continueAccountAddition(account)}><Plus className="h-4 w-4 shrink-0" /><span>{account.customerName} · {account.customerPhone || text("دون هاتف", "No phone")} · {formatAmount(account.remainingAmount, account.currency)}<span className="block text-xs text-muted-foreground"><bdi dir="ltr">{account.id}</bdi></span></span></Button>)}</div>
              </section>}
              {editingDebt && (
                <p className="border milon-v8-status--warning px-3 py-2 text-sm font-medium">
                  {text("يمكنك تصحيح المبلغ الإجمالي؛ يُسجَّل التصحيح كحركة في كشف الحساب دون حذف السجل السابق ولا يمس الدفعات. العملة ونوع الدين ثابتان، والديون المرتبطة بفاتورة أو صيانة أو شراء تُعدَّل من مصدرها.", "You can correct the total amount; the correction is logged as a statement movement without deleting history or touching payments. Currency and direction are fixed, and debts linked to an invoice, repair or purchase are edited at their source.")}
                </p>
              )}
              <div>
                <label htmlFor="debt-notes" className="text-sm font-medium mb-1 block">{text("ملاحظات", "Notes")}</label>
                <Input
                  id="debt-notes"
                    aria-label={text("ملاحظات", "Notes")}
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  placeholder={text("ملاحظات إضافية", "Additional notes")}
                />
              </div>
            </fieldset>
            {formError && <p id="debt-form-error" role="alert" className="milon-v8-state milon-v8-status--danger">{formError}</p>}
            {formPending && <p role="status" className="milon-v8-muted">{text("جارٍ حفظ السجل؛ انتظر النتيجة قبل إغلاق النافذة.", "Saving the account; wait for the result before closing.")}</p>}
            {createUncertain && !editingDebt && <Button type="button" variant="outline" onClick={verifyManualDebt}>{manualCopy("تحديث القراءة فقط للتحقق", "Refresh readings only to verify", "تەنها خوێندنەوەکان نوێ بکەرەوە بۆ پشکنین")}</Button>}
            <DialogFooter className="milon-v8-dialog-footer">
              <Button type="button" variant="outline" disabled={formPending} onClick={() => { if (!formLock.current || createUncertain) { cancelUnifiedCustomer(); setShowAddDialog(false); setEditingDebt(null); } }}>{text("إلغاء", "Cancel")}</Button>
              {!editingDebt && (secondaryAccountMode || profileAccounts.length === 1) ? <Button type="button" data-testid="debt-continue-addition" className="counter-action-primary min-h-12"
                disabled={formBlocked || unifiedCustomerLoading || workflowUnready || !canReadDebts || (secondaryAccountMode ? !secondaryAccount || !secondaryAccountValid : checkingAccount || lookupFailed)}
                onClick={() => { const account = secondaryAccountMode ? secondaryAccount : profileAccounts[0]; if (account) continueAccountAddition(account); }}>{manualCopy("متابعة إلى تأكيد الزيادة", "Continue to confirm addition", "بەردەوامبوون بۆ پشتڕاستکردنەوەی زیادە")}</Button> : <Button type="submit" disabled={registrationBlocked} className="counter-action-primary min-h-12">
                {formPending ? editingDebt ? text("جارٍ التحديث…", "Updating…") : text("جارٍ التسجيل…", "Registering…") : editingDebt ? text("تحديث", "Update") : formData.direction === "payable" ? text("تسجيل دين علينا", "Register debt owed by us") : text("تسجيل دين لنا", "Register debt owed to us")}
              </Button>}
            </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Record Payment Dialog */}
        <Dialog open={canEdit && showPaymentDialog} onOpenChange={(open) => { if (!open && !paymentPending && (!paymentLock.current || paymentUncertain)) setShowPaymentDialog(false); }}>
          <DialogContent className="pearl-08-dialog max-w-sm border-[var(--counter-line)] bg-[var(--counter-panel)] shadow-none" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle>{directionLabels[paymentDirection].paymentAction}</DialogTitle>
              <DialogDescription>{manualCopy("هذه الدفعة تخصّ الدين المحدد فقط. لا تُنشئ سنداً لنفس المبلغ.", "This payment is for the selected debt. Do not post a second voucher for it.", "ئەم پارەدانە تەنیا بۆ قەرزی دیاریکراوە. پسووڵەی دووەم بۆی دروست مەکە.")}</DialogDescription>
            </DialogHeader>
            <form noValidate onSubmit={(event) => { event.preventDefault(); handleRecordPayment(); }} aria-busy={paymentPending} aria-describedby={paymentError ? "debt-payment-error" : undefined}>
            <fieldset disabled={paymentBlocked} className="milon-v8-dialog-body min-w-0 space-y-4 py-4">
              {paymentDebt && (
                <div className={`border px-3 py-2 text-sm ${DIRECTION_STYLE[paymentDirection].badge}`} data-testid="debt-payment-context">
                  <div className="font-semibold"><bdi dir="auto" className="pearl-08-wrap">{paymentDebt.customerName}</bdi> · {directionLabels[paymentDirection].title}</div>
                  <div className="mt-1 text-xs">{manualCopy("معرّف الحساب:", "Account ID:", "ناسنامەی هەژمار:")} <bdi dir="ltr" className="break-all">{paymentDebt.id}</bdi> · {paymentDebt.currency}</div>
                  <div>
                    {paymentDirection === "payable" ? text("المتبقي علينا", "Remaining owed by us") : text("المتبقي لنا", "Remaining owed to us")}: <bdi dir="ltr">{formatAmount(paymentDebt.remainingAmount, paymentDebt.currency)}</bdi>
                  </div>
                  {paymentUncertain && <p className="mt-1 text-xs">{manualCopy("الرصيد أعلاه قبل الإرسال، وليس تأكيداً للرصيد الحالي.", "The balance above is from before submission, not confirmation of the current balance.", "باڵانسی سەرەوە پێش ناردنە، نەک پشتڕاستکردنەوەی باڵانسی ئێستا.")}</p>}
                  {!paymentBlocked && <div className="mt-1 text-xs" role="status" aria-live="polite" data-payment-effect="">
                    {paymentPreview && <div className="font-semibold">
                      {manualCopy("المتبقي المتوقع بعد السداد", "Expected remaining after payment", "ماوەی چاوەڕوانکراو دوای پارەدان")}: <bdi dir="ltr">{formatAmount(paymentPreview.after, paymentPreview.currency)}</bdi>
                    </div>}
                    {paymentData.paymentMethod === "cash" ? <div>
                      {paymentDirection === "payable"
                        ? manualCopy("صرف نقدي من القاصة", "Cash leaves the till", "نەقد لە قاسە دەردەچێت")
                        : manualCopy("قبض نقدي في القاصة", "Cash enters the till", "نەقد دەچێتە قاسە")}
                      {paymentPreview && <> · <bdi dir="ltr">{paymentPreview.cashChange > 0 ? "+" : "−"}{formatAmount(Math.abs(paymentPreview.cashChange), paymentPreview.currency)}</bdi></>}
                    </div> : manualCopy("تُسجّل الدفعة في اليومية فقط دون حركة نقدية في القاصة.", "Journal entry only; no cash moves in the till.", "تەنها لە ڕۆژنامە تۆمار دەکرێت؛ نەقدی قاسە ناگۆڕێت.")}
                    {paymentData.amount && !paymentPreview && <div>{manualCopy("تعذّرت المعاينة. تحقّق من المبلغ والرصيد.", "Preview unavailable. Check the amount and balance.", "پێشبینین بەردەست نییە. بڕ و باڵانس بپشکنە.")}</div>}
                  </div>}
                </div>
              )}
              <div>
                <label htmlFor="debt-payment-amount" className="text-sm font-medium mb-1 block">{text("المبلغ *", "Amount *")}</label>
                <Input
                  id="debt-payment-amount"
                    aria-label={text("المبلغ", "Amount")}
                  type="number"
                  value={paymentData.amount}
                  onChange={(e) => setPaymentData({ ...paymentData, amount: e.target.value })}
                  placeholder="0"
                />
              </div>
              <div>
                <label htmlFor="debt-payment-date" className="text-sm font-medium mb-1 block">{text("تاريخ الدفع", "Payment date")}</label>
                <Input
                  id="debt-payment-date"
                    aria-label={text("تاريخ الدفع", "Payment date")}
                  type="date"
                  value={paymentData.paymentDate}
                  onChange={(e) => setPaymentData({ ...paymentData, paymentDate: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="debt-payment-method" className="text-sm font-medium mb-1 block">{text("طريقة الدفع", "Payment method")}</label>
                <Select disabled={paymentPending} value={paymentData.paymentMethod} onValueChange={(v) => setPaymentData({ ...paymentData, paymentMethod: v })}>
                  <SelectTrigger id="debt-payment-method" aria-label={text("طريقة الدفع", "Payment method")} >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">{text("نقدي", "Cash")}</SelectItem>
                    <SelectItem value="transfer">{text("تحويل", "Transfer")}</SelectItem>
                    <SelectItem value="card">{text("بطاقة", "Card")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                {bankEnabled && <BankDocumentControl enabled disabled={paymentPending} currency={paymentDebt?.currency === "USD" ? "USD" : "IQD"} paymentMethod={paymentData.paymentMethod} value={paymentBank} onChange={setPaymentBank} required />}
                <label htmlFor="debt-payment-notes" className="text-sm font-medium mb-1 block">{text("ملاحظات", "Notes")}</label>
                <Input
                  id="debt-payment-notes"
                    aria-label={text("ملاحظات", "Notes")}
                  value={paymentData.notes}
                  onChange={(e) => setPaymentData({ ...paymentData, notes: e.target.value })}
                  placeholder={text("ملاحظات", "Notes")}
                />
              </div>
            </fieldset>
            {paymentError && <p id="debt-payment-error" role="alert" className="milon-v8-state milon-v8-status--danger">{paymentError}</p>}
            {paymentPending && <p role="status" className="milon-v8-muted">{text("جارٍ تسجيل الدفعة؛ انتظر النتيجة ولا ترسلها مرة ثانية.", "Recording payment; wait for the result and do not submit again.")}</p>}
            {paymentUncertain && <Button type="button" variant="outline" onClick={verifyManualDebt}>{manualCopy("تحديث القراءة فقط للتحقق", "Refresh readings only to verify", "تەنها خوێندنەوەکان نوێ بکەرەوە بۆ پشکنین")}</Button>}
            <DialogFooter className="milon-v8-dialog-footer">
              <Button type="button" variant="outline" disabled={paymentPending} onClick={() => { if (!paymentLock.current || paymentUncertain) setShowPaymentDialog(false); }}>{text("إلغاء", "Cancel")}</Button>
              <Button
                type="submit"
                disabled={paymentBlocked}
                className="counter-action-primary min-h-12"
              >
                {paymentPending ? paymentDirection === "payable" ? text("جارٍ السداد…", "Recording payment…") : text("جارٍ التحصيل…", "Recording collection…") : paymentDirection === "payable" ? text("تأكيد السداد", "Confirm payment") : text("تأكيد التحصيل", "Confirm collection")}
              </Button>
            </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {additionOpen && additionContext === identityContext && <DebtAccountAdditionDialog
          open={additionOpen}
          onOpenChange={setAdditionOpen}
          initialAccount={additionAccount}
          initialDirection={directionFilter === "payable" ? "payable" : "receivable"}
          initialMovement={additionDraft}
        />}
        {statement && (
          <FinancialStatementDialog
            key={statement.key}
            kind="debt"
            recordId={statement.id}
            open={statement.open}
            onOpenChange={open => { if (!open) closeStatement(statement.key); }}
            onAfterClose={() => finishStatementClose(statement.key)}
          />
        )}
      </div>
      {inspected && <DebtInspector row={inspected} rows={filteredDebts}
        opener={inspectOpener} actions={boardActions} today={agingToday} close={() => setInspectId(null)}
        busy={!!(statement || controlId || editingDebt || showAddDialog || additionOpen || profileDebt || showPaymentDialog)}
        switchTo={id => {
          const opener = Array.from(document.querySelectorAll<HTMLButtonElement>(".db-select")).find(el => el.dataset.accountId === id);
          if (opener) inspectOpener.current = opener;
          setInspectId(id);
        }} />}
      </CounterPage>
    </>
  );
}
