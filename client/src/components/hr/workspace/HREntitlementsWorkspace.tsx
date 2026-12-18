import { useDisplayCopy } from "@/lib/displayCopy";
import { useHRWorkspaceLeaveGuard } from "./useHRWorkspaceLeaveGuard";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Check,
  ChevronLeft,
  HandCoins,
  Loader2,
  Pencil,
  Plus,
  ReceiptText,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { businessDate } from "@shared/businessDate";
import { formatDate } from "@/lib/formatDate";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type EntitlementContext = "advances" | "rewards";
type AdvanceStatus = "all" | "pending" | "approved" | "deducted" | "rejected";
type RewardType = "all" | "reward" | "penalty";
type WorkspaceTask =
  "list" | "advance-detail" | "reward-detail" | "advance-form" | "reward-form";
type RecordLike = Record<string, unknown>;

type HREntitlementsWorkspaceProps = {
  /** One-time intent supplied by the legacy route resolver, not persistent navigation state. */
  initialTask?: string | null;
};

const advanceStatusClass: Record<Exclude<AdvanceStatus, "all">, string> = {
  pending:
    "border-[color:var(--pearl-hr-warning)]/40 bg-[color:var(--pearl-hr-warning)]/10 text-[var(--pearl-hr-warning)]",
  approved:
    "border-[color:var(--counter-success)]/40 bg-[color:var(--counter-success)]/10 text-[var(--counter-success)]",
  deducted:
    "border-[color:var(--counter-navy)]/30 bg-[var(--counter-selected)] text-[var(--counter-navy)]",
  rejected:
    "border-[color:var(--counter-danger)]/40 bg-[color:var(--counter-danger)]/10 text-[var(--counter-danger)]",
};

function taskFromInitial(
  initialTask?: string | null
): EntitlementContext | null {
  return initialTask === "advances" || initialTask === "rewards"
    ? initialTask
    : null;
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asNumber(value: unknown): number | null {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function formatAmount(value: unknown, currency: unknown = "IQD"): string {
  const amount = asNumber(value);
  if (amount === null) return "غير متاح";
  const formatted = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2,
  }).format(amount);
  return currency === "IQD"
    ? `${formatted} د.ع`
    : `${formatted} ${asText(currency) || ""}`.trim();
}

function employeeLabel(record: RecordLike, employees: RecordLike[]): string {
  const directName =
    asText(record.employeeName) || asText(record.employeeDisplayName);
  if (directName) return directName;
  const employeeId = asText(record.employeeId);
  const pickerName = employeeId
    ? employees.find(
        employee => employee.id === employeeId && asText(employee.name)
      )?.name
    : null;
  if (typeof pickerName === "string") return pickerName;
  return employeeId
    ? `معرّف الموظف: ${employeeId}`
    : "الموظف غير متاح في استجابة السجل";
}

function totalFor(
  items: RecordLike[],
  type: "reward" | "penalty"
): number | null {
  let total = 0;
  for (const item of items) {
    if (item.type !== type) continue;
    const amount = asNumber(item.amount);
    if (amount === null) return null;
    total += amount;
  }
  return total;
}

function PayrollReference({
  payrollId,
  included,
}: {
  payrollId?: unknown;
  included?: unknown;
}) {
  const uiCopy = useDisplayCopy();
  const reference = asText(payrollId);
  if (reference) {
    return (
      <p className="hr-entitlements-reference text-sm text-muted-foreground">{uiCopy("مرجع مسير الرواتب: ")}<span className="counter-num">{reference}</span>
      </p>
    );
  }
  if (included === true) {
    return (
      <p className="hr-entitlements-reference text-sm text-muted-foreground">{uiCopy("مرتبط بمسير الرواتب؛ مرجع المسير غير متاح في استجابة السجل.")}</p>
    );
  }
  return (
    <p className="hr-entitlements-reference text-sm text-muted-foreground">{uiCopy("غير مرتبط بمسير رواتب بعد.")}</p>
  );
}

function EmptyState({ context }: { context: EntitlementContext }) {
  const Icon = context === "advances" ? HandCoins : Award;
  const title =
    context === "advances"
      ? "لا توجد سلف مطابقة"
      : "لا توجد تعديلات راتب مطابقة";
  const description =
    context === "advances"
      ? "غيّر مرشح الحالة أو سجّل سلفة عند امتلاك صلاحية الإدارة."
      : "غيّر مرشح النوع أو أضف مكافأة أو جزاء عند امتلاك صلاحية الإدارة.";
  return (
    <section
      className="hr-entitlements-empty counter-panel px-4 py-14 text-center"
      aria-label={title}
    >
      <Icon
        className="mx-auto mb-3 h-11 w-11 text-[var(--counter-muted)]"
        aria-hidden="true"
      />
      <h2 className="text-lg font-extrabold text-foreground">{title}</h2>
      <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-muted-foreground">
        {description}
      </p>
    </section>
  );
}

function LoadingState({ title }: { title: string }) {
  return (
    <section
      className="hr-entitlements-loading counter-panel space-y-3 p-4"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="flex items-center gap-2 text-sm font-bold text-foreground">
        <Loader2
          className="h-5 w-5 animate-spin motion-reduce:animate-none text-[var(--counter-navy)]"
          aria-hidden="true"
        />
        {title}
      </div>
      {[0, 1, 2].map(item => (
        <div
          key={item}
          className="h-16 animate-pulse rounded-[8px] bg-[var(--counter-bar)]"
        />
      ))}
    </section>
  );
}

/**
 * A single task surface for advances and payroll adjustments. It intentionally has
 * no nested tab list: the record context is a labelled selector and details replace
 * the list in-place so financial work stays readable on small screens.
 */
