import { useDisplayLocale } from "@/lib/displayCopy";
import { useId, type ReactNode } from "react";
import { AlertCircle, Banknote, CalendarDays, Gift, RefreshCw, ShieldAlert, UserRound } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { usePermissions } from "@/hooks/usePermissions";
import { trpc } from "@/lib/trpc";

/** Minimal HR notification shape needed to open its detail dialog. */
export interface HRNotificationRef {
  id: string;
  type: string;
  title: string;
  message: string | null;
  relatedEntityId: string | null;
  createdAt: string | Date;
}

type DetailKind = "advance" | "leave" | "rewardPenalty" | "message";
type StatusTone = "neutral" | "positive" | "warning" | "danger";
type StatusCopy = { arabic: string; english: string; tone: StatusTone };

/** Which record a notification type points to. Unknown types fall back to the message only. */
export function hrNotificationDetailKind(type: string): DetailKind {
  if (type === "advance_approved" || type === "advance_rejected") return "advance";
  if (type === "leave_approved" || type === "leave_rejected") return "leave";
  if (type === "reward_recorded" || type === "penalty_recorded") return "rewardPenalty";
  return "message";
}

const PERMISSION_FOR_KIND: Record<Exclude<DetailKind, "message">, string> = {
  advance: "hrAdvances",
  leave: "hrLeaves",
  rewardPenalty: "hrRewards",
};

const ADVANCE_STATUS: Record<string, StatusCopy> = {
  pending: { arabic: "قيد المراجعة", english: "Pending review", tone: "warning" },
  approved: { arabic: "مقبولة", english: "Approved", tone: "positive" },
  rejected: { arabic: "مرفوضة", english: "Rejected", tone: "danger" },
  deducted: { arabic: "تم الخصم", english: "Deducted", tone: "neutral" },
};
const LEAVE_STATUS: Record<string, StatusCopy> = {
  pending: { arabic: "قيد المراجعة", english: "Pending review", tone: "warning" },
  approved: { arabic: "مقبولة", english: "Approved", tone: "positive" },
  rejected: { arabic: "مرفوضة", english: "Rejected", tone: "danger" },
  cancelled: { arabic: "ملغاة", english: "Cancelled", tone: "neutral" },
};

const formatAmount = (amount: number, currency = "IQD") =>
  currency === "USD"
    ? `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `${amount.toLocaleString("en-US")} IQD`;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="xm-notice-field flex items-start justify-between gap-4 py-2.5 text-start">
      <dt className="xm-notice-field-label text-start">{label}</dt>
      <dd className="xm-notice-field-value min-w-0 break-words text-start">{children}</dd>
    </div>
  );
}

function Money({ amount, currency }: { amount: number; currency?: string }) {
  return (
    <bdi dir="ltr" className="tabular-nums">
      {formatAmount(amount, currency)}
    </bdi>
  );
}

function Status({ children, tone = "neutral" }: { children: ReactNode; tone?: StatusTone }) {
  return <span className="xm-notice-detail-status" data-tone={tone}>{children}</span>;
}

function RecordStatus({ value, statuses }: { value: string; statuses: Record<string, StatusCopy> }) {
  const { text } = useWorkspaceLanguage();
  const copy = statuses[value];
  return <Status tone={copy?.tone}>{copy ? text(copy.arabic, copy.english) : value}</Status>;
}

/** Local query chrome stays palette-free so the notification theme owns every state. */
function DetailQueryState({
  kind,
  title,
  description,
  onRetry,
}: {
  kind: "loading" | "error";
  title: string;
  description?: string;
  onRetry?: () => void;
}) {
  const { text } = useWorkspaceLanguage();
  const isError = kind === "error";
  const Icon = isError ? AlertCircle : RefreshCw;
  return (
    <div
      className="xm-notice-detail-note space-y-2 text-start"
      data-tone={isError ? "danger" : "neutral"}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-busy={!isError}
      data-operational-query-state={kind}
    >
      <div className="flex items-start gap-2">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${isError ? "" : "animate-spin motion-reduce:animate-none"}`} aria-hidden="true" />
        <span className="xm-notice-detail-status" data-tone={isError ? "danger" : "neutral"}>{title}</span>
      </div>
      {description && <p>{description}</p>}
      {isError && onRetry && (
        <button type="button" className="xm-notice-detail-retry inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2" onClick={onRetry}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          {text("إعادة المحاولة", "Retry")}
        </button>
      )}
    </div>
  );
}

