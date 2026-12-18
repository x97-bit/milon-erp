import { useDisplayCopy } from "@/lib/displayCopy";
import { useHRWorkspaceLeaveGuard } from "./useHRWorkspaceLeaveGuard";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CalendarDays,
  Check,
  ClipboardList,
  Edit3,
  Plus,
  RefreshCw,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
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
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { formatDate } from "@/lib/formatDate";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { businessDate } from "@shared/businessDate";
import { toast } from "sonner";

type TimeOffTask = "leaves" | "holidays";
type LeaveDecision = "approve" | "reject";

type LeaveRow = {
  id: string;
  employeeId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  status: string;
  reason?: string | null;
};

type HolidayRow = {
  id: string;
  name: string;
  date: string;
  isRecurring: boolean;
  notes?: string | null;
};

type LeaveTypeRow = {
  id: string;
  name: string;
};

type EmployeeRow = {
  id: string;
  name: string;
};

type LeaveForm = {
  employeeId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
};

type HolidayForm = {
  name: string;
  date: string;
  isRecurring: boolean;
  notes: string;
};

const emptyLeaveForm = (): LeaveForm => ({
  employeeId: "",
  leaveTypeId: "",
  startDate: "",
  endDate: "",
  totalDays: 1,
  reason: "",
});

const emptyHolidayForm = (): HolidayForm => ({
  name: "",
  date: businessDate(),
  isRecurring: false,
  notes: "",
});

/**
 * Surface for the approved `time-off` HR destination. The parent resolver owns
 * the destination/header; this component owns only the single active work task.
 */