export default function HREntitlementsWorkspace({
  initialTask = null,
}: HREntitlementsWorkspaceProps) {
  const uiCopy = useDisplayCopy();
  const advanceStatusLabels: Record<Exclude<AdvanceStatus, "all">, string> = {
    pending: uiCopy("معلقة"),
    approved: uiCopy("مقبولة"),
    deducted: uiCopy("تم الخصم"),
    rejected: uiCopy("مرفوضة"),
  };
  const {
    canView,
    canManage,
    isLoading: permissionsLoading,
  } = usePermissions();
  const initialIntent = taskFromInitial(initialTask);
  const appliedInitialIntent = useRef<string | null>(null);
  const canViewAdvances = canView("hrAdvances");
  const canViewRewards = canView("hrRewards");
  const canManageAdvances = canViewAdvances && canManage("hrAdvances");
  const canManageRewards = canViewRewards && canManage("hrRewards");
  const availableContexts = useMemo<EntitlementContext[]>(
    () => [
      ...(canViewAdvances ? ["advances" as const] : []),
      ...(canViewRewards ? ["rewards" as const] : []),
    ],
    [canViewAdvances, canViewRewards]
  );

  const [context, setContext] = useState<EntitlementContext>(
    () => initialIntent || (canViewAdvances ? "advances" : "rewards")
  );
  const [task, setTask] = useState<WorkspaceTask>("list");
  const [advanceStatus, setAdvanceStatus] = useState<AdvanceStatus>("all");
  const [rewardType, setRewardType] = useState<RewardType>("all");
  const [selectedAdvance, setSelectedAdvance] = useState<RecordLike | null>(
    null
  );
  const [selectedReward, setSelectedReward] = useState<RecordLike | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RecordLike | null>(null);
  const [advanceForm, setAdvanceForm] = useState({
    employeeId: "",
    amount: "",
    currency: "IQD" as "IQD" | "USD",
    requestDate: businessDate(),
    reason: "",
    numberOfInstallments: "1",
  });
  const [rewardForm, setRewardForm] = useState({
    employeeId: "",
    type: "reward" as "reward" | "penalty",
    amount: "",
    reason: "",
    date: businessDate(),
  });

  const formBaseline = useRef<string | null>(null);

  // Alias intent is strict but transient: after it opens the contextual list once,
  // the operator may change context without a permanent nested navigation state.
  useEffect(() => {
    if (!initialIntent) {
      appliedInitialIntent.current = null;
      return;
    }
    if (appliedInitialIntent.current === initialIntent) return;
    const allowed =
      initialIntent === "advances" ? canViewAdvances : canViewRewards;
    if (!allowed) return;
    setContext(initialIntent);
    setTask("list");
    setSelectedAdvance(null);
    setSelectedReward(null);
    appliedInitialIntent.current = initialIntent;
  }, [initialIntent, canViewAdvances, canViewRewards]);

  useEffect(() => {
    if (initialIntent) return;
    if (!availableContexts.includes(context) && availableContexts[0]) {
      setContext(availableContexts[0]);
      setTask("list");
      setSelectedAdvance(null);
      setSelectedReward(null);
    }
  }, [initialIntent, availableContexts, context]);

  const advanceInput = useMemo(
    () => ({ status: advanceStatus }),
    [advanceStatus]
  );
  const rewardInput = useMemo(() => ({ type: rewardType }), [rewardType]);
  const loadAdvances = context === "advances" && canViewAdvances;
  const loadRewards = context === "rewards" && canViewRewards;
  const advancesQuery = trpc.hr.advances.list.useQuery(advanceInput, {
    enabled: loadAdvances,
  });
  const rewardsQuery = trpc.hr.rewardsPenalties.list.useQuery(rewardInput, {
    enabled: loadRewards,
  });
  const needsEmployeePicker =
    (task === "advance-form" && canManageAdvances) ||
    (task === "reward-form" && canManageRewards && !selectedReward);
  const employeesQuery = trpc.hr.employees.list.useQuery(
    { status: "active" },
    { enabled: needsEmployeePicker && canView("hrEmployees") }
  );
  const installmentInput = useMemo(
    () => ({ advanceId: asText(selectedAdvance?.id) || "" }),
    [selectedAdvance]
  );
  const installmentsQuery = trpc.hr.installments.listByAdvance.useQuery(
    installmentInput,
    {
      enabled:
        task === "advance-detail" &&
        Boolean(selectedAdvance) &&
        canViewAdvances,
    }
  );

  const utils = trpc.useUtils();
  const createAdvance = trpc.hr.advances.create.useMutation({
    onSuccess: () => {
      void utils.hr.advances.invalidate();
      setTask("list");
      toast.success(uiCopy("تم تسجيل السلفة"));
    },
    onError: error => toast.error(error.message),
  });
  const approveAdvance = trpc.hr.advances.approve.useMutation({
    onSuccess: () => {
      void utils.hr.advances.invalidate();
      toast.success(uiCopy("تم قبول السلفة"));
    },
    onError: error => toast.error(error.message),
  });
  const rejectAdvance = trpc.hr.advances.reject.useMutation({
    onSuccess: () => {
      void utils.hr.advances.invalidate();
      toast.success(uiCopy("تم رفض السلفة"));
    },
    onError: error => toast.error(error.message),
  });
  const payInstallment = trpc.hr.installments.markPaid.useMutation({
    onSuccess: () => {
      void utils.hr.advances.invalidate();
      void utils.hr.installments.invalidate();
      toast.success(uiCopy("تم تسجيل السداد خارج الراتب"));
    },
    onError: error => toast.error(error.message),
  });
  const createReward = trpc.hr.rewardsPenalties.create.useMutation({
    onSuccess: () => {
      void utils.hr.rewardsPenalties.list.invalidate();
      setTask("list");
      setSelectedReward(null);
      toast.success(uiCopy("تمت الإضافة بنجاح"));
    },
    onError: error => toast.error(error.message),
  });
  const updateReward = trpc.hr.rewardsPenalties.update.useMutation({
    onSuccess: () => {
      void utils.hr.rewardsPenalties.list.invalidate();
      setTask("list");
      setSelectedReward(null);
      toast.success(uiCopy("تم التحديث بنجاح"));
    },
    onError: error => toast.error(error.message),
  });
  const deleteReward = trpc.hr.rewardsPenalties.delete.useMutation({
    onSuccess: () => {
      void utils.hr.rewardsPenalties.list.invalidate();
      setDeleteTarget(null);
      setSelectedReward(null);
      setTask("list");
      toast.success(uiCopy("تم الحذف"));
    },
    onError: error => toast.error(error.message),
  });

  const employees = (employeesQuery.data || []) as RecordLike[];
  const advances = (advancesQuery.data || []) as RecordLike[];
  const rewards = (rewardsQuery.data || []) as RecordLike[];
  const currentAllowed =
    context === "advances" ? canViewAdvances : canViewRewards;
  const monthlyInstallment = (() => {
    const amount = asNumber(advanceForm.amount);
    const installments = asNumber(advanceForm.numberOfInstallments);
    return amount !== null && installments !== null && installments > 0
      ? Math.ceil(amount / installments)
      : null;
  })();

  const formDirty = (task === "advance-form" || task === "reward-form") && formBaseline.current !== null && JSON.stringify(task === "advance-form" ? advanceForm : rewardForm) !== formBaseline.current;
  const formPending = createAdvance.isPending || createReward.isPending || updateReward.isPending;
  useHRWorkspaceLeaveGuard(formDirty, "توجد تعديلات استحقاق غير محفوظة. هل تريد تجاهلها والمغادرة؟", formPending);
  const permitFormExit = () => !formPending && (!formDirty || window.confirm(uiCopy("توجد تعديلات استحقاق غير محفوظة. هل تريد تجاهلها؟")));

  const closeTask = () => {
    if (!permitFormExit()) return;
    setTask("list");
    setSelectedAdvance(null);
    setSelectedReward(null);
  };
  const changeContext = (next: EntitlementContext) => {
    if (!permitFormExit()) return;
    setContext(next);
    setTask("list");
    setSelectedAdvance(null);
    setSelectedReward(null);
    setDeleteTarget(null);
  };
  const openAdvanceForm = () => {
    if (!permitFormExit()) return;
    if (!canView("hrEmployees")) { toast.error(uiCopy("يلزم عرض الموظفين لاختيار موظف لسلفة جديدة")); return; }
    const next = {
      employeeId: "",
      amount: "",
      currency: "IQD" as const,
      requestDate: businessDate(),
      reason: "",
      numberOfInstallments: "1",
    };
    formBaseline.current = JSON.stringify(next);
    setAdvanceForm(next);
    setSelectedAdvance(null);
    setTask("advance-form");
  };
  const openRewardForm = (record?: RecordLike) => {
    if (!permitFormExit()) return;
    if (!record && !canView("hrEmployees")) { toast.error(uiCopy("يلزم عرض الموظفين لاختيار موظف لمكافأة أو جزاء جديد")); return; }
    setSelectedReward(record || null);
    const next = {
      employeeId: asText(record?.employeeId) || "",
      type: record?.type === "penalty" ? "penalty" as const : "reward" as const,
      amount: asNumber(record?.amount)?.toString() || "",
      reason: asText(record?.reason) || "",
      date: asText(record?.date) || businessDate(),
    };
    formBaseline.current = JSON.stringify(next);
    setRewardForm(next);
    setTask("reward-form");
  };
  const submitAdvance = () => {
    const amount = asNumber(advanceForm.amount);
    const numberOfInstallments = asNumber(advanceForm.numberOfInstallments);
    if (
      !advanceForm.employeeId ||
      amount === null ||
      amount <= 0 ||
      numberOfInstallments === null ||
      numberOfInstallments < 1
    ) {
      toast.error(uiCopy("يرجى ملء جميع الحقول المطلوبة بقيم صحيحة"));
      return;
    }
    createAdvance.mutate({
      employeeId: advanceForm.employeeId,
      amount,
      currency: advanceForm.currency,
      requestDate: advanceForm.requestDate,
      reason: advanceForm.reason.trim() || undefined,
      numberOfInstallments,
    });
  };
  const submitReward = () => {
    const amount = asNumber(rewardForm.amount);
    if (!selectedReward && !rewardForm.employeeId) {
      toast.error(uiCopy("يرجى اختيار الموظف"));
      return;
    }
    if (amount === null || amount <= 0) {
      toast.error(uiCopy("يرجى إدخال مبلغ صحيح"));
      return;
    }
    if (selectedReward) {
      const id = asText(selectedReward.id);
      if (!id) {
        toast.error(uiCopy("معرّف السجل غير متاح"));
        return;
      }
      updateReward.mutate({
        id,
        type: rewardForm.type,
        amount,
        reason: rewardForm.reason,
        date: rewardForm.date,
      });
      return;
    }
    createReward.mutate({
      employeeId: rewardForm.employeeId,
      type: rewardForm.type,
      amount,
      reason: rewardForm.reason,
      date: rewardForm.date,
    });
  };

  if (permissionsLoading) {
    return <LoadingState title={uiCopy("جارٍ التحقق من صلاحية الاستحقاقات")} />;
  }
  const hasDeniedInitialIntent =
    initialIntent !== null &&
    appliedInitialIntent.current !== initialIntent &&
    (initialIntent === "advances" ? !canViewAdvances : !canViewRewards);
  if (hasDeniedInitialIntent && !currentAllowed) {
    const deniedTitle =
      initialIntent === "advances"
        ? "سجل السلف غير متاح لهذا الحساب"
        : "سجل المكافآت والجزاءات غير متاح لهذا الحساب";
    return (
      <OperationalQueryState
        kind="error"
        title={deniedTitle}
        description={uiCopy("لم تُعرض سجلات نوع آخر كبديل أوسع للصلاحية المطلوبة.")}
      />
    );
  }
  if (!canViewAdvances && !canViewRewards) {
    return (
      <OperationalQueryState
        kind="error"
        title={uiCopy("لا توجد سجلات استحقاقات مصرح بها لهذا الحساب")}
        description={uiCopy("تحتاج إلى صلاحية عرض السلف أو عرض المكافآت والجزاءات.")}
      />
    );
  }

  const isAdvanceContext = context === "advances";
  const isList = task === "list";
  const activeManager = isAdvanceContext ? canManageAdvances : canManageRewards;
  const activeActionLabel = isAdvanceContext
    ? "تسجيل سلفة"
    : "إضافة مكافأة أو جزاء";
  const activeAction = isAdvanceContext
    ? openAdvanceForm
    : () => openRewardForm();

  if (task === "advance-detail" && selectedAdvance) {
    const status = asText(selectedAdvance.status) as Exclude<
      AdvanceStatus,
      "all"
    > | null;
    const installments = (installmentsQuery.data || []) as RecordLike[];
    return (
      <section
        className="hr-entitlements-task space-y-4"
        aria-label={uiCopy("تفاصيل السلفة")}
      >
        <div className="counter-toolbar justify-between">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-foreground">{uiCopy("تفاصيل السلفة")}</p>
            <p className="mt-1 text-sm text-muted-foreground">{uiCopy("مبلغها وسدادها ومرجع خصم الراتب دون إنشاء خصم جديد.")}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="counter-action-secondary min-h-11"
            onClick={closeTask}
          >
            <ArrowRight className="h-4 w-4" aria-hidden="true" />{uiCopy("إغلاق التفاصيل")}</Button>
        </div>
        <article className="hr-entitlements-advance-detail counter-panel overflow-hidden">
          <div className="grid gap-px bg-[var(--counter-grid)] sm:grid-cols-2 lg:grid-cols-4">
            <div className="bg-[var(--counter-panel)] p-4">
              <p className="text-xs text-muted-foreground">{uiCopy("الموظف")}</p>
              <p className="mt-1 text-sm font-bold text-foreground">
                {employeeLabel(selectedAdvance, employees)}
              </p>
            </div>
            <div className="bg-[var(--counter-panel)] p-4">
              <p className="text-xs text-muted-foreground">{uiCopy("المبلغ")}</p>
              <p className="counter-num mt-1 text-base font-extrabold text-foreground">
                {formatAmount(selectedAdvance.amount, selectedAdvance.currency)}
              </p>
            </div>
            <div className="bg-[var(--counter-panel)] p-4">
              <p className="text-xs text-muted-foreground">{uiCopy("المسدد")}</p>
              <p className="counter-num mt-1 text-base font-extrabold text-foreground">
                {formatAmount(
                  selectedAdvance.totalPaid,
                  selectedAdvance.currency
                )}
              </p>
            </div>
            <div className="bg-[var(--counter-panel)] p-4">
              <p className="text-xs text-muted-foreground">{uiCopy("المتبقي")}</p>
              <p className="counter-num mt-1 text-base font-extrabold text-foreground">
                {formatAmount(
                  selectedAdvance.remainingAmount,
                  selectedAdvance.currency
                )}
              </p>
            </div>
          </div>
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {status && advanceStatusLabels[status] && (
                  <span
                    className={`counter-status border ${advanceStatusClass[status]}`}
                  >
                    {advanceStatusLabels[status]}
                  </span>
                )}
                <span className="counter-status border border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--counter-text)]">
                  {asNumber(selectedAdvance.numberOfInstallments) || uiCopy("غير متاح")}{" "}{uiCopy("أقساط")}</span>
              </div>
              <p className="text-sm text-muted-foreground">{uiCopy("تاريخ الطلب:")}{" "}
                <span className="counter-num">
                  {formatDate(selectedAdvance.requestDate)}
                </span>
              </p>
            </div>
            {asText(selectedAdvance.reason) && (
              <p className="text-sm leading-6 text-muted-foreground">{uiCopy("السبب: ")}{asText(selectedAdvance.reason)}
              </p>
            )}
            <PayrollReference
              payrollId={selectedAdvance.deductedFromPayrollId}
            />
            {canManageAdvances && status === "pending" && (
              <div className="flex flex-wrap gap-2 border-t border-[var(--counter-grid)] pt-4">
                <Button
                  type="button"
                  className="counter-action-primary min-h-11"
                  disabled={approveAdvance.isPending || rejectAdvance.isPending}
                  onClick={() => {
                    const id = asText(selectedAdvance.id);
                    if (id) approveAdvance.mutate({ id });
                  }}
                >
                  <Check className="h-4 w-4" aria-hidden="true" />{uiCopy("قبول السلفة")}</Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 border-[var(--counter-danger)] text-[var(--counter-danger)] hover:bg-[color:var(--counter-danger)]/10"
                  disabled={approveAdvance.isPending || rejectAdvance.isPending}
                  onClick={() => {
                    const id = asText(selectedAdvance.id);
                    if (id) rejectAdvance.mutate({ id });
                  }}
                >
                  <X className="h-4 w-4" aria-hidden="true" />{uiCopy("رفض السلفة")}</Button>
              </div>
            )}
          </div>
        </article>
        <section
          className="hr-entitlements-installments counter-panel"
          aria-label={uiCopy("أقساط السلفة")}
        >
          <div className="counter-panel-heading">
            <div>
              <h2>{uiCopy("الأقساط")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{uiCopy("تُحمّل عند فتح هذه السلفة فقط. الخصم عبر المسير يبقى مرتبطًا بمرجع المسير مرة واحدة.")}</p>
            </div>
          </div>
          <div className="counter-panel-body">
            {installmentsQuery.isLoading ? (
              <LoadingState title={uiCopy("جارٍ تحميل أقساط السلفة")} />
            ) : installmentsQuery.isError ? (
              <OperationalQueryState
                kind="error"
                compact
                title={uiCopy("تعذر تحميل أقساط السلفة")}
                description={uiCopy("لم تُعرض أقساط بديلة أو قيمة متبقية محسوبة محليًا.")}
                onRetry={() => {
                  void installmentsQuery.refetch();
                }}
              />
            ) : installments.length === 0 ? (
              <p className="py-5 text-center text-sm text-muted-foreground">{uiCopy("لا توجد أقساط مسجلة لهذه السلفة.")}</p>
            ) : (
              <div className="space-y-2">
                {installments.map((installment, index) => {
                  const payrollId = asText(installment.payrollId);
                  const isPaid = installment.isPaid === true;
                  const installmentId = asText(installment.id);
                  return (
                    <article
                      key={installmentId || index}
                      className="hr-entitlements-installment grid gap-3 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 sm:grid-cols-[1fr_auto] sm:items-center"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-extrabold text-foreground">{uiCopy("قسط")}{" "}
                            {asNumber(installment.installmentNumber) ||
                              index + 1}
                          </p>
                          <span className="counter-num text-sm font-bold text-foreground">
                            {formatAmount(
                              installment.amount,
                              selectedAdvance.currency
                            )}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{uiCopy("الاستحقاق:")}{" "}
                          <span className="counter-num">
                            {formatDate(installment.dueDate)}
                          </span>
                        </p>
                        {payrollId ? (
                          <p className="mt-1 text-xs text-muted-foreground">{uiCopy("خُصم آليًا في مسير:")}{" "}
                            <span className="counter-num">{payrollId}</span>
                          </p>
                        ) : isPaid ? (
                          <p className="mt-1 text-xs text-muted-foreground">{uiCopy("مسدد خارج الراتب")}{asText(installment.paidDate)
                              ? uiCopy` بتاريخ ${formatDate(installment.paidDate)}`
                              : ""}
                            .
                          </p>
                        ) : (
                          <p className="mt-1 text-xs text-muted-foreground">{uiCopy("غير مسدد ولم يُربط بمسير رواتب.")}</p>
                        )}
                      </div>
                      {isPaid ? (
                        <span className="counter-status border border-[color:var(--counter-success)]/40 bg-[color:var(--counter-success)]/10 text-[var(--counter-success)]">{uiCopy("مسدد")}</span>
                      ) : canManageAdvances ? (
                        <Button
                          type="button"
                          variant="outline"
                          className="counter-action-secondary min-h-11"
                          disabled={payInstallment.isPending || !installmentId}
                          onClick={() =>
                            installmentId &&
                            payInstallment.mutate({ installmentId })
                          }
                        >
                          <ReceiptText className="h-4 w-4" aria-hidden="true" />{uiCopy("سداد يدوي خارج الراتب")}</Button>
                      ) : (
                        <span className="counter-status border border-[var(--counter-line)] bg-[var(--counter-panel)] text-[var(--counter-muted)]">{uiCopy("غير مسدد")}</span>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </section>
    );
  }

  if (task === "reward-detail" && selectedReward) {
    const recordType = selectedReward.type === "penalty" ? "penalty" : "reward";
    return (
      <section
        className="hr-entitlements-task space-y-4"
        aria-label={uiCopy("تفاصيل تعديل الراتب")}
      >
        <div className="counter-toolbar justify-between">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-foreground">{uiCopy("تفاصيل تعديل الراتب")}</p>
            <p className="mt-1 text-sm text-muted-foreground">{uiCopy("راجع ارتباط المسير قبل التعديل أو الحذف؛ سياسة الخادم تبقى كما هي.")}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="counter-action-secondary min-h-11"
            onClick={closeTask}
          >
            <ArrowRight className="h-4 w-4" aria-hidden="true" />{uiCopy("إغلاق التفاصيل")}</Button>
        </div>
        <article className="hr-entitlements-reward-detail counter-panel">
          <div className="grid gap-px bg-[var(--counter-grid)] sm:grid-cols-2 lg:grid-cols-4">
            <div className="bg-[var(--counter-panel)] p-4">
              <p className="text-xs text-muted-foreground">{uiCopy("الموظف")}</p>
              <p className="mt-1 text-sm font-bold text-foreground">
                {employeeLabel(selectedReward, employees)}
              </p>
            </div>
            <div className="bg-[var(--counter-panel)] p-4">
              <p className="text-xs text-muted-foreground">{uiCopy("النوع")}</p>
              <p className="mt-1 text-sm font-extrabold text-foreground">
                {recordType === "reward" ? uiCopy("مكافأة") : uiCopy("جزاء")}
              </p>
            </div>
            <div className="bg-[var(--counter-panel)] p-4">
              <p className="text-xs text-muted-foreground">{uiCopy("المبلغ (IQD)")}</p>
              <p
                className={`counter-num mt-1 text-base font-extrabold ${recordType === "reward" ? "text-[var(--counter-success)]" : "text-[var(--counter-danger)]"}`}
              >
                {recordType === "reward" ? "+" : "−"}
                {formatAmount(selectedReward.amount, "IQD")}
              </p>
            </div>
            <div className="bg-[var(--counter-panel)] p-4">
              <p className="text-xs text-muted-foreground">{uiCopy("التاريخ")}</p>
              <p className="counter-num mt-1 text-sm font-bold text-foreground">
                {formatDate(selectedReward.date)}
              </p>
            </div>
          </div>
          <div className="space-y-3 p-4">
            <p className="text-sm leading-6 text-muted-foreground">{uiCopy("السبب:")}{" "}
              {asText(selectedReward.reason) ||
                uiCopy("لم يُسجّل سبب في استجابة السجل.")}
            </p>
            <p className="text-sm text-muted-foreground">{uiCopy("المنفذ:")}{" "}
              {asText(selectedReward.performedBy) ||
                uiCopy("غير متاح في استجابة السجل.")}
            </p>
            <PayrollReference
              payrollId={selectedReward.payrollId}
              included={selectedReward.includedInPayroll}
            />
            {canManageRewards && (
              <div className="flex flex-wrap gap-2 border-t border-[var(--counter-grid)] pt-4">
                <Button
                  type="button"
                  className="counter-action-primary min-h-11"
                  onClick={() => openRewardForm(selectedReward)}
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" />{uiCopy("تعديل السجل")}</Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 border-[var(--counter-danger)] text-[var(--counter-danger)] hover:bg-[color:var(--counter-danger)]/10"
                  onClick={() => setDeleteTarget(selectedReward)}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />{uiCopy("حذف السجل")}</Button>
              </div>
            )}
          </div>
        </article>
        <AlertDialog
          open={Boolean(deleteTarget)}
          onOpenChange={open => {
            if (!open && !deleteReward.isPending) setDeleteTarget(null);
          }}
        >
          <AlertDialogContent className="pearl-hr-dialog">
            <AlertDialogHeader>
              <AlertDialogTitle>{uiCopy("حذف سجل المكافأة أو الجزاء؟")}</AlertDialogTitle>
              <AlertDialogDescription>{uiCopy("سيُرسل طلب الحذف إلى السياسة الخادمية القائمة. لا يغيّر هذا التأكيد قواعد السجل المرتبط بمسير الرواتب أو عكسه.")}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel
                className="counter-action-secondary min-h-11"
                disabled={deleteReward.isPending}
              >{uiCopy("إلغاء")}</AlertDialogCancel>
              <AlertDialogAction
                className="min-h-11 bg-[var(--counter-danger)] text-white hover:bg-[var(--counter-danger)]/90"
                disabled={deleteReward.isPending}
                onClick={event => {
                  event.preventDefault();
                  const id = asText(deleteTarget?.id);
                  if (id) deleteReward.mutate({ id });
                }}
              >
                {deleteReward.isPending ? uiCopy("جارٍ الحذف...") : uiCopy("حذف السجل")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
    );
  }

  if (task === "advance-form" || task === "reward-form") {
    const isAdvanceForm = task === "advance-form";
    const pickerBusy = employeesQuery.isLoading;
    const pickerUnavailable = employeesQuery.isError;
    const submitting = isAdvanceForm
      ? createAdvance.isPending
      : createReward.isPending || updateReward.isPending;
    return (
      <section
        className="hr-entitlements-task space-y-4"
        aria-label={
          isAdvanceForm
            ? uiCopy("تسجيل سلفة")
            : selectedReward
              ? uiCopy("تعديل تعديل راتب")
              : uiCopy("إضافة تعديل راتب")
        }
      >
        <div className="counter-toolbar justify-between">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-foreground">
              {isAdvanceForm
                ? uiCopy("تسجيل سلفة")
                : selectedReward
                  ? uiCopy("تعديل مكافأة أو جزاء")
                  : uiCopy("إضافة مكافأة أو جزاء")}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{uiCopy("يُحمّل اختيار الموظف لهذه مهمة الإدارة فقط.")}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="counter-action-secondary min-h-11"
            disabled={submitting}
            onClick={closeTask}
          >{uiCopy("إلغاء")}</Button>
        </div>
        <form
          className="hr-entitlements-form counter-panel"
          onSubmit={event => {
            event.preventDefault();
            isAdvanceForm ? submitAdvance() : submitReward();
          }}
        >
          <div className="counter-panel-body grid gap-4 md:grid-cols-2">
            {pickerBusy ? (
              <div className="md:col-span-2">
                <LoadingState title={uiCopy("جارٍ تحميل قائمة الموظفين")} />
              </div>
            ) : pickerUnavailable ? (
              <div className="md:col-span-2">
                <OperationalQueryState
                  kind="error"
                  compact
                  title={uiCopy("تعذر تحميل قائمة الموظفين")}
                  description={uiCopy("لا يمكن إنشاء سجل جديد من دون اختيار الموظف المصرح به.")}
                  onRetry={() => {
                    void employeesQuery.refetch();
                  }}
                />
              </div>
            ) : (
              <div className="md:col-span-2">
                <Label htmlFor="hr-entitlements-employee">{uiCopy("الموظف *")}</Label>
                {selectedReward ? (
                  <p
                    id="hr-entitlements-employee"
                    className="mt-2 rounded-[8px] border border-[var(--counter-line)] bg-[var(--counter-bar)] px-3 py-3 text-sm font-bold text-foreground"
                  >
                    {employeeLabel(selectedReward, employees)}
                  </p>
                ) : (
                  <select
                    id="hr-entitlements-employee"
                    value={
                      isAdvanceForm
                        ? advanceForm.employeeId
                        : rewardForm.employeeId
                    }
                    onChange={event =>
                      isAdvanceForm
                        ? setAdvanceForm(current => ({
                            ...current,
                            employeeId: event.target.value,
                          }))
                        : setRewardForm(current => ({
                            ...current,
                            employeeId: event.target.value,
                          }))
                    }
                    className="mt-1 min-h-11 w-full rounded-[8px] border border-[var(--counter-line)] bg-[var(--counter-panel)] px-3 text-base text-foreground"
                    required
                  >
                    <option value="">{uiCopy("اختر الموظف")}</option>
                    {employees.map(employee => (
                      <option
                        key={asText(employee.id) || employeeLabel(employee, [])}
                        value={asText(employee.id) || ""}
                      >
                        {asText(employee.name) ||
                          asText(employee.id) ||
                          uiCopy("موظف غير متاح")}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
            {isAdvanceForm ? (
              <>
                <div>
                  <Label htmlFor="hr-entitlements-advance-amount">{uiCopy("المبلغ *")}</Label>
                  <Input
                    id="hr-entitlements-advance-amount"
                    type="number"
                    min="1"
                    value={advanceForm.amount}
                    onChange={event =>
                      setAdvanceForm(current => ({
                        ...current,
                        amount: event.target.value,
                      }))
                    }
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="hr-entitlements-advance-currency">{uiCopy("العملة")}</Label>
                  <select
                    id="hr-entitlements-advance-currency"
                    value={advanceForm.currency}
                    onChange={event =>
                      setAdvanceForm(current => ({
                        ...current,
                        currency: event.target.value as "IQD" | "USD",
                      }))
                    }
                    className="mt-1 min-h-11 w-full rounded-[8px] border border-[var(--counter-line)] bg-[var(--counter-panel)] px-3 text-base text-foreground"
                  >
                    <option value="IQD">{uiCopy("دينار عراقي (IQD)")}</option>
                    <option value="USD">{uiCopy("دولار أمريكي (USD)")}</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="hr-entitlements-installments">{uiCopy("عدد الأقساط")}</Label>
                  <Input
                    id="hr-entitlements-installments"
                    type="number"
                    min="1"
                    max="24"
                    value={advanceForm.numberOfInstallments}
                    onChange={event =>
                      setAdvanceForm(current => ({
                        ...current,
                        numberOfInstallments: event.target.value,
                      }))
                    }
                    required
                  />
                </div>
                <div>
                  <Label>{uiCopy("القسط الشهري التقريبي")}</Label>
                  <p className="counter-num mt-1 min-h-11 rounded-[8px] border border-[var(--counter-line)] bg-[var(--counter-bar)] px-3 py-2 text-base font-bold text-foreground">
                    {monthlyInstallment === null
                      ? uiCopy("غير متاح")
                      : formatAmount(monthlyInstallment, advanceForm.currency)}
                  </p>
                </div>
                <div>
                  <Label htmlFor="hr-entitlements-request-date">{uiCopy("تاريخ الطلب")}</Label>
                  <Input
                    id="hr-entitlements-request-date"
                    type="date"
                    value={advanceForm.requestDate}
                    onChange={event =>
                      setAdvanceForm(current => ({
                        ...current,
                        requestDate: event.target.value,
                      }))
                    }
                    required
                  />
                </div>
                <div className="md:col-span-2">
                  <Label htmlFor="hr-entitlements-advance-reason">{uiCopy("السبب")}</Label>
                  <Textarea
                    id="hr-entitlements-advance-reason"
                    value={advanceForm.reason}
                    onChange={event =>
                      setAdvanceForm(current => ({
                        ...current,
                        reason: event.target.value,
                      }))
                    }
                    rows={3}
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <Label htmlFor="hr-entitlements-reward-type">{uiCopy("النوع")}</Label>
                  <select
                    id="hr-entitlements-reward-type"
                    value={rewardForm.type}
                    onChange={event =>
                      setRewardForm(current => ({
                        ...current,
                        type: event.target.value as "reward" | "penalty",
                      }))
                    }
                    className="mt-1 min-h-11 w-full rounded-[8px] border border-[var(--counter-line)] bg-[var(--counter-panel)] px-3 text-base text-foreground"
                  >
                    <option value="reward">{uiCopy("مكافأة")}</option>
                    <option value="penalty">{uiCopy("جزاء")}</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="hr-entitlements-reward-amount">{uiCopy("المبلغ (IQD) *")}</Label>
                  <Input
                    id="hr-entitlements-reward-amount"
                    type="number"
                    min="1"
                    value={rewardForm.amount}
                    onChange={event =>
                      setRewardForm(current => ({
                        ...current,
                        amount: event.target.value,
                      }))
                    }
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="hr-entitlements-reward-date">{uiCopy("التاريخ")}</Label>
                  <Input
                    id="hr-entitlements-reward-date"
                    type="date"
                    value={rewardForm.date}
                    onChange={event =>
                      setRewardForm(current => ({
                        ...current,
                        date: event.target.value,
                      }))
                    }
                    required
                  />
                </div>
                <div className="md:col-span-2">
                  <Label htmlFor="hr-entitlements-reward-reason">{uiCopy("السبب")}</Label>
                  <Textarea
                    id="hr-entitlements-reward-reason"
                    value={rewardForm.reason}
                    onChange={event =>
                      setRewardForm(current => ({
                        ...current,
                        reason: event.target.value,
                      }))
                    }
                    rows={3}
                  />
                </div>
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-2 border-t border-[var(--counter-grid)] p-4">
            <Button
              type="submit"
              className="counter-action-primary min-h-11"
              disabled={submitting || pickerBusy || pickerUnavailable}
            >
              {submitting
                ? uiCopy("جارٍ الحفظ...")
                : isAdvanceForm
                  ? uiCopy("تسجيل السلفة")
                  : selectedReward
                    ? uiCopy("حفظ التعديل")
                    : uiCopy("إضافة السجل")}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="counter-action-secondary min-h-11"
              disabled={submitting}
              onClick={closeTask}
            >{uiCopy("إلغاء")}</Button>
          </div>
        </form>
      </section>
    );
  }

  const query = isAdvanceContext ? advancesQuery : rewardsQuery;
  const records = isAdvanceContext ? advances : rewards;
  const retryTitle = isAdvanceContext
    ? "تعذر تحميل سجل السلف"
    : "تعذر تحميل سجل المكافآت والجزاءات";
  const loadingTitle = isAdvanceContext
    ? "جارٍ تحميل سجل السلف"
    : "جارٍ تحميل سجل المكافآت والجزاءات";
  const rewardsTotal = totalFor(rewards, "reward");
  const penaltiesTotal = totalFor(rewards, "penalty");

  return (
    <section
      className="hr-entitlements-workspace space-y-4"
      aria-label={uiCopy("مساحة الاستحقاقات")}
    >
      <div className="counter-toolbar justify-between">
        <div className="flex min-w-0 flex-1 flex-wrap items-end gap-3">
          {availableContexts.length > 1 && (
            <label
              className="flex min-w-[190px] flex-col gap-1 text-sm font-bold text-foreground"
              htmlFor="hr-entitlements-context"
            >{uiCopy("السجل المعروض")}<select
                id="hr-entitlements-context"
                value={context}
                onChange={event =>
                  changeContext(event.target.value as EntitlementContext)
                }
                className="min-h-11 rounded-[8px] border border-[var(--counter-line)] bg-[var(--counter-panel)] px-3 text-base font-normal text-foreground"
              >
                {canViewAdvances && (
                  <option value="advances">{uiCopy("السلف والأقساط")}</option>
                )}
                {canViewRewards && (
                  <option value="rewards">{uiCopy("المكافآت والجزاءات")}</option>
                )}
              </select>
            </label>
          )}
          {isAdvanceContext ? (
            <label
              className="flex min-w-[190px] flex-col gap-1 text-sm font-bold text-foreground"
              htmlFor="hr-entitlements-advance-status"
            >{uiCopy("حالة السلفة")}<select
                id="hr-entitlements-advance-status"
                value={advanceStatus}
                onChange={event => {
                  setAdvanceStatus(event.target.value as AdvanceStatus);
                  closeTask();
                }}
                className="min-h-11 rounded-[8px] border border-[var(--counter-line)] bg-[var(--counter-panel)] px-3 text-base font-normal text-foreground"
              >
                <option value="all">{uiCopy("كل الحالات")}</option>
                <option value="pending">{uiCopy("معلقة")}</option>
                <option value="approved">{uiCopy("مقبولة")}</option>
                <option value="deducted">{uiCopy("تم الخصم")}</option>
                <option value="rejected">{uiCopy("مرفوضة")}</option>
              </select>
            </label>
          ) : (
            <label
              className="flex min-w-[190px] flex-col gap-1 text-sm font-bold text-foreground"
              htmlFor="hr-entitlements-reward-filter"
            >{uiCopy("نوع التعديل")}<select
                id="hr-entitlements-reward-filter"
                value={rewardType}
                onChange={event => {
                  setRewardType(event.target.value as RewardType);
                  closeTask();
                }}
                className="min-h-11 rounded-[8px] border border-[var(--counter-line)] bg-[var(--counter-panel)] px-3 text-base font-normal text-foreground"
              >
                <option value="all">{uiCopy("كل الأنواع")}</option>
                <option value="reward">{uiCopy("مكافآت")}</option>
                <option value="penalty">{uiCopy("جزاءات")}</option>
              </select>
            </label>
          )}
        </div>
        {activeManager && (
          <Button
            type="button"
            className="counter-action-primary min-h-11"
            onClick={activeAction}
            aria-describedby={!canView("hrEmployees") ? "hr-entitlements-picker-grant" : undefined}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {activeActionLabel}
          </Button>
        )}
      </div>

      {activeManager && !canView("hrEmployees") && <p id="hr-entitlements-picker-grant" role="status" className="text-sm text-muted-foreground">{uiCopy("يلزم عرض الموظفين لاختيار موظف لسجل جديد. تبقى تفاصيل السجلات وأفعالها المصرح بها متاحة.")}</p>}

      {!isAdvanceContext && !query.isLoading && !query.isError && (
        <section
          className="hr-entitlements-totals grid gap-3 sm:grid-cols-2"
          aria-label={uiCopy("مجوعات السجلات المعروضة بالدينار العراقي")}
        >
          <div className="counter-panel p-4">
            <p className="text-sm text-muted-foreground">{uiCopy("إجمالي المكافآت المعروضة (IQD)")}</p>
            <p className="counter-num mt-1 text-xl font-extrabold text-[var(--counter-success)]">
              {rewardsTotal === null
                ? uiCopy("غير متاح")
                : formatAmount(rewardsTotal, "IQD")}
            </p>
          </div>
          <div className="counter-panel p-4">
            <p className="text-sm text-muted-foreground">{uiCopy("إجمالي الجزاءات المعروضة (IQD)")}</p>
            <p className="counter-num mt-1 text-xl font-extrabold text-[var(--counter-danger)]">
              {penaltiesTotal === null
                ? uiCopy("غير متاح")
                : formatAmount(penaltiesTotal, "IQD")}
            </p>
          </div>
        </section>
      )}

      {query.isLoading ? (
        <LoadingState title={loadingTitle} />
      ) : query.isError ? (
        <OperationalQueryState
          kind="error"
          title={retryTitle}
          description={uiCopy("لم تتحول البيانات غير المتاحة إلى سجل فارغ أو مجاميع صفرية.")}
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : records.length === 0 ? (
        <EmptyState context={context} />
      ) : (
        <div className="hr-entitlements-record-list counter-panel divide-y divide-[var(--counter-grid)]">
          {records.map((record, index) => {
            const id = asText(record.id) || `${context}-${index}`;
            const isReward = record.type === "reward";
            const recordStatus = asText(record.status) as Exclude<
              AdvanceStatus,
              "all"
            > | null;
            return (
              <article
                key={id}
                className="hr-entitlements-record grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`flex h-10 w-10 items-center justify-center rounded-[8px] ${isAdvanceContext ? "bg-[var(--counter-selected)] text-[var(--counter-navy)]" : isReward ? "bg-[color:var(--counter-success)]/10 text-[var(--counter-success)]" : "bg-[color:var(--counter-danger)]/10 text-[var(--counter-danger)]"}`}
                    >
                      {isAdvanceContext ? (
                        <HandCoins className="h-5 w-5" aria-hidden="true" />
                      ) : isReward ? (
                        <Award className="h-5 w-5" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-foreground">
                        {employeeLabel(record, employees)}
                      </p>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {isAdvanceContext
                          ? asText(record.reason) || uiCopy("سلفة موظف")
                          : asText(record.reason) ||
                            (isReward ? uiCopy("مكافأة") : uiCopy("جزاء"))}
                      </p>
                    </div>
                    {isAdvanceContext &&
                      recordStatus &&
                      advanceStatusLabels[recordStatus] && (
                        <span
                          className={`counter-status border ${advanceStatusClass[recordStatus]}`}
                        >
                          {advanceStatusLabels[recordStatus]}
                        </span>
                      )}
                    {!isAdvanceContext && (
                      <span
                        className={`counter-status border ${isReward ? "border-[color:var(--counter-success)]/40 bg-[color:var(--counter-success)]/10 text-[var(--counter-success)]" : "border-[color:var(--counter-danger)]/40 bg-[color:var(--counter-danger)]/10 text-[var(--counter-danger)]"}`}
                      >
                        {isReward ? uiCopy("مكافأة") : uiCopy("جزاء")}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 ps-[52px] text-xs text-muted-foreground">
                    <span>{uiCopy("التاريخ:")}{" "}
                      <span className="counter-num">
                        {formatDate(
                          isAdvanceContext ? record.requestDate : record.date
                        )}
                      </span>
                    </span>
                    {isAdvanceContext && (
                      <span>{uiCopy("المتبقي:")}{" "}
                        <span className="counter-num">
                          {formatAmount(
                            record.remainingAmount,
                            record.currency
                          )}
                        </span>
                      </span>
                    )}
                    {!isAdvanceContext && (
                      <PayrollReference
                        payrollId={record.payrollId}
                        included={record.includedInPayroll}
                      />
                    )}
                    {!isAdvanceContext && asText(record.performedBy) && (
                      <span>{uiCopy("المنفذ: ")}{asText(record.performedBy)}</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <p
                    className={`counter-num text-lg font-extrabold ${!isAdvanceContext && !isReward ? "text-[var(--counter-danger)]" : "text-foreground"}`}
                  >
                    {!isAdvanceContext && (isReward ? "+" : "−")}
                    {formatAmount(
                      record.amount,
                      isAdvanceContext ? record.currency : "IQD"
                    )}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    className="counter-action-secondary min-h-11"
                    onClick={() => {
                      if (isAdvanceContext) {
                        setSelectedAdvance(record);
                        setTask("advance-detail");
                      } else {
                        setSelectedReward(record);
                        setTask("reward-detail");
                      }
                    }}
                  >{uiCopy("عرض التفاصيل")}<ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={open => {
          if (!open && !deleteReward.isPending) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent className="pearl-hr-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{uiCopy("حذف سجل المكافأة أو الجزاء؟")}</AlertDialogTitle>
            <AlertDialogDescription>{uiCopy("سيُرسل طلب الحذف إلى السياسة الخادمية القائمة. لا يغيّر هذا التأكيد قواعد السجل المرتبط بمسير الرواتب أو عكسه.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="counter-action-secondary min-h-11"
              disabled={deleteReward.isPending}
            >{uiCopy("إلغاء")}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11 bg-[var(--counter-danger)] text-white hover:bg-[var(--counter-danger)]/90"
              disabled={deleteReward.isPending}
              onClick={event => {
                event.preventDefault();
                const id = asText(deleteTarget?.id);
                if (id) deleteReward.mutate({ id });
              }}
            >
              {deleteReward.isPending ? uiCopy("جارٍ الحذف...") : uiCopy("حذف السجل")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