function AdvanceDetail({ id }: { id: string }) {
  const { text } = useWorkspaceLanguage();
  const query = trpc.hr.advances.get.useQuery({ id }, { retry: false });
  if (query.isLoading) return <DetailQueryState kind="loading" title={text("جارٍ تحميل تفاصيل السلفة", "Loading advance details")} />;
  if (query.isError || !query.data) {
    return (
      <DetailQueryState
        kind="error"
        title={text("تعذر تحميل تفاصيل السلفة", "Unable to load advance details")}
        description={text("قد تكون السلفة حُذفت أو لا تملك صلاحية عرضها.", "The advance may have been deleted, or you may not have permission to view it.")}
        onRetry={() => query.refetch()}
      />
    );
  }
  const advance = query.data;
  return (
    <dl aria-label={text("تفاصيل السلفة", "Advance details")}>
      <Field label={text("الموظف", "Employee")}>{advance.employeeName ?? "—"}</Field>
      <Field label={text("المبلغ", "Amount")}><Money amount={advance.amount} currency={advance.currency} /></Field>
      <Field label={text("الحالة", "Status")}><RecordStatus value={advance.status} statuses={ADVANCE_STATUS} /></Field>
      <Field label={text("تاريخ الطلب", "Request date")}><bdi dir="ltr">{advance.requestDate}</bdi></Field>
      <Field label={text("عدد الأقساط", "Number of installments")}><bdi dir="ltr">{advance.numberOfInstallments}</bdi></Field>
      {advance.numberOfInstallments > 1 && (
        <Field label={text("القسط الشهري", "Monthly installment")}><Money amount={advance.monthlyInstallment} currency={advance.currency} /></Field>
      )}
      <Field label={text("المسدد", "Paid")}><Money amount={advance.totalPaid} currency={advance.currency} /></Field>
      {advance.reason && <Field label={text("السبب", "Reason")}>{advance.reason}</Field>}
    </dl>
  );
}

function LeaveDetail({ id }: { id: string }) {
  const { text } = useWorkspaceLanguage();
  const query = trpc.hr.leaves.get.useQuery({ id }, { retry: false });
  if (query.isLoading) return <DetailQueryState kind="loading" title={text("جارٍ تحميل تفاصيل الإجازة", "Loading leave details")} />;
  if (query.isError || !query.data) {
    return (
      <DetailQueryState
        kind="error"
        title={text("تعذر تحميل تفاصيل الإجازة", "Unable to load leave details")}
        description={text("قد يكون الطلب حُذف أو لا تملك صلاحية عرضه.", "The request may have been deleted, or you may not have permission to view it.")}
        onRetry={() => query.refetch()}
      />
    );
  }
  const leave = query.data;
  return (
    <dl aria-label={text("تفاصيل الإجازة", "Leave details")}>
      <Field label={text("الموظف", "Employee")}>{leave.employeeName ?? "—"}</Field>
      <Field label={text("نوع الإجازة", "Leave type")}>{leave.leaveTypeName ?? "—"}</Field>
      <Field label={text("الفترة", "Period")}>
        <bdi dir="ltr">{leave.startDate} → {leave.endDate}</bdi>
      </Field>
      <Field label={text("عدد الأيام", "Number of days")}><bdi dir="ltr">{leave.totalDays}</bdi></Field>
      <Field label={text("الحالة", "Status")}><RecordStatus value={leave.status} statuses={LEAVE_STATUS} /></Field>
      {leave.approverComment && <Field label={text("ملاحظة المعتمد", "Approver's note")}>{leave.approverComment}</Field>}
      {leave.reason && <Field label={text("السبب", "Reason")}>{leave.reason}</Field>}
    </dl>
  );
}