export default function HRTimeOffWorkspace({
  initialTask,
}: {
  initialTask?: string | null;
}) {
  const uiCopy = useDisplayCopy();
  const { canView, canManage } = usePermissions();
  const canLeavesView = canView("hrLeaves");
  const canLeavesManage = canLeavesView && canManage("hrLeaves");
  const canHolidaysView = canView("hrHolidays");
  const canHolidaysManage = canHolidaysView && canManage("hrHolidays");
  const canViewEmployees = canView("hrEmployees");

  const requestedTask: TimeOffTask =
    initialTask === "holidays" ? "holidays" : "leaves";
  const [selectedTask, setSelectedTask] = useState<TimeOffTask>(requestedTask);
  const activeTask: TimeOffTask =
    selectedTask === "leaves" && !canLeavesView && canHolidaysView
      ? "holidays"
      : selectedTask === "holidays" && !canHolidaysView && canLeavesView
        ? "leaves"
        : selectedTask;

  const [statusFilter, setStatusFilter] = useState<
    "all" | "pending" | "approved" | "rejected" | "cancelled"
  >("all");
  const [leaveFormOpen, setLeaveFormOpen] = useState(false);
  const [holidayFormOpen, setHolidayFormOpen] = useState(false);
  const [holidayEditingId, setHolidayEditingId] = useState<string | null>(null);
  const [holidayPendingDeletion, setHolidayPendingDeletion] =
    useState<HolidayRow | null>(null);
  const [leaveReview, setLeaveReview] = useState<{
    leave: LeaveRow;
    decision: LeaveDecision;
  } | null>(null);
  const [reviewComment, setReviewComment] = useState("");
  const [leaveForm, setLeaveForm] = useState<LeaveForm>(emptyLeaveForm);
  const [holidayForm, setHolidayForm] = useState<HolidayForm>(emptyHolidayForm);
  const leaveBaseline = useRef(JSON.stringify(leaveForm));
  const holidayBaseline = useRef(JSON.stringify(holidayForm));

  useEffect(() => {
    setSelectedTask(requestedTask);
  }, [requestedTask]);

  const leaveQueryEnabled = activeTask === "leaves" && canLeavesView;
  const holidayQueryEnabled = activeTask === "holidays" && canHolidaysView;
  const employeePickerEnabled =
    leaveFormOpen && canLeavesManage && canViewEmployees;
  const leaveTypePickerEnabled = leaveFormOpen && canLeavesManage;

  const leavesQuery = trpc.hr.leaves.list.useQuery(
    { status: statusFilter },
    { enabled: leaveQueryEnabled }
  );
  const holidaysQuery = trpc.hr.holidays.list.useQuery(undefined, {
    enabled: holidayQueryEnabled,
  });
  // The employee list remains a privileged picker: it is never fetched to
  // decorate queue rows, and is not requested for viewers or before the form.
  const employeesQuery = trpc.hr.employees.list.useQuery(
    { status: "active" },
    { enabled: employeePickerEnabled }
  );
  const leaveTypesQuery = trpc.hr.leaveTypes.list.useQuery(undefined, {
    enabled: leaveTypePickerEnabled,
  });
  const utils = trpc.useUtils();

  const createLeaveMutation = trpc.hr.leaves.create.useMutation({
    onSuccess: () => {
      void utils.hr.leaves.invalidate();
      setLeaveFormOpen(false);
      toast.success(uiCopy("تم تقديم طلب الإجازة"));
    },
    onError: error => toast.error(error.message),
  });
  const approveLeaveMutation = trpc.hr.leaves.approve.useMutation({
    onSuccess: () => {
      void utils.hr.leaves.invalidate();
      setLeaveReview(null);
      setReviewComment("");
      toast.success(uiCopy("تم قبول الطلب"));
    },
    onError: error => toast.error(error.message),
  });
  const rejectLeaveMutation = trpc.hr.leaves.reject.useMutation({
    onSuccess: () => {
      void utils.hr.leaves.invalidate();
      setLeaveReview(null);
      setReviewComment("");
      toast.success(uiCopy("تم رفض الطلب"));
    },
    onError: error => toast.error(error.message),
  });
  const createHolidayMutation = trpc.hr.holidays.create.useMutation({
    onSuccess: () => {
      void utils.hr.holidays.list.invalidate();
      setHolidayFormOpen(false);
      setHolidayForm(emptyHolidayForm());
      toast.success(uiCopy("تمت إضافة العطلة"));
    },
    onError: error => toast.error(error.message),
  });
  const updateHolidayMutation = trpc.hr.holidays.update.useMutation({
    onSuccess: () => {
      void utils.hr.holidays.list.invalidate();
      setHolidayFormOpen(false);
      setHolidayEditingId(null);
      setHolidayForm(emptyHolidayForm());
      toast.success(uiCopy("تم تحديث العطلة"));
    },
    onError: error => toast.error(error.message),
  });
  const deleteHolidayMutation = trpc.hr.holidays.delete.useMutation({
    onSuccess: () => {
      void utils.hr.holidays.list.invalidate();
      setHolidayPendingDeletion(null);
      toast.success(uiCopy("تم حذف العطلة"));
    },
    onError: error => toast.error(error.message),
  });

  const leaves = (leavesQuery.data ?? []) as LeaveRow[];
  const holidays = (holidaysQuery.data ?? []) as HolidayRow[];
  const employees = (employeesQuery.data ?? []) as EmployeeRow[];
  const leaveTypes = (leaveTypesQuery.data ?? []) as LeaveTypeRow[];
  const employeeSelectionReady =
    employeePickerEnabled &&
    !employeesQuery.isLoading &&
    !employeesQuery.isError;
  const leaveTypeSelectionReady =
    leaveTypePickerEnabled &&
    !leaveTypesQuery.isLoading &&
    !leaveTypesQuery.isError;
  const reviewSaving =
    approveLeaveMutation.isPending || rejectLeaveMutation.isPending;
  const holidaySaving =
    createHolidayMutation.isPending || updateHolidayMutation.isPending;

  const selectedLeaveTypeName = useMemo(
    () => leaveTypes.find(type => type.id === leaveForm.leaveTypeId)?.name,
    [leaveForm.leaveTypeId, leaveTypes]
  );

  const leaveDirty = leaveFormOpen && JSON.stringify(leaveForm) !== leaveBaseline.current;
  const holidayDirty = holidayFormOpen && JSON.stringify(holidayForm) !== holidayBaseline.current;
  useHRWorkspaceLeaveGuard(leaveDirty || holidayDirty, "توجد تعديلات إجازة أو عطلة غير محفوظة. هل تريد تجاهلها والمغادرة؟", createLeaveMutation.isPending || holidaySaving);
  const permitDiscard = (dirty: boolean, pending: boolean) => !pending && (!dirty || window.confirm(uiCopy("توجد تعديلات غير محفوظة. هل تريد تجاهلها؟")));

  function openLeaveForm() {
    const next = emptyLeaveForm();
    leaveBaseline.current = JSON.stringify(next);
    setLeaveForm(next);
    setLeaveFormOpen(true);
  }

  function openHolidayForm(holiday?: HolidayRow) {
    setHolidayEditingId(holiday?.id ?? null);
    const next = holiday
        ? {
            name: holiday.name,
            date: holiday.date,
            isRecurring: holiday.isRecurring,
            notes: holiday.notes ?? "",
          }
        : emptyHolidayForm();
    holidayBaseline.current = JSON.stringify(next);
    setHolidayForm(next);
    setHolidayFormOpen(true);
  }

  function setLeaveDates(startDate: string, endDate: string) {
    // `totalDays` remains in the existing create contract. This is only the
    // legacy inclusive calendar suggestion; no new leave-balance rule is made
    // client-side and the server stays authoritative for approval/balance work.
    const totalDays = calculateInclusiveCalendarDays(startDate, endDate);
    setLeaveForm(form => ({ ...form, startDate, endDate, totalDays }));
  }

  function submitLeave() {
    if (!employeeSelectionReady) {
      toast.error(
        uiCopy("قائمة الموظفين غير متاحة لهذا الحساب؛ لا يمكن اختيار موظف من النموذج.")
      );
      return;
    }
    if (!leaveTypeSelectionReady) {
      toast.error(uiCopy("أنواع الإجازات غير متاحة حالياً."));
      return;
    }
    if (
      !leaveForm.employeeId ||
      !leaveForm.leaveTypeId ||
      !leaveForm.startDate ||
      !leaveForm.endDate
    ) {
      toast.error(uiCopy("يرجى ملء جميع الحقول المطلوبة"));
      return;
    }
    createLeaveMutation.mutate({
      employeeId: leaveForm.employeeId,
      leaveTypeId: leaveForm.leaveTypeId,
      startDate: leaveForm.startDate,
      endDate: leaveForm.endDate,
      totalDays: leaveForm.totalDays,
      reason: leaveForm.reason.trim() || undefined,
    });
  }

  function submitLeaveReview() {
    if (!leaveReview) return;
    const input = {
      id: leaveReview.leave.id,
      comment: reviewComment.trim() || undefined,
    };
    if (leaveReview.decision === "approve") {
      approveLeaveMutation.mutate(input);
    } else {
      rejectLeaveMutation.mutate(input);
    }
  }

  function submitHoliday() {
    if (!holidayForm.name.trim()) {
      toast.error(uiCopy("يرجى إدخال اسم العطلة"));
      return;
    }
    const input = {
      name: holidayForm.name.trim(),
      date: holidayForm.date,
      isRecurring: holidayForm.isRecurring,
      notes: holidayForm.notes.trim() || undefined,
    };
    if (holidayEditingId) {
      updateHolidayMutation.mutate({ id: holidayEditingId, ...input });
    } else {
      createHolidayMutation.mutate(input);
    }
  }

  function switchTask(task: TimeOffTask) {
    if (!permitDiscard(leaveDirty || holidayDirty, createLeaveMutation.isPending || holidaySaving)) return;
    setLeaveFormOpen(false);
    setHolidayFormOpen(false);
    if (task === "leaves" && canLeavesView) setSelectedTask("leaves");
    if (task === "holidays" && canHolidaysView) setSelectedTask("holidays");
  }

  if (!canLeavesView && !canHolidaysView) {
    return (
      <section
        className="hr-time-off-workspace counter-panel p-4"
        aria-label={uiCopy("الإجازات والعطلات")}
      >
        <p className="text-sm leading-6 text-[var(--counter-muted)]">{uiCopy("لا توجد سجلات إجازات أو عطلات مصرح بها لهذا الحساب.")}</p>
      </section>
    );
  }

  return (
    <section
      className="hr-time-off-workspace space-y-4"
      aria-label={uiCopy("الإجازات والعطلات")}
    >
      {activeTask === "leaves" ? (
        <LeavesTask
          canLeavesManage={canLeavesManage}
          canHolidaysView={canHolidaysView}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          onOpenLeaveForm={openLeaveForm}
          onOpenHolidays={() => switchTask("holidays")}
          query={leavesQuery}
          leaves={leaves}
          onReview={(leave, decision) => {
            setReviewComment("");
            setLeaveReview({ leave, decision });
          }}
        />
      ) : (
        <HolidaysTask
          canHolidaysManage={canHolidaysManage}
          canLeavesView={canLeavesView}
          onOpenHolidayForm={() => openHolidayForm()}
          onOpenLeaves={() => switchTask("leaves")}
          query={holidaysQuery}
          holidays={holidays}
          onEditHoliday={openHolidayForm}
          onDeleteHoliday={setHolidayPendingDeletion}
        />
      )}

      <LeaveFormDialog
        open={leaveFormOpen}
        form={leaveForm}
        employees={employees}
        leaveTypes={leaveTypes}
        employeePickerEnabled={employeePickerEnabled}
        employeeQuery={employeesQuery}
        leaveTypesQuery={leaveTypesQuery}
        selectedLeaveTypeName={selectedLeaveTypeName}
        saving={createLeaveMutation.isPending}
        onOpenChange={open => { if (open || permitDiscard(leaveDirty, createLeaveMutation.isPending)) setLeaveFormOpen(open); }}
        onChange={setLeaveForm}
        onDatesChange={setLeaveDates}
        onSubmit={submitLeave}
      />

      <LeaveReviewDialog
        review={leaveReview}
        comment={reviewComment}
        saving={reviewSaving}
        onOpenChange={open => {
          if (!open && !reviewSaving) setLeaveReview(null);
        }}
        onCommentChange={setReviewComment}
        onSubmit={submitLeaveReview}
      />

      <HolidayFormDialog
        open={holidayFormOpen}
        editing={Boolean(holidayEditingId)}
        form={holidayForm}
        saving={holidaySaving}
        onOpenChange={open => {
          if (!open && permitDiscard(holidayDirty, holidaySaving)) {
            setHolidayFormOpen(false);
            setHolidayEditingId(null);
          }
        }}
        onChange={setHolidayForm}
        onSubmit={submitHoliday}
      />

      <AlertDialog
        open={Boolean(holidayPendingDeletion)}
        onOpenChange={open => {
          if (!open && !deleteHolidayMutation.isPending)
            setHolidayPendingDeletion(null);
        }}
      >
        <AlertDialogContent

          className="pearl-hr-dialog counter-system max-w-md rounded-[8px] border-[var(--counter-line)] bg-[var(--counter-panel)] shadow-none"
        >
          <AlertDialogHeader className="text-start">
            <AlertDialogTitle>{uiCopy("حذف العطلة الرسمية؟")}</AlertDialogTitle>
            <AlertDialogDescription className="leading-6">{uiCopy("سيُحذف سجل «")}{holidayPendingDeletion?.name}{uiCopy("» من تقويم العطلات. لا يغيّر هذا الإجراء الراحة الأسبوعية أو سجلات الحضور القائمة.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 border-t border-[var(--counter-grid)] pt-4 sm:justify-start">
            <AlertDialogCancel
              disabled={deleteHolidayMutation.isPending}
              className="counter-action-secondary h-11 px-4"
            >{uiCopy("إلغاء")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteHolidayMutation.isPending}
              onClick={event => {
                event.preventDefault();
                if (holidayPendingDeletion)
                  deleteHolidayMutation.mutate({
                    id: holidayPendingDeletion.id,
                  });
              }}
              className="h-11 border border-[var(--pearl-hr-danger)] bg-[var(--pearl-hr-danger)] px-4 text-white hover:bg-[var(--pearl-hr-danger)]"
            >
              {deleteHolidayMutation.isPending ? uiCopy("جارٍ الحذف...") : uiCopy("حذف العطلة")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function LeavesTask({
  canLeavesManage,
  canHolidaysView,
  statusFilter,
  onStatusFilterChange,
  onOpenLeaveForm,
  onOpenHolidays,
  query,
  leaves,
  onReview,
}: {
  canLeavesManage: boolean;
  canHolidaysView: boolean;
  statusFilter: "all" | "pending" | "approved" | "rejected" | "cancelled";
  onStatusFilterChange: (
    value: "all" | "pending" | "approved" | "rejected" | "cancelled"
  ) => void;
  onOpenLeaveForm: () => void;
  onOpenHolidays: () => void;
  query: { isLoading: boolean; isError: boolean; refetch: () => unknown };
  leaves: LeaveRow[];
  onReview: (leave: LeaveRow, decision: LeaveDecision) => void;
}) {
  const uiCopy = useDisplayCopy();
  return (
    <>
      <div
        className="hr-time-off-toolbar counter-toolbar justify-between"
        aria-label={uiCopy("إجراءات طابور الإجازات")}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[var(--counter-text)]">{uiCopy("طابور الإجازات")}</h2>
            <p className="mt-0.5 text-sm text-[var(--counter-muted)]">{uiCopy("راجِع طلباً واحداً في كل مرة؛ الرصيد والإشعار يتبعان العقد الخادمي القائم.")}</p>
          </div>
          <Select
            value={statusFilter}
            onValueChange={value =>
              onStatusFilterChange(value as typeof statusFilter)
            }
          >
            <SelectTrigger
              aria-label={uiCopy("حالة طلبات الإجازة")}
              className="h-11 w-[156px] bg-[var(--counter-panel)]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="counter-system">
              <SelectItem value="pending">{uiCopy("المعلّقة")}</SelectItem>
              <SelectItem value="all">{uiCopy("كل الحالات")}</SelectItem>
              <SelectItem value="approved">{uiCopy("المقبولة")}</SelectItem>
              <SelectItem value="rejected">{uiCopy("المرفوضة")}</SelectItem>
              <SelectItem value="cancelled">{uiCopy("الملغاة")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canHolidaysView && (
            <Button
              type="button"
              variant="outline"
              onClick={onOpenHolidays}
              className="counter-action-secondary h-11 gap-2 px-4"
            >
              <CalendarDays className="h-4 w-4" aria-hidden="true" />{uiCopy("تقويم العطلات")}</Button>
          )}
          {canLeavesManage && (
            <Button
              type="button"
              onClick={onOpenLeaveForm}
              className="counter-action-primary h-11 gap-2 px-4"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />{uiCopy("طلب إجازة")}</Button>
          )}
        </div>
      </div>

      <section
        className="hr-time-off-queue counter-panel overflow-hidden"
        aria-label={uiCopy("طلبات الإجازة")}
      >
        {query.isError ? (
          <div className="p-4">
            <OperationalQueryState
              kind="error"
              compact
              title={uiCopy("تعذر تحميل طابور الإجازات")}
              description={uiCopy("لم تُستبدل السجلات غير المقروءة بأرقام أو طلبات افتراضية.")}
              onRetry={() => {
                void query.refetch();
              }}
            />
          </div>
        ) : query.isLoading ? (
          <QueueLoading label={uiCopy("جارٍ تحميل طلبات الإجازة")} />
        ) : leaves.length === 0 ? (
          <EmptyRows
            icon={ClipboardList}
            title={uiCopy("لا توجد طلبات ضمن الحالة المختارة")}
            description={uiCopy("غيّر المرشح أو حدّث القائمة بعد وصول طلب جديد.")}
          />
        ) : (
          <div role="list" className="divide-y divide-[var(--counter-grid)]">
            {leaves.map(leave => (
              <LeaveQueueRow
                key={leave.id}
                leave={leave}
                canReview={canLeavesManage}
                onReview={onReview}
              />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function LeaveQueueRow({
  leave,
  canReview,
  onReview,
}: {
  leave: LeaveRow;
  canReview: boolean;
  onReview: (leave: LeaveRow, decision: LeaveDecision) => void;
}) {
  const uiCopy = useDisplayCopy();
  const leaveStatus = {
    pending: {
      label: uiCopy("معلّق"),
      className: "border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-warning-soft)] text-[var(--pearl-hr-warning)]",
    },
    approved: {
      label: uiCopy("مقبول"),
      className: "border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-success-soft)] text-[var(--pearl-hr-success)]",
    },
    rejected: {
      label: uiCopy("مرفوض"),
      className: "border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-danger-soft)] text-[var(--pearl-hr-danger)]",
    },
    cancelled: {
      label: uiCopy("ملغى"),
      className:
        "border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--counter-muted)]",
    },
  } as const;
  const status = leaveStatus[leave.status as keyof typeof leaveStatus] ?? {
    label: leave.status,
    className:
      "border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--counter-muted)]",
  };
  return (
    <article
      role="listitem"
      className="hr-time-off-leave-row grid gap-3 bg-[var(--counter-panel)] p-4 transition-colors hover:bg-[var(--counter-hover)] lg:grid-cols-[minmax(13rem,1.2fr)_minmax(18rem,1.6fr)_auto] lg:items-center"
    >
      <div className="min-w-0">
        <p className="text-base font-bold text-[var(--counter-text)]">{uiCopy("طلب إجازة")}</p>
        <p className="mt-1 break-all text-sm text-[var(--counter-muted)]">{uiCopy("معرّف الموظف: ")}<bdi dir="ltr">{leave.employeeId}</bdi>
        </p>
      </div>
      <div className="grid min-w-0 gap-1 text-sm text-[var(--counter-muted)] sm:grid-cols-2 sm:gap-x-4">
        <p>{uiCopy("نوع الإجازة: ")}<bdi dir="ltr">{leave.leaveTypeId}</bdi>
        </p>
        <p className="counter-num">
          {formatDate(leave.startDate)} — {formatDate(leave.endDate)}
        </p>
        <p>{uiCopy("المدة:")}{" "}
          <bdi dir="ltr" className="font-bold text-[var(--counter-text)]">
            {leave.totalDays}
          </bdi>{" "}{uiCopy("يوم")}</p>
        {leave.reason ? (
          <p className="min-w-0 text-[var(--counter-muted)] sm:col-span-2">{uiCopy("السبب: ")}{leave.reason}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
        <span className={`counter-status border ${status.className}`}>
          <span aria-hidden="true">●</span>
          {status.label}
        </span>
        {canReview && leave.status === "pending" ? (
          <>
            <Button
              type="button"
              variant="outline"
              className="h-11 border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-success-soft)] px-3 text-[var(--pearl-hr-success)] hover:bg-[var(--pearl-hr-success-soft)]"
              onClick={() => onReview(leave, "approve")}
            >
              <Check className="h-4 w-4" aria-hidden="true" />{uiCopy("قبول")}</Button>
            <Button
              type="button"
              variant="outline"
              className="h-11 border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-danger-soft)] px-3 text-[var(--pearl-hr-danger)] hover:bg-[var(--pearl-hr-danger-soft)]"
              onClick={() => onReview(leave, "reject")}
            >
              <X className="h-4 w-4" aria-hidden="true" />{uiCopy("رفض")}</Button>
          </>
        ) : null}
      </div>
    </article>
  );
}

function HolidaysTask({
  canHolidaysManage,
  canLeavesView,
  onOpenHolidayForm,
  onOpenLeaves,
  query,
  holidays,
  onEditHoliday,
  onDeleteHoliday,
}: {
  canHolidaysManage: boolean;
  canLeavesView: boolean;
  onOpenHolidayForm: () => void;
  onOpenLeaves: () => void;
  query: { isLoading: boolean; isError: boolean; refetch: () => unknown };
  holidays: HolidayRow[];
  onEditHoliday: (holiday: HolidayRow) => void;
  onDeleteHoliday: (holiday: HolidayRow) => void;
}) {
  const uiCopy = useDisplayCopy();
  return (
    <>
      <div
        className="hr-time-off-toolbar counter-toolbar justify-between"
        aria-label={uiCopy("إجراءات تقويم العطلات")}
      >
        <div>
          <h2 className="text-lg font-extrabold text-[var(--counter-text)]">{uiCopy("تقويم العطلات")}</h2>
          <p className="mt-0.5 text-sm text-[var(--counter-muted)]">{uiCopy("سجل العطلات الرسمية مستقل عن الراحة الأسبوعية ويُحافظ على التكرار السنوي.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canLeavesView && (
            <Button
              type="button"
              variant="outline"
              onClick={onOpenLeaves}
              className="counter-action-secondary h-11 gap-2 px-4"
            >
              <ClipboardList className="h-4 w-4" aria-hidden="true" />{uiCopy("طابور الإجازات")}</Button>
          )}
          {canHolidaysManage && (
            <Button
              type="button"
              onClick={onOpenHolidayForm}
              className="counter-action-primary h-11 gap-2 px-4"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />{uiCopy("عطلة جديدة")}</Button>
          )}
        </div>
      </div>

      <section
        className="hr-time-off-holiday-log counter-panel overflow-hidden"
        aria-label={uiCopy("سجل العطلات الرسمية")}
      >
        {query.isError ? (
          <div className="p-4">
            <OperationalQueryState
              kind="error"
              compact
              title={uiCopy("تعذر تحميل سجل العطلات")}
              description={uiCopy("لم يُعرض سجل فارغ بديل عند تعذر قراءة البيانات.")}
              onRetry={() => {
                void query.refetch();
              }}
            />
          </div>
        ) : query.isLoading ? (
          <QueueLoading label={uiCopy("جارٍ تحميل سجل العطلات")} />
        ) : holidays.length === 0 ? (
          <EmptyRows
            icon={CalendarDays}
            title={uiCopy("لا توجد عطلات مسجلة")}
            description={uiCopy("العطلات المسجلة هنا فقط تؤثر وفق قواعد الحضور القائمة.")}
          />
        ) : (
          <div role="list" className="divide-y divide-[var(--counter-grid)]">
            {holidays.map(holiday => (
              <article
                key={holiday.id}
                role="listitem"
                className="hr-time-off-holiday-row grid gap-3 bg-[var(--counter-panel)] p-4 transition-colors hover:bg-[var(--counter-hover)] md:grid-cols-[minmax(13rem,1fr)_minmax(14rem,1fr)_auto] md:items-center"
              >
                <div className="min-w-0">
                  <p className="text-base font-bold text-[var(--counter-text)]">
                    {holiday.name}
                  </p>
                  {holiday.notes ? (
                    <p className="mt-1 text-sm leading-6 text-[var(--counter-muted)]">
                      {holiday.notes}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--counter-muted)]">
                  <span className="counter-num font-bold text-[var(--counter-text)]">
                    {formatDate(holiday.date)}
                  </span>
                  {holiday.isRecurring ? (
                    <span className="counter-status border border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-ground)] text-[var(--pearl-hr-ink)]">
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />{uiCopy("متكررة سنوياً")}</span>
                  ) : (
                    <span className="counter-status border border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--counter-muted)]">{uiCopy("مرة واحدة")}</span>
                  )}
                </div>
                {canHolidaysManage ? (
                  <div className="flex flex-wrap items-center gap-2 md:justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      className="counter-action-secondary h-11 gap-2 px-3"
                      onClick={() => onEditHoliday(holiday)}
                    >
                      <Edit3 className="h-4 w-4" aria-hidden="true" />{uiCopy("تعديل")}</Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-danger-soft)] px-3 text-[var(--pearl-hr-danger)] hover:bg-[var(--pearl-hr-danger-soft)]"
                      onClick={() => onDeleteHoliday(holiday)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />{uiCopy("حذف")}</Button>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function LeaveFormDialog({
  open,
  form,
  employees,
  leaveTypes,
  employeePickerEnabled,
  employeeQuery,
  leaveTypesQuery,
  selectedLeaveTypeName,
  saving,
  onOpenChange,
  onChange,
  onDatesChange,
  onSubmit,
}: {
  open: boolean;
  form: LeaveForm;
  employees: EmployeeRow[];
  leaveTypes: LeaveTypeRow[];
  employeePickerEnabled: boolean;
  employeeQuery: {
    isLoading: boolean;
    isError: boolean;
    refetch: () => unknown;
  };
  leaveTypesQuery: {
    isLoading: boolean;
    isError: boolean;
    refetch: () => unknown;
  };
  selectedLeaveTypeName: string | undefined;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (next: LeaveForm) => void;
  onDatesChange: (startDate: string, endDate: string) => void;
  onSubmit: () => void;
}) {
  const uiCopy = useDisplayCopy();
  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!saving) onOpenChange(next);
      }}
    >
      <DialogContent

        className="pearl-hr-dialog counter-system max-h-[90dvh] max-w-lg overflow-y-auto rounded-[8px] border-[var(--counter-line)] bg-[var(--counter-panel)] p-4 shadow-none"
      >
        <DialogHeader className="border-b border-[var(--counter-grid)] pb-4 text-start">
          <DialogTitle>{uiCopy("طلب إجازة جديد")}</DialogTitle>
          <DialogDescription>{uiCopy("يُرسل الطلب بالعقد الحالي؛ قرار القبول اللاحق هو الذي يحفظ الرصيد والإشعار.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-1">
          <div className="space-y-2">
            <Label htmlFor="time-off-employee">{uiCopy("الموظف ")}<span aria-hidden="true">*</span>
            </Label>
            {!employeePickerEnabled ? (
              <div
                className="border border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-warning-soft)] p-3 text-sm leading-6 text-[var(--pearl-hr-warning)]"
                role="status"
              >{uiCopy("قائمة الموظفين لا تُطلب إلا لمن يملك صلاحية عرض الموظفين. لا يمكن اختيار موظف من هذا النموذج بهذا الحساب.")}</div>
            ) : employeeQuery.isError ? (
              <div
                className="space-y-2 border border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-danger-soft)] p-3 text-sm text-[var(--pearl-hr-danger)]"
                role="alert"
              >
                <p>{uiCopy("تعذر تحميل قائمة الموظفين؛ لم تُعرض أسماء بديلة.")}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 border-[var(--pearl-hr-line)] bg-white text-[var(--pearl-hr-danger)]"
                  onClick={() => {
                    void employeeQuery.refetch();
                  }}
                >{uiCopy("إعادة المحاولة")}</Button>
              </div>
            ) : employeeQuery.isLoading ? (
              <p className="text-sm text-[var(--counter-muted)]" role="status">{uiCopy("جارٍ تحميل قائمة الموظفين...")}</p>
            ) : (
              <Select
                value={form.employeeId}
                onValueChange={employeeId => onChange({ ...form, employeeId })}
              >
                <SelectTrigger
                  id="time-off-employee"
                  className="h-11 bg-[var(--counter-panel)]"
                >
                  <SelectValue placeholder={uiCopy("اختر الموظف")} />
                </SelectTrigger>
                <SelectContent className="counter-system">
                  {employees.map(employee => (
                    <SelectItem key={employee.id} value={employee.id}>
                      {employee.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="time-off-leave-type">{uiCopy("نوع الإجازة ")}<span aria-hidden="true">*</span>
            </Label>
            {leaveTypesQuery.isError ? (
              <div
                className="space-y-2 border border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-danger-soft)] p-3 text-sm text-[var(--pearl-hr-danger)]"
                role="alert"
              >
                <p>{uiCopy("تعذر تحميل أنواع الإجازات.")}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 border-[var(--pearl-hr-line)] bg-white text-[var(--pearl-hr-danger)]"
                  onClick={() => {
                    void leaveTypesQuery.refetch();
                  }}
                >{uiCopy("إعادة المحاولة")}</Button>
              </div>
            ) : leaveTypesQuery.isLoading ? (
              <p className="text-sm text-[var(--counter-muted)]" role="status">{uiCopy("جارٍ تحميل أنواع الإجازات...")}</p>
            ) : (
              <Select
                value={form.leaveTypeId}
                onValueChange={leaveTypeId =>
                  onChange({ ...form, leaveTypeId })
                }
              >
                <SelectTrigger
                  id="time-off-leave-type"
                  className="h-11 bg-[var(--counter-panel)]"
                >
                  <SelectValue placeholder={uiCopy("اختر النوع")} />
                </SelectTrigger>
                <SelectContent className="counter-system">
                  {leaveTypes.map(leaveType => (
                    <SelectItem key={leaveType.id} value={leaveType.id}>
                      {leaveType.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="time-off-start-date">{uiCopy("من تاريخ ")}<span aria-hidden="true">*</span>
              </Label>
              <Input
                id="time-off-start-date"
                type="date"
                value={form.startDate}
                onChange={event =>
                  onDatesChange(event.target.value, form.endDate)
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="time-off-end-date">{uiCopy("إلى تاريخ ")}<span aria-hidden="true">*</span>
              </Label>
              <Input
                id="time-off-end-date"
                type="date"
                value={form.endDate}
                onChange={event =>
                  onDatesChange(form.startDate, event.target.value)
                }
              />
            </div>
          </div>
          <div className="border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3">
            <p className="text-sm text-[var(--counter-muted)]">{uiCopy("المدة المُرسلة بالعقد القائم")}</p>
            <p className="mt-1 text-lg font-extrabold text-[var(--counter-text)]">
              <bdi dir="ltr">{form.totalDays}</bdi>{uiCopy(" يوم")}</p>
            {selectedLeaveTypeName ? (
              <p className="mt-1 text-xs text-[var(--counter-muted)]">{uiCopy("النوع المختار: ")}{selectedLeaveTypeName}
              </p>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="time-off-reason">{uiCopy("سبب الطلب")}{" "}
              <span className="text-[var(--counter-muted)]">{uiCopy("(اختياري)")}</span>
            </Label>
            <Textarea
              id="time-off-reason"
              value={form.reason}
              rows={3}
              maxLength={500}
              onChange={event =>
                onChange({ ...form, reason: event.target.value })
              }
            />
          </div>
        </div>
        <DialogFooter className="gap-2 border-t border-[var(--counter-grid)] pt-4 sm:justify-start">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
            className="counter-action-secondary h-11 px-4"
          >{uiCopy("إلغاء")}</Button>
          <Button
            type="button"
            disabled={
              saving ||
              !employeePickerEnabled ||
              employeeQuery.isLoading ||
              employeeQuery.isError ||
              leaveTypesQuery.isLoading ||
              leaveTypesQuery.isError
            }
            onClick={onSubmit}
            className="counter-action-primary h-11 px-4"
          >
            {saving ? uiCopy("جارٍ الإرسال...") : uiCopy("تقديم الطلب")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LeaveReviewDialog({
  review,
  comment,
  saving,
  onOpenChange,
  onCommentChange,
  onSubmit,
}: {
  review: { leave: LeaveRow; decision: LeaveDecision } | null;
  comment: string;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onCommentChange: (comment: string) => void;
  onSubmit: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const leave = review?.leave;
  const accepting = review?.decision === "approve";
  return (
    <Dialog open={Boolean(review)} onOpenChange={onOpenChange}>
      <DialogContent

        className="pearl-hr-dialog counter-system max-h-[90dvh] max-w-lg overflow-y-auto rounded-[8px] border-[var(--counter-line)] bg-[var(--counter-panel)] p-4 shadow-none"
      >
        <DialogHeader className="border-b border-[var(--counter-grid)] pb-4 text-start">
          <DialogTitle>
            {accepting ? uiCopy("مراجعة قبول طلب الإجازة") : uiCopy("مراجعة رفض طلب الإجازة")}
          </DialogTitle>
          <DialogDescription>
            {accepting
              ? uiCopy("سيُنفّذ القبول بعقد الإجازات القائم مع تحديث الرصيد والإشعار من الخادم.")
              : uiCopy("سيُنفّذ الرفض بعقد الإجازات القائم مع الإشعار من الخادم.")}
          </DialogDescription>
        </DialogHeader>
        {leave ? (
          <div className="space-y-4 py-1">
            <dl className="grid gap-px overflow-hidden border border-[var(--counter-grid)] bg-[var(--counter-grid)] sm:grid-cols-2">
              <ReviewField
                label={uiCopy("معرّف الموظف")}
                value={<bdi dir="ltr">{leave.employeeId}</bdi>}
              />
              <ReviewField
                label={uiCopy("معرّف النوع")}
                value={<bdi dir="ltr">{leave.leaveTypeId}</bdi>}
              />
              <ReviewField
                label={uiCopy("الفترة")}
                value={
                  <bdi dir="ltr" className="counter-num">
                    {formatDate(leave.startDate)} — {formatDate(leave.endDate)}
                  </bdi>
                }
              />
              <ReviewField
                label={uiCopy("المدة")}
                value={
                  <>
                    <bdi dir="ltr">{leave.totalDays}</bdi>{uiCopy(" يوم")}</>
                }
              />
              {leave.reason ? (
                <ReviewField
                  label={uiCopy("سبب الطلب")}
                  value={leave.reason}
                  className="sm:col-span-2"
                />
              ) : null}
            </dl>
            <div className="space-y-2">
              <Label htmlFor="time-off-review-comment">{uiCopy("تعليق المراجع")}{" "}
                <span className="text-[var(--counter-muted)]">{uiCopy("(اختياري)")}</span>
              </Label>
              <Textarea
                id="time-off-review-comment"
                value={comment}
                rows={3}
                maxLength={500}
                onChange={event => onCommentChange(event.target.value)}
                placeholder={uiCopy("أضف تعليقاً يظهر ضمن القرار عند الحاجة")}
              />
            </div>
          </div>
        ) : null}
        <DialogFooter className="gap-2 border-t border-[var(--counter-grid)] pt-4 sm:justify-start">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
            className="counter-action-secondary h-11 px-4"
          >{uiCopy("إلغاء")}</Button>
          <Button
            type="button"
            disabled={saving}
            onClick={onSubmit}
            className={
              accepting
                ? "h-11 border border-[var(--pearl-hr-success)] bg-[var(--pearl-hr-success)] px-4 text-white hover:bg-[var(--pearl-hr-success)]"
                : "h-11 border border-[var(--pearl-hr-danger)] bg-[var(--pearl-hr-danger)] px-4 text-white hover:bg-[var(--pearl-hr-danger)]"
            }
          >
            {saving
              ? uiCopy("جارٍ حفظ القرار...")
              : accepting
                ? uiCopy("تأكيد القبول")
                : uiCopy("تأكيد الرفض")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HolidayFormDialog({
  open,
  editing,
  form,
  saving,
  onOpenChange,
  onChange,
  onSubmit,
}: {
  open: boolean;
  editing: boolean;
  form: HolidayForm;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (next: HolidayForm) => void;
  onSubmit: () => void;
}) {
  const uiCopy = useDisplayCopy();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent

        className="pearl-hr-dialog counter-system max-h-[90dvh] max-w-lg overflow-y-auto rounded-[8px] border-[var(--counter-line)] bg-[var(--counter-panel)] p-4 shadow-none"
      >
        <DialogHeader className="border-b border-[var(--counter-grid)] pb-4 text-start">
          <DialogTitle>{editing ? uiCopy("تعديل العطلة") : uiCopy("عطلة جديدة")}</DialogTitle>
          <DialogDescription>{uiCopy("العطلة الرسمية مستقلة عن الراحة الأسبوعية. يبقى أثر التكرار السنوي وفق العقد الحالي.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-1">
          <div className="space-y-2">
            <Label htmlFor="time-off-holiday-name">{uiCopy("اسم العطلة ")}<span aria-hidden="true">*</span>
            </Label>
            <Input
              id="time-off-holiday-name"
              value={form.name}
              maxLength={100}
              placeholder={uiCopy("مثال: عيد الفطر")}
              onChange={event =>
                onChange({ ...form, name: event.target.value })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="time-off-holiday-date">{uiCopy("التاريخ")}</Label>
            <Input
              id="time-off-holiday-date"
              type="date"
              value={form.date}
              onChange={event =>
                onChange({ ...form, date: event.target.value })
              }
            />
          </div>
          <div className="flex min-h-11 items-center justify-between gap-4 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3">
            <div>
              <Label htmlFor="time-off-holiday-recurring">{uiCopy("متكررة سنوياً")}</Label>
              <p className="mt-1 text-xs leading-5 text-[var(--counter-muted)]">{uiCopy("تُحفظ قيمة التكرار كما يدعمها سجل العطلات الحالي.")}</p>
            </div>
            <Switch
              id="time-off-holiday-recurring"
              checked={form.isRecurring}
              onCheckedChange={isRecurring =>
                onChange({ ...form, isRecurring })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="time-off-holiday-notes">{uiCopy("ملاحظات")}{" "}
              <span className="text-[var(--counter-muted)]">{uiCopy("(اختيارية)")}</span>
            </Label>
            <Textarea
              id="time-off-holiday-notes"
              value={form.notes}
              rows={3}
              maxLength={500}
              onChange={event =>
                onChange({ ...form, notes: event.target.value })
              }
            />
          </div>
        </div>
        <DialogFooter className="gap-2 border-t border-[var(--counter-grid)] pt-4 sm:justify-start">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
            className="counter-action-secondary h-11 px-4"
          >{uiCopy("إلغاء")}</Button>
          <Button
            type="button"
            disabled={saving}
            onClick={onSubmit}
            className="counter-action-primary h-11 px-4"
          >
            {saving
              ? uiCopy("جارٍ الحفظ...")
              : editing
                ? uiCopy("حفظ التعديل")
                : uiCopy("إضافة العطلة")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviewField({
  label,
  value,
  className = "",
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className={`min-w-0 bg-[var(--counter-panel)] p-3 ${className}`}>
      <dt className="text-xs font-bold text-[var(--counter-muted)]">{label}</dt>
      <dd className="mt-1 break-words text-sm text-[var(--counter-text)]">
        {value}
      </dd>
    </div>
  );
}

function QueueLoading({ label }: { label: string }) {
  return (
    <div className="space-y-3 p-4" role="status" aria-label={label}>
      {[0, 1, 2].map(index => (
        <div
          key={index}
          className="h-20 animate-pulse border border-[var(--counter-grid)] bg-[var(--counter-bar)]"
        />
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

function EmptyRows({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <div className="px-4 py-14 text-center">
      <Icon
        className="mx-auto h-10 w-10 text-[var(--counter-muted)]"
        aria-hidden="true"
      />
      <p className="mt-3 text-base font-bold text-[var(--counter-text)]">
        {title}
      </p>
      <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-[var(--counter-muted)]">
        {description}
      </p>
    </div>
  );
}

function calculateInclusiveCalendarDays(startDate: string, endDate: string) {
  if (!startDate || !endDate) return 1;
  const start = new Date(`${startDate}T00:00:00Z`).getTime();
  const end = new Date(`${endDate}T00:00:00Z`).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 1;
  return Math.max(1, Math.round((end - start) / 86_400_000) + 1);
}