function RewardPenaltyDetail({ id }: { id: string }) {
  const { text } = useWorkspaceLanguage();
  const query = trpc.hr.rewardsPenalties.get.useQuery({ id }, { retry: false });
  if (query.isLoading) return <DetailQueryState kind="loading" title={text("جارٍ تحميل التفاصيل", "Loading details")} />;
  if (query.isError || !query.data) {
    return (
      <DetailQueryState
        kind="error"
        title={text("تعذر تحميل تفاصيل السجل", "Unable to load record details")}
        description={text("قد يكون السجل حُذف أو لا تملك صلاحية عرضه.", "The record may have been deleted, or you may not have permission to view it.")}
        onRetry={() => query.refetch()}
      />
    );
  }
  const record = query.data;
  const isReward = record.type === "reward";
  return (
    <dl aria-label={isReward ? text("تفاصيل المكافأة", "Reward details") : text("تفاصيل العقوبة", "Penalty details")}>
      <Field label={text("الموظف", "Employee")}>{record.employeeName ?? "—"}</Field>
      <Field label={text("النوع", "Type")}><Status tone={isReward ? "positive" : "danger"}>{isReward ? text("مكافأة", "Reward") : text("عقوبة", "Penalty")}</Status></Field>
      <Field label={text("المبلغ", "Amount")}>
        <span className={isReward ? "xm-notice-detail-positive" : "xm-notice-detail-negative"}>
          <Money amount={record.amount} />
        </span>
      </Field>
      <Field label={text("التاريخ", "Date")}><bdi dir="ltr">{record.date}</bdi></Field>
      <Field label={text("الرواتب", "Payroll")}><Status tone={record.includedInPayroll ? "positive" : "neutral"}>{record.includedInPayroll ? text("أُدرج في كشف الرواتب", "Included in payroll") : text("لم يُدرج بعد", "Not included yet")}</Status></Field>
      {record.reason && <Field label={text("السبب", "Reason")}>{record.reason}</Field>}
    </dl>
  );
}

const KIND_ICON: Record<DetailKind, typeof Banknote> = {
  advance: Banknote,
  leave: CalendarDays,
  rewardPenalty: Gift,
  message: UserRound,
};

/**
 * Opens an HR notification in place (no navigation). Detail records are only
 * requested when the user holds the matching view permission; the server
 * re-checks permission and store ownership for every request.
 */
export function HRNotificationDetailDialog({
  notification,
  onOpenChange,
  onReturnFocus,
}: {
  notification: HRNotificationRef | null;
  onOpenChange: (open: boolean) => void;
  onReturnFocus?: () => void;
}) {
  const displayLocale = useDisplayLocale();
  const { text, language, isRtl } = useWorkspaceLanguage();
  const { canView } = usePermissions();
  const descriptionId = useId();
  const kind = notification ? hrNotificationDetailKind(notification.type) : "message";
  const Icon = KIND_ICON[kind];
  const entityId = notification?.relatedEntityId ?? null;
  const allowed = kind === "message" ? true : canView(PERMISSION_FOR_KIND[kind]);

  let body: ReactNode = null;
  if (notification && kind !== "message") {
    if (!entityId) {
      body = <p className="xm-notice-detail-note text-start">{text("لا يرتبط هذا الإشعار بسجل محدد.", "This notification is not linked to a specific record.")}</p>;
    } else if (!allowed) {
      body = (
        <div className="xm-notice-detail-note flex items-start gap-2 text-start" role="note" data-tone="warning">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {text("لا تملك صلاحية عرض تفاصيل هذا السجل. اطلب الصلاحية من مالك المتجر.", "You do not have permission to view this record's details. Ask the store owner for permission.")}
        </div>
      );
    } else if (kind === "advance") {
      body = <AdvanceDetail id={entityId} />;
    } else if (kind === "leave") {
      body = <LeaveDetail id={entityId} />;
    } else {
      body = <RewardPenaltyDetail id={entityId} />;
    }
  }

  return (
    <Dialog open={notification !== null} onOpenChange={onOpenChange}>
      <DialogContent
        dir={isRtl ? "rtl" : "ltr"}
        lang={displayLocale ?? language}
        className="xm-notice-detail max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden text-start"
        aria-describedby={notification?.message ? descriptionId : undefined}
        onCloseAutoFocus={(event) => {
          if (onReturnFocus) {
            event.preventDefault();
            onReturnFocus();
          }
        }}
      >
        <DialogHeader className="xm-notice-detail-head min-h-0 min-w-0 overflow-y-auto pe-10 text-start">
          <div className="flex items-center gap-3">
            <span className="xm-notice-detail-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
              <Icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <DialogTitle className="xm-notice-detail-title min-w-0 break-words text-start">{notification?.title || text("تفاصيل الإشعار", "Notification details")}</DialogTitle>
          </div>
          {notification?.message && (
            <DialogDescription id={descriptionId} className="xm-notice-detail-desc break-words pt-1 text-start">
              {notification.message}
            </DialogDescription>
          )}
        </DialogHeader>
        {body && <div className="xm-notice-detail-body min-h-0 overflow-y-auto overscroll-contain pt-1 text-start">{body}</div>}
      </DialogContent>
    </Dialog>
  );
}
