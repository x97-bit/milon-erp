import { useDisplayCopy } from "@/lib/displayCopy";
import { useHRWorkspaceLeaveGuard } from "./useHRWorkspaceLeaveGuard";
import { useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type Ref, type SetStateAction } from "react";
import {
  Archive,
  BarChart3,
  BriefcaseBusiness,
  Building2,
  ChevronRight,
  CircleAlert,
  Edit3,
  Link2,
  Loader2,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CounterToolbar } from "@/components/counter/CounterPage";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { usePermissions } from "@/hooks/usePermissions";
import { trpc } from "@/lib/trpc";
import { MAX_BASE_SALARY, parseEmployeeSalary } from "@/lib/attendance/employeeSalary";
import { businessDate, businessMonthStart } from "@shared/businessDate";
import { toast } from "sonner";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { HRPeopleAccountAccess, HRPeopleAccountPanel, hrPeopleAccountEmployeeId } from "./HRPeopleAccountAccess";

type PeopleTask = "directory" | "create" | "profile" | "departments" | "performance" | "accounts";
type StatusFilter = "active" | "inactive" | "terminated" | "all";
type EmploymentType = "full_time" | "part_time" | "contract";
type SalaryCurrency = "IQD" | "USD";

type EmployeeDraft = {
  name: string;
  phone: string;
  email: string;
  departmentId: string;
  jobTitle: string;
  employmentType: EmploymentType;
  hireDate: string;
  dateOfBirth: string;
  gender: "male" | "female" | "";
  nationalId: string;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRelation: string;
  notes: string;
  baseSalary: string;
  salaryCurrency: SalaryCurrency | "";
};

type SalaryDraft = Pick<EmployeeDraft, "baseSalary" | "salaryCurrency">;

type DepartmentDraft = { name: string; description: string };

const emptyEmployeeDraft = (): EmployeeDraft => ({
  name: "",
  phone: "",
  email: "",
  departmentId: "",
  jobTitle: "",
  employmentType: "full_time",
  hireDate: businessDate(),
  dateOfBirth: "",
  gender: "",
  nationalId: "",
  address: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
  emergencyContactRelation: "",
  notes: "",
  baseSalary: "0",
  salaryCurrency: "IQD",
});

function salaryDraftValue(value: unknown) {
  // Keep a persisted numeric string intact, including a value too large to edit,
  // rather than coercing an unavailable or malformed source value to zero.
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "bigint") return value.toString();
  return "";
}

function salaryDraftCurrency(value: unknown): SalaryCurrency | "" {
  return value === "IQD" || value === "USD" ? value : "";
}

function isSalaryCurrency(value: string): value is SalaryCurrency {
  return value === "IQD" || value === "USD";
}

function initialTask(value: string | null | undefined): PeopleTask {
  return value === "departments" || value === "performance" || value === "directory" || value === "accounts" || value === "profile" ? value : "directory";
}

function permitAccountLeave(): boolean {
  return window.dispatchEvent(new Event("milon:hr-before-account-leave", { cancelable: true }));
}

function employeeDraftFrom(employee: any): EmployeeDraft {
  return {
    name: employee?.name || "",
    phone: employee?.phone || "",
    email: employee?.email || "",
    departmentId: employee?.departmentId || "",
    jobTitle: employee?.jobTitle || "",
    employmentType: employee?.employmentType || "full_time",
    hireDate: employee?.hireDate || businessDate(),
    dateOfBirth: employee?.dateOfBirth || "",
    gender: employee?.gender || "",
    nationalId: employee?.nationalId || "",
    address: employee?.address || "",
    emergencyContactName: employee?.emergencyContactName || "",
    emergencyContactPhone: employee?.emergencyContactPhone || "",
    emergencyContactRelation: employee?.emergencyContactRelation || "",
    notes: employee?.notes || "",
    baseSalary: salaryDraftValue(employee?.baseSalary),
    salaryCurrency: salaryDraftCurrency(employee?.salaryCurrency),
  };
}

function statusClass(status: string) {
  if (status === "active") return "bg-[var(--pearl-hr-success-soft)] text-[var(--pearl-hr-success)]";
  if (status === "terminated") return "bg-[var(--pearl-hr-danger-soft)] text-[var(--pearl-hr-danger)]";
  return "bg-[var(--pearl-hr-warning-soft)] text-[var(--pearl-hr-warning)]";
}

function fieldValue(value: string | null | undefined) {
  return value?.trim() ? value : "غير مسجل";
}

// Local task changes unmount their launchers. Focus the new task's beginning,
// and explicitly reveal focused controls inside either scroll container.
function focusPeopleElement(element: HTMLElement | null, block: ScrollLogicalPosition = "nearest") {
  if (!element?.isConnected) return;
  element.focus({ preventScroll: true });
  element.scrollIntoView?.({ block, inline: "nearest", behavior: "instant" });
}

function TaskHeading({
  icon: Icon,
  id,
  headingRef,
  title,
  subtitle,
  actions,
}: {
  icon: typeof Users;
  id: string;
  headingRef?: Ref<HTMLHeadingElement>;
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  return (
    <CounterToolbar label={text(uiCopy`${title} — أفعال المهمة`, `${title} — task actions`)} className="hr-workspace-task-header hr-people-taskbar milon-v8-toolbar mb-0 flex-col items-start gap-4 border-b border-[var(--counter-grid)] pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h2 ref={headingRef} id={id} tabIndex={-1} className="milon-v8-section-title flex scroll-mt-24 items-center gap-2 text-xl font-bold text-foreground focus:outline focus:outline-2 focus:outline-offset-4 focus:outline-primary">
          <Icon className="h-5 w-5 shrink-0 text-[var(--pearl-hr-ink)]" aria-hidden="true" />
          {title}
        </h2>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{subtitle}</p>
      </div>
      {actions ? <div className="hr-workspace-actions hr-people-task-actions flex w-full flex-wrap gap-2 sm:w-auto sm:justify-start">{actions}</div> : null}
    </CounterToolbar>
  );
}

function DetailField({ label, value, dir }: { label: string; value: string | null | undefined; dir?: "ltr" | "rtl" }) {
  return (
    <div className="hr-people-detail-field rounded-[8px] border border-[var(--counter-grid)] bg-card p-3">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-sm font-semibold text-foreground" dir={dir}>{fieldValue(value)}</dd>
    </div>
  );
}

/**
 * The people destination owns employee records, organizational units and
 * operational evidence, plus an explicit owner-only account task. The HR header
 * are intentionally owned by the parent HR workspace.
 */
export default function HRPeopleWorkspace({ initialTask: requestedInitialTask = null, initialEmployeeId = null }: { initialTask?: string | null; initialEmployeeId?: string | null }) {
  const uiCopy = useDisplayCopy();
  const employmentTypeLabels: Record<string, string> = {
    full_time: uiCopy("دوام كامل"),
    part_time: uiCopy("دوام جزئي"),
    contract: uiCopy("عقد"),
  };
  const statusLabels: Record<string, string> = {
    active: uiCopy("نشط"),
    inactive: uiCopy("غير نشط"),
    terminated: uiCopy("منتهي"),
  };
  const { text, isRtl } = useWorkspaceLanguage();
  const { canView, canManage, isLoading: grantsLoading, isError: grantsError } = usePermissions();
  const canReadEmployees = !grantsLoading && !grantsError && canView("hrEmployees") === true;
  const accountGrantsReady = grantsLoading === false && grantsError === false && canReadEmployees;
  const canManageEmployees = canReadEmployees && canManage("hrEmployees");
  const canReadSalary = canReadEmployees && canView("hrPayroll");
  const canEditSalary = canReadSalary && canManageEmployees && canManage("hrPayroll");
  const [task, setTask] = useState<PeopleTask>(() => initialTask(requestedInitialTask));
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [search, setSearch] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(() => hrPeopleAccountEmployeeId(initialEmployeeId));
  const [accountEmployeeId, setAccountEmployeeId] = useState<string | null>(() => requestedInitialTask === "accounts" ? hrPeopleAccountEmployeeId(initialEmployeeId) : null);
  const [accountReturnTask, setAccountReturnTask] = useState<"directory" | "profile">(() => requestedInitialTask === "accounts" && hrPeopleAccountEmployeeId(initialEmployeeId) ? "profile" : "directory");
  const [employeeDraft, setEmployeeDraft] = useState<EmployeeDraft>(() => emptyEmployeeDraft());
  const [profileEditing, setProfileEditing] = useState(false);
  const [employeeDraftDirty, setEmployeeDraftDirty] = useState(false);
  const employeeBaseline = useRef(JSON.stringify(employeeDraft));
  const [salaryDraftEdited, setSalaryDraftEdited] = useState(false);
  const [profileSalaryDraft, setProfileSalaryDraft] = useState<SalaryDraft>({ baseSalary: "", salaryCurrency: "" });
  const [departmentDraft, setDepartmentDraft] = useState<DepartmentDraft>({ name: "", description: "" });
  const [editingDepartmentId, setEditingDepartmentId] = useState<string | null>(null);
  const departmentBaseline = useRef<DepartmentDraft>({ name: "", description: "" });
  const [archiveEmployeeId, setArchiveEmployeeId] = useState<string | null>(null);
  const [archiveDepartmentId, setArchiveDepartmentId] = useState<string | null>(null);
  const taskHeadingRef = useRef<HTMLHeadingElement>(null);
  const directoryLauncher = useRef<string | null>(null);
  const previousFocusTask = useRef<string | null>(null);
  const pendingDirectoryFocus = useRef(false);
  const archiveOpener = useRef<HTMLButtonElement | null>(null);
  const archiveEmployeeTitle = useRef<HTMLHeadingElement>(null);
  const archiveDepartmentTitle = useRef<HTMLHeadingElement>(null);
  const discardTitle = useRef<HTMLHeadingElement>(null);
  const discardOpener = useRef<HTMLButtonElement | null>(null);
  const today = useMemo(() => businessDate(), []);
  const [performanceDraft, setPerformanceDraft] = useState(() => ({ dateFrom: businessMonthStart(today), dateTo: today }));
  const [appliedPerformancePeriod, setAppliedPerformancePeriod] = useState(() => ({ dateFrom: businessMonthStart(today), dateTo: today }));
  const [performanceApplied, setPerformanceApplied] = useState(false);
  const employeeFormDirty = (task === "create" || (task === "profile" && profileEditing)) && employeeDraftDirty && JSON.stringify(employeeDraft) !== employeeBaseline.current;
  const [discardTarget, setDiscardTarget] = useState<"directory" | "profile" | null>(null);

  useEffect(() => {
    if (!requestedInitialTask) return;
    const employeeId = hrPeopleAccountEmployeeId(initialEmployeeId);
    setTask(initialTask(requestedInitialTask));
    if (requestedInitialTask === "accounts" || requestedInitialTask === "profile") {
      setSelectedEmployeeId(employeeId);
      setAccountEmployeeId(employeeId);
      setAccountReturnTask(employeeId ? "profile" : "directory");
    }
  }, [requestedInitialTask, initialEmployeeId]);

  const departmentFormDirty = task === "departments" && canManageEmployees &&
    JSON.stringify(departmentDraft) !== JSON.stringify(departmentBaseline.current);

  const utils = trpc.useUtils();
  const employeesQuery = trpc.hr.employees.list.useQuery(
    { status: statusFilter },
    { enabled: canReadEmployees && task === "directory" },
  );
  const profileQuery = trpc.hr.employees.getById.useQuery(
    { id: selectedEmployeeId || "" },
    { enabled: canReadEmployees && task === "profile" && Boolean(selectedEmployeeId) },
  );
  // Department data is not a directory dependency. It is loaded only for a
  // department task or after a manager actually opens an employee form.
  const needsDepartments = canReadEmployees && (task === "departments" || task === "create" || (task === "profile" && profileEditing));
  const departmentsQuery = trpc.hr.departments.list.useQuery(undefined, { enabled: needsDepartments });
  const performanceQuery = trpc.hr.employees.performance.useQuery(
    appliedPerformancePeriod,
    { enabled: canReadEmployees && task === "performance" && performanceApplied },
  );

  const createEmployee = trpc.hr.employees.create.useMutation({
    onSuccess: () => {
      void utils.hr.employees.invalidate();
      setEmployeeDraft(emptyEmployeeDraft());
      setEmployeeDraftDirty(false);
      setSalaryDraftEdited(false);
      setTask("directory");
      toast.success(uiCopy("تمت إضافة الموظف بنجاح"));
    },
    onError: (error) => toast.error(error.message),
  });
  const updateEmployee = trpc.hr.employees.update.useMutation({
    onSuccess: () => {
      void utils.hr.employees.invalidate();
      void utils.hr.payroll.invalidate();
      void profileQuery.refetch();
      setProfileEditing(false);
      setEmployeeDraftDirty(false);
      toast.success(uiCopy("تم تحديث ملف الموظف"));
    },
    onError: (error) => toast.error(error.message),
  });
  const archiveEmployee = trpc.hr.employees.delete.useMutation({
    onSuccess: () => {
      void utils.hr.employees.invalidate();
      setArchiveEmployeeId(null);
      setSelectedEmployeeId(null);
      setTask("directory");
      toast.success(uiCopy("تم إنهاء الخدمة وأرشفة الملف"));
    },
    onError: (error) => toast.error(error.message),
  });
  const createDepartment = trpc.hr.departments.create.useMutation({
    onSuccess: () => {
      void utils.hr.departments.invalidate();
      setDepartmentDraft({ name: "", description: "" });
      departmentBaseline.current = { name: "", description: "" };
      toast.success(uiCopy("تمت إضافة القسم"));
    },
    onError: (error) => toast.error(error.message),
  });
  const updateDepartment = trpc.hr.departments.update.useMutation({
    onSuccess: () => {
      void utils.hr.departments.invalidate();
      setDepartmentDraft({ name: "", description: "" });
      setEditingDepartmentId(null);
      departmentBaseline.current = { name: "", description: "" };
      toast.success(uiCopy("تم تحديث القسم"));
    },
    onError: (error) => toast.error(error.message),
  });
  const archiveDepartment = trpc.hr.departments.delete.useMutation({
    onSuccess: () => {
      void utils.hr.departments.invalidate();
      setArchiveDepartmentId(null);
      toast.success(uiCopy("تمت أرشفة القسم"));
    },
    onError: (error) => toast.error(error.message),
  });

  const employees = (employeesQuery.data || []) as any[];
  const filteredEmployees = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return employees;
    return employees.filter((employee) => [employee.name, employee.phone, employee.jobTitle]
      .some((value) => String(value || "").toLocaleLowerCase().includes(query)));
  }, [employees, search]);
  const profile = profileQuery.data as any | undefined;
  const departments = (departmentsQuery.data || []) as any[];
  const performanceRows = (performanceQuery.data || []) as any[];

  useEffect(() => {
    if (!canReadEmployees) return;
    const focusTask = task === "profile" ? `${task}:${selectedEmployeeId}:${profileEditing}` : task;
    const changed = previousFocusTask.current !== focusTask;
    if (task === "directory") {
      if (changed && previousFocusTask.current !== null) pendingDirectoryFocus.current = true;
      previousFocusTask.current = focusTask;
      if (!pendingDirectoryFocus.current) return;
      if (employeesQuery.isLoading || employeesQuery.isFetching) {
        if (changed) focusPeopleElement(taskHeadingRef.current, "start");
        return;
      }
      pendingDirectoryFocus.current = false;
      const section = taskHeadingRef.current?.closest("section");
      const launcher = Array.from(section?.querySelectorAll<HTMLButtonElement>("[data-hr-people-launcher]") || [])
        .find((button) => button.dataset.hrPeopleLauncher === directoryLauncher.current && !button.disabled);
      focusPeopleElement(launcher || taskHeadingRef.current);
      return;
    }
    previousFocusTask.current = focusTask;
    if (changed) focusPeopleElement(taskHeadingRef.current, "start");
  }, [task, selectedEmployeeId, profileEditing, canReadEmployees, employeesQuery.isLoading, employeesQuery.isFetching]);

  const restoreDialogFocus = (event: Event, opener: HTMLButtonElement | null) => {
    event.preventDefault();
    if (taskHeadingRef.current?.id === "hr-people-directory-title") {
      const section = taskHeadingRef.current.closest("section");
      const launcher = Array.from(section?.querySelectorAll<HTMLButtonElement>("[data-hr-people-launcher]") || [])
        .find((button) => button.dataset.hrPeopleLauncher === directoryLauncher.current && !button.disabled);
      focusPeopleElement(launcher || taskHeadingRef.current);
      return;
    }
    focusPeopleElement(opener?.isConnected && !opener.disabled ? opener : taskHeadingRef.current);
  };
  const revealDialogFocus = (event: { target: EventTarget }) => {
    if (event.target instanceof HTMLElement) event.target.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
  };

  const openAccounts = (employeeId?: string) => {
    // Entry buttons are themselves inside the live-principal owner boundary.
    // Never permit this action to discard a profile draft or pending save.
    if (!canReadEmployees || employeeFormDirty || profileEditing || createEmployee.isPending || updateEmployee.isPending) return;
    setAccountEmployeeId(employeeId || null);
    setAccountReturnTask(employeeId ? "profile" : "directory");
    setTask("accounts");
  };

  const returnFromAccounts = () => {
    if (!permitAccountLeave()) return;
    setTask(accountReturnTask);
  };

  const openProfile = (id: string) => {
    setSelectedEmployeeId(id);
    setProfileEditing(false);
    setEmployeeDraftDirty(false);
    setSalaryDraftEdited(false);
    setProfileSalaryDraft({ baseSalary: "", salaryCurrency: "" });
    setTask("profile");
  };

  const openEditProfile = () => {
    if (!canManageEmployees || !profile) return;
    const draft = employeeDraftFrom(profile);
    employeeBaseline.current = JSON.stringify(draft);
    setEmployeeDraft(draft);
    setEmployeeDraftDirty(false);
    setSalaryDraftEdited(false);
    setProfileSalaryDraft({ baseSalary: draft.baseSalary, salaryCurrency: draft.salaryCurrency });
    setProfileEditing(true);
  };

  const createEmployeePayload = () => {
    const payload: Record<string, unknown> = {
      name: employeeDraft.name.trim(),
      hireDate: employeeDraft.hireDate,
      employmentType: employeeDraft.employmentType,
    };
    if (employeeDraft.phone) payload.phone = employeeDraft.phone;
    if (employeeDraft.email) payload.email = employeeDraft.email;
    if (employeeDraft.departmentId) payload.departmentId = employeeDraft.departmentId;
    if (employeeDraft.jobTitle) payload.jobTitle = employeeDraft.jobTitle;
    if (employeeDraft.dateOfBirth) payload.dateOfBirth = employeeDraft.dateOfBirth;
    if (employeeDraft.gender) payload.gender = employeeDraft.gender;
    if (employeeDraft.nationalId) payload.nationalId = employeeDraft.nationalId;
    if (employeeDraft.address) payload.address = employeeDraft.address;
    if (employeeDraft.emergencyContactName) payload.emergencyContactName = employeeDraft.emergencyContactName;
    if (employeeDraft.emergencyContactPhone) payload.emergencyContactPhone = employeeDraft.emergencyContactPhone;
    if (employeeDraft.emergencyContactRelation) payload.emergencyContactRelation = employeeDraft.emergencyContactRelation;
    if (employeeDraft.notes) payload.notes = employeeDraft.notes;
    if (canEditSalary) {
      const baseSalary = parseEmployeeSalary(employeeDraft.baseSalary);
      if (baseSalary !== null) {
        payload.baseSalary = baseSalary;
        payload.salaryCurrency = employeeDraft.salaryCurrency;
      }
    }
    return payload;
  };

  const submitCreate = () => {
    if (!canManageEmployees || createEmployee.isPending) return;
    if (!employeeDraft.name.trim()) return toast.error(uiCopy("اسم الموظف مطلوب"));
    if (!employeeDraft.hireDate) return toast.error(uiCopy("تاريخ التعيين مطلوب"));
    if (canEditSalary && parseEmployeeSalary(employeeDraft.baseSalary) === null) {
      return toast.error(uiCopy("مبلغ الراتب يجب أن يكون صحيحاً وضمن الحد المسموح، دون كسور."));
    }
    createEmployee.mutate(createEmployeePayload() as any);
  };

  const submitProfile = () => {
    if (!canManageEmployees || !profile || updateEmployee.isPending) return;
    if (!employeeDraft.name.trim()) return toast.error(uiCopy("اسم الموظف مطلوب"));
    if (!employeeDraft.hireDate) return toast.error(uiCopy("تاريخ التعيين مطلوب"));

    const payload: Record<string, unknown> = {
      id: profile.id,
      name: employeeDraft.name.trim(),
      phone: employeeDraft.phone || undefined,
      email: employeeDraft.email || undefined,
      departmentId: employeeDraft.departmentId || null,
      jobTitle: employeeDraft.jobTitle || undefined,
      employmentType: employeeDraft.employmentType,
      hireDate: employeeDraft.hireDate,
      dateOfBirth: employeeDraft.dateOfBirth || undefined,
      gender: employeeDraft.gender || undefined,
      nationalId: employeeDraft.nationalId || undefined,
      address: employeeDraft.address || undefined,
      emergencyContactName: employeeDraft.emergencyContactName || undefined,
      emergencyContactPhone: employeeDraft.emergencyContactPhone || undefined,
      emergencyContactRelation: employeeDraft.emergencyContactRelation || undefined,
      notes: employeeDraft.notes || undefined,
    };

    const salaryChanged = employeeDraft.baseSalary !== profileSalaryDraft.baseSalary || employeeDraft.salaryCurrency !== profileSalaryDraft.salaryCurrency;
    if (canEditSalary && salaryDraftEdited && salaryChanged) {
      const baseSalary = parseEmployeeSalary(employeeDraft.baseSalary);
      if (baseSalary === null || baseSalary > MAX_BASE_SALARY) {
        return toast.error(uiCopy("مبلغ الراتب يجب أن يكون صحيحاً وضمن الحد المسموح، دون كسور."));
      }
      if (!isSalaryCurrency(employeeDraft.salaryCurrency)) {
        return toast.error(uiCopy("اختر عملة الراتب قبل حفظ تعديل الراتب."));
      }
      payload.baseSalary = baseSalary;
      payload.salaryCurrency = employeeDraft.salaryCurrency;
    }
    updateEmployee.mutate(payload as any);
  };

  const submitDepartment = () => {
    if (!canManageEmployees || !departmentDraft.name.trim()) {
      if (!departmentDraft.name.trim()) toast.error(uiCopy("اسم القسم مطلوب"));
      return;
    }
    if (editingDepartmentId) {
      updateDepartment.mutate({
        id: editingDepartmentId,
        name: departmentDraft.name.trim(),
        description: departmentDraft.description || undefined,
      });
    } else {
      createDepartment.mutate({
        name: departmentDraft.name.trim(),
        description: departmentDraft.description || undefined,
      });
    }
  };

  useHRWorkspaceLeaveGuard(employeeFormDirty || departmentFormDirty, text("توجد تعديلات غير محفوظة. هل تريد تجاهلها والمغادرة؟", "You have unsaved changes. Discard them and leave?"), createEmployee.isPending || updateEmployee.isPending || createDepartment.isPending || updateDepartment.isPending);

  const permitDepartmentExit = () => !(createDepartment.isPending || updateDepartment.isPending) && (!departmentFormDirty || window.confirm(text("توجد تعديلات قسم غير محفوظة. هل تريد تجاهلها؟", "You have unsaved department changes. Discard them?")));
  const resetDepartmentDraft = () => {
    setEditingDepartmentId(null);
    const empty = { name: "", description: "" };
    departmentBaseline.current = empty;
    setDepartmentDraft(empty);
  };

  // Local exits use the same explicit discard principle as destination navigation.
  // Never discard a submitted draft while its existing mutation is pending.
  const finishLocalExit = (target: "directory" | "profile") => {
    if (createEmployee.isPending || updateEmployee.isPending) return;
    setProfileEditing(false);
    setEmployeeDraftDirty(false);
    setSalaryDraftEdited(false);
    if (target === "directory") {
      setEmployeeDraft(emptyEmployeeDraft());
      setTask("directory");
    }
    setDiscardTarget(null);
  };
  const requestLocalExit = (target: "directory" | "profile", opener: HTMLButtonElement) => {
    if (createEmployee.isPending || updateEmployee.isPending) return;
    if (employeeFormDirty) { discardOpener.current = opener; setDiscardTarget(target); }
    else finishLocalExit(target);
  };
  const discardDialog = <AlertDialog open={discardTarget !== null} onOpenChange={(open) => { if (!open) setDiscardTarget(null); }}>
    <AlertDialogContent dir={isRtl ? "rtl" : "ltr"} className="pearl-hr-dialog" onOpenAutoFocus={(event) => { event.preventDefault(); focusPeopleElement(discardTitle.current, "start"); }} onCloseAutoFocus={(event) => restoreDialogFocus(event, discardOpener.current)} onFocusCapture={revealDialogFocus}>
      <AlertDialogHeader><AlertDialogTitle ref={discardTitle} tabIndex={-1} className="focus:outline focus:outline-2 focus:outline-offset-4 focus:outline-primary">{text("توجد تعديلات غير محفوظة", "Unsaved changes")}</AlertDialogTitle><AlertDialogDescription>{text("العودة أو الإلغاء تتجاهل مسودة الموظف الحالية دون حفظها أو تغيير أي سجل. يمكنك البقاء لمتابعة التعديل.", "Returning or cancelling discards the current employee draft without saving or changing a record. Stay to continue editing.")}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter className="milon-v8-dialog-footer flex-col sm:flex-row"><AlertDialogCancel>{text("البقاء في المهمة", "Stay in this task")}</AlertDialogCancel><AlertDialogAction onClick={() => { if (discardTarget) finishLocalExit(discardTarget); }} disabled={createEmployee.isPending || updateEmployee.isPending}>{text("تجاهل المسودة", "Discard draft")}</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;

  if (!canReadEmployees) {
    return (
      <section className="hr-workspace-unavailable hr-people-workspace" aria-labelledby="hr-people-unavailable-title">
        <div className="flex items-start gap-3">
          <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--pearl-hr-warning)]" aria-hidden="true" />
          <div>
            <h2 id="hr-people-unavailable-title" className="font-bold text-foreground">{uiCopy("وجهة الموظفين والهيكل غير متاحة")}</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiCopy("لا يمنح هذا السطح وصولاً بديلاً عند غياب صلاحية عرض ملفات الموظفين.")}</p>
          </div>
        </div>
      </section>
    );
  }

  const secondaryTaskAction = (label: string, icon: typeof Building2, nextTask: PeopleTask) => (
    <Button type="button" variant="outline" data-hr-people-launcher={nextTask} className="counter-action-secondary hr-people-task-action h-11 rounded-[8px]" onClick={() => setTask(nextTask)}>
      {(() => {
        const Icon = icon;
        return <Icon className="h-4 w-4" aria-hidden="true" />;
      })()}
      {label}
    </Button>
  );

  if (task === "accounts") {
    const invalidEmployeeScope = initialEmployeeId !== null && !hrPeopleAccountEmployeeId(initialEmployeeId) && !accountEmployeeId;
    return <section className="hr-workspace-task hr-people-workspace space-y-5" aria-labelledby="hr-people-accounts-title" data-hr-people-task="accounts">
      <TaskHeading headingRef={taskHeadingRef} icon={ShieldCheck} id="hr-people-accounts-title" title={accountEmployeeId ? text("الحساب والصلاحيات", "Account & permissions") : text("حسابات الموظفين", "Staff accounts")} subtitle={accountEmployeeId ? text("إدارة الوصول لملف الموظف المحدد؛ بيانات العمل والرواتب تبقى في مهامها وبصلاحياتها الحالية.", "Manage access for the selected employee. Employment and payroll data retain their existing tasks and permissions.") : text("مهمة خاصة بمالك المتجر للحسابات القديمة وغير المرتبطة وإدارة الوصول على مستوى المتجر. إدارة المنصة تبقى مستقلة.", "A store-owner task for legacy, unlinked and store-wide account workflows. Platform administration stays separate.")} actions={<Button type="button" variant="outline" className="hr-people-task-action h-11 rounded-[8px]" onClick={returnFromAccounts}><ChevronRight className={`h-4 w-4 ${isRtl ? "" : "rotate-180"}`} aria-hidden="true" />{accountReturnTask === "profile" ? text("العودة إلى ملف الموظف", "Back to employee record") : text("العودة إلى الدليل", "Back to directory")}</Button>} />
      <HRPeopleAccountAccess grantsReady={accountGrantsReady} showState>{(principal, sessionKey) => invalidEmployeeScope ? <OperationalQueryState kind="error" title={text("رابط ملف الموظف غير صالح", "Invalid employee record link")} /> : <HRPeopleAccountPanel key={`${sessionKey}:${accountEmployeeId || "store"}`} storeId={principal.storeId} {...(accountEmployeeId ? { employeeId: accountEmployeeId } : {})} />}</HRPeopleAccountAccess>
    </section>;
  }

  if (task === "create") {
    return (
      <section className="hr-workspace-task hr-people-workspace space-y-5" aria-labelledby="hr-people-create-title">
        <TaskHeading
          headingRef={taskHeadingRef}
          icon={UserRound}
          id="hr-people-create-title"
          title={text("إضافة ملف موظف", "Add employee record")}
          subtitle={text("أنشئ ملف الموظف في مهمة كاملة؛ الراتب الأساسي يبقى داخل الملف ولا يظهر في الدليل.", "Create an employee record in a dedicated task. Base salary stays in the record, not the directory.")}
          actions={<Button type="button" variant="outline" className="hr-people-task-action h-11 rounded-[8px]" disabled={createEmployee.isPending} onClick={(event) => requestLocalExit("directory", event.currentTarget)}><X className="h-4 w-4" aria-hidden="true" />{text("إلغاء", "Cancel")}</Button>}
        />
        <EmployeeForm draft={employeeDraft} onChange={setEmployeeDraft} onDirty={() => setEmployeeDraftDirty(true)} departments={departments} departmentsLoading={departmentsQuery.isLoading} includeSalary={canReadSalary} salaryEditable={canEditSalary} />
        <div className="flex flex-wrap gap-2 border-t border-[var(--counter-grid)] pt-4">
          <Button type="button" className="counter-action-primary hr-people-task-action h-11 rounded-[8px]" onClick={submitCreate} disabled={createEmployee.isPending}>
            {createEmployee.isPending ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
            {createEmployee.isPending ? text("جارٍ حفظ الملف...", "Saving record…") : text("حفظ ملف الموظف", "Save employee record")}
          </Button>
          <Button type="button" variant="outline" className="hr-people-task-action h-11 rounded-[8px]" disabled={createEmployee.isPending} onClick={(event) => requestLocalExit("directory", event.currentTarget)}>{text("العودة إلى الدليل", "Back to directory")}</Button>
        </div>
        {discardDialog}
      </section>
    );
  }

  if (task === "profile") {
    const profileLoading = profileQuery.isLoading || profileQuery.isFetching;
    return (
      <section className="hr-workspace-task hr-people-workspace space-y-5" aria-labelledby="hr-people-profile-title">
        <TaskHeading
          headingRef={taskHeadingRef}
          icon={UserRound}
          id="hr-people-profile-title"
          title={profile?.name ? text(uiCopy`ملف الموظف — ${profile.name}`, `Employee record — ${profile.name}`) : text("ملف الموظف", "Employee record")}
          subtitle={text("بيانات العمل وحالة الخدمة في سطح كامل، مع إبقاء إدارة الوصول خارج هذه المهمة.", "Employment details and service status in one task. Access management remains separate.")}
          actions={<>
            <Button type="button" variant="outline" className="hr-people-task-action h-11 rounded-[8px]" disabled={updateEmployee.isPending} onClick={(event) => requestLocalExit("directory", event.currentTarget)}><ChevronRight className={`h-4 w-4 ${isRtl ? "" : "rotate-180"}`} aria-hidden="true" />{text("إغلاق التفاصيل", "Close details")}</Button>
            {canManageEmployees && profile && !profileEditing ? <Button type="button" className="counter-action-primary hr-people-task-action h-11 rounded-[8px]" onClick={openEditProfile}><Edit3 className="h-4 w-4" aria-hidden="true" />{uiCopy("تعديل الملف")}</Button> : null}
            {!profileEditing && !profileLoading && !profileQuery.isError && profile?.id === selectedEmployeeId ? <HRPeopleAccountAccess grantsReady={accountGrantsReady}>{() => <Button type="button" variant="outline" className="counter-action-secondary hr-people-task-action h-11 rounded-[8px]" onClick={() => openAccounts(selectedEmployeeId!)}><ShieldCheck className="h-4 w-4" aria-hidden="true" />{text("الحساب والصلاحيات", "Account & permissions")}</Button>}</HRPeopleAccountAccess> : null}
          </>}
        />
        {profileLoading ? <OperationalQueryState kind="loading" title={uiCopy("جارٍ تحميل ملف الموظف")} /> : profileQuery.isError ? (
          <OperationalQueryState kind="error" title={uiCopy("تعذر تحميل ملف الموظف")} description={uiCopy("لم تُعرض بيانات قديمة أو بديلة.")} onRetry={() => { void profileQuery.refetch(); }} />
        ) : !profile ? (
          <OperationalQueryState kind="error" title={uiCopy("ملف الموظف غير متاح")} description={uiCopy("قد يكون السجل قد تغيّر أو لم يعد متاحاً في هذا المتجر.")} onRetry={() => { void profileQuery.refetch(); }} />
        ) : profileEditing ? (
          <>
            <EmployeeForm draft={employeeDraft} onChange={setEmployeeDraft} onDirty={() => setEmployeeDraftDirty(true)} onSalaryEdited={() => setSalaryDraftEdited(true)} departments={departments} departmentsLoading={departmentsQuery.isLoading} includeSalary={canReadSalary} salaryEditable={canEditSalary} />
            {!canEditSalary && canReadSalary ? <p className="hr-people-salary-note text-xs leading-5 text-muted-foreground">{uiCopy("عرض الراتب متاح، لكن تعديله يتطلب صلاحية إدارة الرواتب الحالية إضافة إلى إدارة ملف الموظف.")}</p> : null}
            <div className="flex flex-wrap gap-2 border-t border-[var(--counter-grid)] pt-4">
              <Button type="button" className="counter-action-primary hr-people-task-action h-11 rounded-[8px]" onClick={submitProfile} disabled={updateEmployee.isPending}>
                {updateEmployee.isPending ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}
                {updateEmployee.isPending ? text("جارٍ حفظ التعديلات...", "Saving changes…") : text("حفظ التعديلات", "Save changes")}
              </Button>
              <Button type="button" variant="outline" className="hr-people-task-action h-11 rounded-[8px]" disabled={updateEmployee.isPending} onClick={(event) => requestLocalExit("profile", event.currentTarget)}>{text("إلغاء التعديل", "Cancel editing")}</Button>
            </div>
          </>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <DetailField label={uiCopy("المسمى الوظيفي")} value={profile.jobTitle} />
              <DetailField label={uiCopy("القسم")} value={profile.departmentId ? "قسم مُعيّن" : "غير مُعيّن"} />
              <DetailField label={uiCopy("نوع التوظيف")} value={employmentTypeLabels[profile.employmentType] || profile.employmentType} />
              <DetailField label={uiCopy("تاريخ التعيين")} value={profile.hireDate} dir="ltr" />
              <DetailField label={uiCopy("تاريخ انتهاء الخدمة")} value={profile.endDate} dir="ltr" />
              <div className="hr-people-detail-field rounded-[8px] border border-[var(--counter-grid)] bg-card p-3">
                <dt className="text-xs font-medium text-muted-foreground">{uiCopy("حالة الخدمة")}</dt>
                <dd className="mt-2"><Badge className={`rounded-[8px] ${statusClass(profile.status)}`}>{statusLabels[profile.status] || profile.status}</Badge></dd>
              </div>
              <DetailField label={uiCopy("رقم الهاتف")} value={profile.phone} dir="ltr" />
              <DetailField label={uiCopy("البريد الإلكتروني")} value={profile.email} dir="ltr" />
              <DetailField label={uiCopy("رقم الهوية الوطنية")} value={profile.nationalId} />
              <DetailField label={uiCopy("العنوان")} value={profile.address} />
              <DetailField label={uiCopy("جهة اتصال الطوارئ")} value={profile.emergencyContactName} />
              <DetailField label={uiCopy("هاتف الطوارئ")} value={profile.emergencyContactPhone} dir="ltr" />
            </div>
            {canReadSalary ? (
              <section className="hr-people-salary-panel rounded-[8px] border border-[var(--counter-grid)] bg-card p-4" aria-labelledby="hr-people-salary-title">
                <h3 id="hr-people-salary-title" className="text-sm font-bold text-foreground">{uiCopy("الراتب الأساسي الشهري")}</h3>
                <p className="counter-num mt-2 text-2xl font-bold text-[var(--pearl-hr-ink)]" dir="ltr">{Number(profile.baseSalary || 0).toLocaleString("en-US")} {profile.salaryCurrency === "USD" ? "USD" : "IQD"}</p>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">{uiCopy("المبلغ المتفق عليه قبل الخصومات وفق عقد الراتب الحالي.")}</p>
              </section>
            ) : null}
            {canManageEmployees ? (
              <section className="hr-people-archive-zone rounded-[8px] border border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-danger-soft)] p-4" aria-labelledby="hr-people-archive-title">
                <h3 id="hr-people-archive-title" className="text-sm font-bold text-[var(--pearl-hr-danger)]">{uiCopy("إنهاء الخدمة")}</h3>
                <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{uiCopy("ينهي الإجراء الخدمة ويؤرشف الملف، ويعطّل الوصول المرتبط إن وُجد، وفق العقد القائم. لا يحذف سجلات الحضور.")}</p>
                <Button type="button" variant="destructive" className="hr-people-task-action mt-3 h-11 rounded-[8px]" onClick={(event) => { archiveOpener.current = event.currentTarget; setArchiveEmployeeId(profile.id); }}><Archive className="h-4 w-4" aria-hidden="true" />{uiCopy("إنهاء الخدمة وأرشفة الملف")}</Button>
              </section>
            ) : null}
            <Dialog open={Boolean(archiveEmployeeId)} onOpenChange={(open) => { if (!open) setArchiveEmployeeId(null); }}>
              <DialogContent dir={isRtl ? "rtl" : "ltr"} className="pearl-hr-dialog rounded-[8px]" onOpenAutoFocus={(event) => { event.preventDefault(); focusPeopleElement(archiveEmployeeTitle.current, "start"); }} onCloseAutoFocus={(event) => restoreDialogFocus(event, archiveOpener.current)} onFocusCapture={revealDialogFocus}>
                <DialogHeader><DialogTitle ref={archiveEmployeeTitle} tabIndex={-1} className="focus:outline focus:outline-2 focus:outline-offset-4 focus:outline-primary">{text("إنهاء الخدمة وأرشفة الملف", "End employment and archive record")}</DialogTitle></DialogHeader>
                <p className="text-sm leading-6 text-muted-foreground">{text("هل تريد إنهاء خدمة الموظف وأرشفة ملفه؟ يعطّل العقد القائم الوصول المرتبط إن وُجد، ولا يحذف سجل الحضور.", "End this employee's employment and archive their record? Under the existing contract, linked access is disabled if present. Attendance records are not deleted.")}</p>
                <DialogFooter className="flex-col sm:flex-row"><Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => setArchiveEmployeeId(null)}>{text("إلغاء", "Cancel")}</Button><Button type="button" variant="destructive" className="h-11 rounded-[8px]" disabled={archiveEmployee.isPending} onClick={() => archiveEmployeeId && archiveEmployee.mutate({ id: archiveEmployeeId })}>{archiveEmployee.isPending ? text("جارٍ الأرشفة...", "Archiving…") : text("إنهاء الخدمة وأرشفة الملف", "End employment and archive record")}</Button></DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        )}
        {discardDialog}
      </section>
    );
  }

  if (task === "departments") {
    return (
      <section className="hr-workspace-task hr-people-workspace space-y-5" aria-labelledby="hr-people-departments-title">
        <TaskHeading
          headingRef={taskHeadingRef}
          icon={Building2}
          id="hr-people-departments-title"
          title={uiCopy("إدارة الهيكل")}
          subtitle={uiCopy("سجل الأقسام التشغيلي. لا يغيّر هذا السطح تعيين رئيس القسم أو يملأ قيماً غير متاحة في العقد الحالي.")}
          actions={<Button type="button" variant="outline" className="hr-people-task-action h-11 rounded-[8px]" onClick={() => { if (!permitDepartmentExit()) return; resetDepartmentDraft(); setTask("directory"); }}><ChevronRight className="h-4 w-4" aria-hidden="true" />{uiCopy("إغلاق المهمة")}</Button>}
        />
        {canManageEmployees ? (
          <section className="hr-people-department-form rounded-[8px] border border-[var(--counter-grid)] bg-card p-4" aria-labelledby="hr-people-department-form-title">
            <h3 id="hr-people-department-form-title" className="text-base font-bold text-foreground">{editingDepartmentId ? uiCopy("تعديل القسم") : uiCopy("إضافة قسم")}</h3>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div>
                <Label htmlFor="hr-people-department-name">{uiCopy("اسم القسم *")}</Label>
                <Input id="hr-people-department-name" value={departmentDraft.name} onChange={(event) => setDepartmentDraft((draft) => ({ ...draft, name: event.target.value }))} placeholder={uiCopy("مثال: المبيعات")} className="mt-1 h-11 rounded-[8px]" />
              </div>
              <div>
                <Label htmlFor="hr-people-department-description">{uiCopy("الوصف")}</Label>
                <Textarea id="hr-people-department-description" value={departmentDraft.description} onChange={(event) => setDepartmentDraft((draft) => ({ ...draft, description: event.target.value }))} placeholder={uiCopy("وصف مختصر للقسم")} rows={2} className="mt-1 rounded-[8px]" />
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" className="counter-action-primary hr-people-task-action h-11 rounded-[8px]" onClick={submitDepartment} disabled={createDepartment.isPending || updateDepartment.isPending}>
                {(createDepartment.isPending || updateDepartment.isPending) ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
                {editingDepartmentId ? uiCopy("حفظ القسم") : uiCopy("إضافة القسم")}
              </Button>
              {editingDepartmentId ? <Button type="button" variant="outline" className="hr-people-task-action h-11 rounded-[8px]" onClick={() => { if (permitDepartmentExit()) resetDepartmentDraft(); }}>{uiCopy("إلغاء التعديل")}</Button> : null}
            </div>
          </section>
        ) : null}
        {departmentsQuery.isLoading || departmentsQuery.isFetching ? <OperationalQueryState kind="loading" title={uiCopy("جارٍ تحميل الهيكل")} /> : departmentsQuery.isError ? (
          <OperationalQueryState kind="error" title={uiCopy("تعذر تحميل الهيكل")} description={uiCopy("لم تُعرض أقسام أو أعداد بديلة.")} onRetry={() => { void departmentsQuery.refetch(); }} />
        ) : departments.length === 0 ? (
          <section className="hr-people-empty counter-panel rounded-[8px] p-8 text-center"><Building2 className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" /><p className="mt-3 text-sm text-muted-foreground">{uiCopy("لا توجد أقسام مسجلة بعد.")}</p></section>
        ) : (
          <div className="counter-table-wrap hr-people-departments-table milon-v8-scroll rounded-[12px] border border-[var(--counter-grid)]" tabIndex={0} role="region" aria-label={text("جدول الأقسام", "Departments table")}>
            <table className="w-full min-w-[620px] text-sm">
              <thead className="bg-[var(--counter-bar)] text-muted-foreground"><tr><th scope="col" className="px-4 py-3 text-start font-medium">{uiCopy("القسم")}</th><th scope="col" className="px-4 py-3 text-start font-medium">{uiCopy("الوصف")}</th><th scope="col" className="px-4 py-3 text-start font-medium">{uiCopy("الموظفون")}</th>{canManageEmployees ? <th scope="col" className="px-4 py-3 text-end font-medium">{uiCopy("الإجراءات")}</th> : null}</tr></thead>
              <tbody>{departments.map((department) => <tr key={department.id} className="border-t border-[var(--counter-grid)]"><td className="px-4 py-4 font-semibold text-foreground">{department.name}</td><td className="px-4 py-4 text-muted-foreground">{department.description || "—"}</td><td className="counter-num px-4 py-4 text-foreground">{department.employeeCount}</td>{canManageEmployees ? <td className="px-4 py-3"><div className="flex justify-end gap-2"><Button type="button" variant="outline" className="hr-people-row-action h-11 rounded-[8px]" onClick={() => { if (!permitDepartmentExit()) return; const next = { name: department.name, description: department.description || "" }; departmentBaseline.current = next; setEditingDepartmentId(department.id); setDepartmentDraft(next); }}><Edit3 className="h-4 w-4" aria-hidden="true" />{uiCopy("تعديل")}</Button><Button type="button" variant="outline" className="hr-people-row-action h-11 rounded-[8px] border-[var(--pearl-hr-line)] text-[var(--pearl-hr-danger)]" onClick={(event) => { archiveOpener.current = event.currentTarget; setArchiveDepartmentId(department.id); }}><Trash2 className="h-4 w-4" aria-hidden="true" />{uiCopy("أرشفة")}</Button></div></td> : null}</tr>)}</tbody>
            </table>
          </div>
        )}
        <Dialog open={Boolean(archiveDepartmentId)} onOpenChange={(open) => { if (!open) setArchiveDepartmentId(null); }}>
          <DialogContent dir={isRtl ? "rtl" : "ltr"} className="pearl-hr-dialog rounded-[8px]" onOpenAutoFocus={(event) => { event.preventDefault(); focusPeopleElement(archiveDepartmentTitle.current, "start"); }} onCloseAutoFocus={(event) => restoreDialogFocus(event, archiveOpener.current)} onFocusCapture={revealDialogFocus}>
            <DialogHeader><DialogTitle ref={archiveDepartmentTitle} tabIndex={-1} className="focus:outline focus:outline-2 focus:outline-offset-4 focus:outline-primary">{text("أرشفة القسم", "Archive department")}</DialogTitle></DialogHeader>
            <p className="text-sm leading-6 text-muted-foreground">{text("لا يمكن أرشفة قسم يحتوي على موظفين، ويتحقق الخادم من هذا الشرط قبل التنفيذ.", "A department with employees cannot be archived. The server verifies this condition before proceeding.")}</p>
            <DialogFooter className="flex-col sm:flex-row"><Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => setArchiveDepartmentId(null)}>{text("إلغاء", "Cancel")}</Button><Button type="button" variant="destructive" className="h-11 rounded-[8px]" disabled={archiveDepartment.isPending} onClick={() => archiveDepartmentId && archiveDepartment.mutate({ id: archiveDepartmentId })}>{archiveDepartment.isPending ? text("جارٍ الأرشفة...", "Archiving…") : text("أرشفة القسم", "Archive department")}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </section>
    );
  }

  if (task === "performance") {
    return (
      <section className="hr-workspace-task hr-people-workspace space-y-5" aria-labelledby="hr-people-performance-title">
        <TaskHeading
          headingRef={taskHeadingRef}
          icon={BarChart3}
          id="hr-people-performance-title"
          title={uiCopy("أدلة الأداء التشغيلي")}
          subtitle={uiCopy("قراءة أدلة المبيعات والصيانة والقاصة واليومية والحضور المتاحة حالياً؛ ليست تقييماً جديداً أو درجة للموظف.")}
          actions={<Button type="button" variant="outline" className="hr-people-task-action h-11 rounded-[8px]" onClick={() => setTask("directory")}><ChevronRight className="h-4 w-4" aria-hidden="true" />{uiCopy("إغلاق المهمة")}</Button>}
        />
        <section className="hr-people-performance-period rounded-[8px] border border-[var(--counter-grid)] bg-card p-4" aria-labelledby="hr-people-performance-period-title">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div><h3 id="hr-people-performance-period-title" className="font-bold text-foreground">{uiCopy("فترة الأدلة")}</h3><p className="mt-1 text-sm text-muted-foreground">{uiCopy("تعديل الفترة مسودة محلية؛ لا يعاد طلب الأدلة حتى الضغط على «تطبيق الفترة».")}</p></div>
            <div className="grid gap-2 sm:grid-cols-3">
              <div><Label htmlFor="hr-people-performance-from">{uiCopy("من")}</Label><Input id="hr-people-performance-from" type="date" value={performanceDraft.dateFrom} onChange={(event) => setPerformanceDraft((draft) => ({ ...draft, dateFrom: event.target.value }))} className="mt-1 h-11 rounded-[8px]" /></div>
              <div><Label htmlFor="hr-people-performance-to">{uiCopy("إلى")}</Label><Input id="hr-people-performance-to" type="date" value={performanceDraft.dateTo} onChange={(event) => setPerformanceDraft((draft) => ({ ...draft, dateTo: event.target.value }))} className="mt-1 h-11 rounded-[8px]" /></div>
              <Button type="button" className="counter-action-primary hr-people-task-action mt-auto h-11 rounded-[8px]" onClick={() => { setAppliedPerformancePeriod({ ...performanceDraft }); setPerformanceApplied(true); }}>{uiCopy("تطبيق الفترة")}</Button>
            </div>
          </div>
        </section>
        {!performanceApplied ? <div className="milon-v8-state counter-panel rounded-[12px] p-5" role="status">{text("اختر فترة ثم اضغط تطبيق الفترة لقراءة أدلة الأداء.", "Choose a period and apply it to read performance evidence.")}</div> : performanceQuery.isLoading || performanceQuery.isFetching ? <OperationalQueryState kind="loading" title={uiCopy("جارٍ تحميل أدلة الأداء")} /> : performanceQuery.isError ? (
          <OperationalQueryState kind="error" title={uiCopy("تعذر تحميل أدلة الأداء")} description={uiCopy("لم تُعرض أصفار أو مؤشرات بديلة.")} onRetry={() => { void performanceQuery.refetch(); }} />
        ) : performanceRows.length === 0 ? (
          <section className="hr-people-empty counter-panel rounded-[8px] p-8 text-center"><BarChart3 className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" /><p className="mt-3 text-sm text-muted-foreground">{uiCopy("لا توجد أدلة أداء ضمن الفترة المطبقة.")}</p></section>
        ) : <PerformanceEvidence rows={performanceRows} />}
        <p className="hr-people-evidence-note flex items-start gap-2 text-xs leading-5 text-muted-foreground"><BriefcaseBusiness className="mt-0.5 h-4 w-4 shrink-0 text-[var(--pearl-hr-ink)]" aria-hidden="true" />{uiCopy("تُستبعد المبيعات الملغاة، ويُحفظ الربط فقط حين يكون حساب الموظف مرتبطاً بملف HR من المتجر نفسه.")}</p>
      </section>
    );
  }

  return (
    <section className="hr-workspace-task hr-people-workspace space-y-5" aria-labelledby="hr-people-directory-title" data-launcher-page-pending={employeesQuery.isLoading || undefined} onClickCapture={(event) => { if (event.target instanceof Element) { const launcher = event.target.closest<HTMLButtonElement>("[data-hr-people-launcher]"); if (launcher) directoryLauncher.current = launcher.dataset.hrPeopleLauncher || null; } }}>
      <TaskHeading
        headingRef={taskHeadingRef}
        icon={Users}
        id="hr-people-directory-title"
        title={text("دليل الموظفين", "Employee directory")}
        subtitle={text("ابحث في ملفات الموظفين وافتح الملف للتفاصيل. لا يجلب هذا الدليل إحصاءات عامة أو حضوراً أو رواتب.", "Search employee records and open a record for details. This directory does not request overall metrics, attendance or salaries.")}
        actions={<>
          {canManageEmployees ? <Button type="button" data-hr-people-launcher="create" className="counter-action-primary hr-people-task-action h-11 rounded-[8px]" onClick={() => { const next = emptyEmployeeDraft(); employeeBaseline.current = JSON.stringify(next); setEmployeeDraft(next); setEmployeeDraftDirty(false); setSalaryDraftEdited(false); setTask("create"); }}><Plus className="h-4 w-4" aria-hidden="true" />{text("إضافة موظف", "Add employee")}</Button> : null}
          {secondaryTaskAction(text("إدارة الهيكل", "Manage structure"), Building2, "departments")}
          {secondaryTaskAction(text("أدلة الأداء", "Performance evidence"), BarChart3, "performance")}
          <HRPeopleAccountAccess grantsReady={accountGrantsReady}>{() => <Button type="button" data-hr-people-launcher="accounts" variant="outline" className="counter-action-secondary hr-people-task-action h-11 rounded-[8px]" onClick={() => openAccounts()}><ShieldCheck className="h-4 w-4" aria-hidden="true" />{text("حسابات الموظفين", "Staff accounts")}</Button>}</HRPeopleAccountAccess>
        </>}
      />
      <CounterToolbar label={text("مرشحات دليل الموظفين", "Employee directory filters")} className="hr-people-directory-filters milon-v8-toolbar flex-col gap-3 rounded-[8px] border border-[var(--counter-grid)] bg-card p-3 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-md"><Label htmlFor="hr-people-search" className="sr-only">{text("البحث في دليل الموظفين", "Search employee directory")}</Label><Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" /><Input id="hr-people-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={text("ابحث بالاسم أو الهاتف أو المنصب", "Search by name, phone or position")} className="h-12 rounded-[10px] ps-9 text-base" /></div>
        <Select value={statusFilter} onValueChange={(value) => setStatusFilter(value as StatusFilter)}><SelectTrigger className="h-12 w-full rounded-[10px] text-base sm:w-44" aria-label={text("حالة الخدمة", "Service status")}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="active">{text("النشطون", "Active")}</SelectItem><SelectItem value="inactive">{text("غير النشطين", "Inactive")}</SelectItem><SelectItem value="terminated">{text("منتهية خدماتهم", "Terminated")}</SelectItem><SelectItem value="all">{text("كل الحالات", "All statuses")}</SelectItem></SelectContent></Select>
      </CounterToolbar>
      {employeesQuery.isLoading || employeesQuery.isFetching ? <OperationalQueryState kind="loading" title={text("جارٍ تحميل دليل الموظفين", "Loading employee directory")} /> : employeesQuery.isError ? (
        <OperationalQueryState kind="error" title={text("تعذر تحميل دليل الموظفين", "Unable to load employee directory")} description={text("لم تُعرض سجلات أو أرقام بديلة.", "No substitute records or figures are displayed.")} onRetry={() => { void employeesQuery.refetch(); }} />
      ) : filteredEmployees.length === 0 ? (
        <section className="hr-people-empty counter-panel rounded-[8px] p-8 text-center"><Users className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" /><p className="mt-3 text-sm text-muted-foreground">{text("لا توجد ملفات موظفين مطابقة للمرشح الحالي.", "No employee records match the current filter.")}</p></section>
      ) : (
        <div className="counter-table-wrap hr-people-directory-table milon-v8-scroll rounded-[12px] border border-[var(--counter-grid)]" tabIndex={0} role="region" aria-label={text("جدول دليل الموظفين", "Employee directory table")}>
          <table className="w-full min-w-[720px] text-base">
            <thead className="bg-[var(--counter-bar)] text-muted-foreground"><tr><th scope="col" className="px-4 py-3 text-start font-medium">{text("الموظف", "Employee")}</th><th scope="col" className="px-4 py-3 text-start font-medium">{text("المنصب", "Position")}</th><th scope="col" className="px-4 py-3 text-start font-medium">{text("القسم", "Department")}</th><th scope="col" className="px-4 py-3 text-start font-medium">{text("الخدمة", "Service")}</th><th scope="col" className="px-4 py-3 text-start font-medium">{text("التعيين", "Hire date")}</th><th scope="col" className="px-4 py-3 text-end font-medium">{text("الملف", "Record")}</th></tr></thead>
            <tbody>{filteredEmployees.map((employee) => <tr key={employee.id} className="border-t border-[var(--counter-grid)] transition-colors hover:bg-[var(--counter-bar)]"><td className="px-4 py-4"><p className="break-words font-semibold text-foreground" dir="auto">{employee.name}</p><p className="mt-1 text-xs text-muted-foreground" dir="ltr">{employee.phone || "—"}</p></td><td className="px-4 py-4 text-muted-foreground">{employee.jobTitle || text("غير محدد", "Unspecified")}</td><td className="px-4 py-4 text-muted-foreground">{employee.departmentId ? text("قسم مُعيّن", "Assigned department") : "—"}</td><td className="px-4 py-4"><Badge className={`rounded-[8px] ${statusClass(employee.status)}`}>{text(statusLabels[employee.status] || employee.status, ({ active: "Active", inactive: "Inactive", terminated: "Terminated" } as Record<string, string>)[employee.status] || employee.status)}</Badge></td><td className="px-4 py-4 text-muted-foreground" dir="ltr">{employee.hireDate}</td><td className="px-4 py-3 text-end"><Button type="button" data-hr-people-launcher={`employee:${employee.id}`} variant="outline" className="hr-people-row-action h-11 rounded-[8px]" onClick={() => openProfile(employee.id)}><UserRound className="h-4 w-4" aria-hidden="true" />{text("فتح الملف", "Open record")}</Button></td></tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function EmployeeForm({
  draft,
  onChange,
  onDirty,
  onSalaryEdited,
  departments,
  departmentsLoading,
  includeSalary,
  salaryEditable = false,
}: {
  draft: EmployeeDraft;
  onChange: Dispatch<SetStateAction<EmployeeDraft>>;
  onDirty: () => void;
  onSalaryEdited?: () => void;
  departments: any[];
  departmentsLoading: boolean;
  includeSalary: boolean;
  salaryEditable?: boolean;
}) {
  const { text } = useWorkspaceLanguage();
  const set = <K extends keyof EmployeeDraft>(field: K, value: EmployeeDraft[K]) => {
    onDirty();
    onChange((current) => ({ ...current, [field]: value }));
  };
  return (
    <div className="hr-workspace-form hr-people-employee-form grid gap-4 md:grid-cols-2">
      <section className="rounded-[12px] border border-[var(--counter-grid)] bg-card p-4 md:col-span-2"><h3 className="text-base font-bold text-foreground">{text("بيانات العمل", "Employment details")}</h3><div className="mt-4 grid gap-4 md:grid-cols-2"><div className="md:col-span-2"><Label htmlFor="hr-people-name">{text("الاسم الكامل *", "Full name *")}</Label><Input id="hr-people-name" value={draft.name} onChange={(event) => set("name", event.target.value)} placeholder={text("أدخل اسم الموظف", "Enter employee name")} className="mt-1 h-12 text-base rounded-[12px]" /></div><div><Label htmlFor="hr-people-phone">{text("رقم الهاتف", "Phone number")}</Label><Input id="hr-people-phone" value={draft.phone} onChange={(event) => set("phone", event.target.value)} dir="ltr" className="mt-1 h-12 text-base rounded-[12px]" /></div><div><Label htmlFor="hr-people-email">{text("البريد الإلكتروني", "Email")}</Label><Input id="hr-people-email" type="email" value={draft.email} onChange={(event) => set("email", event.target.value)} dir="ltr" className="mt-1 h-12 text-base rounded-[12px]" /></div><div><Label htmlFor="hr-people-department">{text("القسم", "Department")}</Label><Select value={draft.departmentId || "none"} onValueChange={(value) => set("departmentId", value === "none" ? "" : value)}><SelectTrigger id="hr-people-department" className="mt-1 h-12 text-base w-full rounded-[12px]"><SelectValue placeholder={departmentsLoading ? text("جارٍ تحميل الأقسام", "Loading departments") : text("اختر القسم", "Choose department")} /></SelectTrigger><SelectContent><SelectItem value="none">{text("دون قسم", "No department")}</SelectItem>{departments.map((department) => <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>)}</SelectContent></Select></div><div><Label htmlFor="hr-people-title">{text("المنصب الوظيفي", "Job title")}</Label><Input id="hr-people-title" value={draft.jobTitle} onChange={(event) => set("jobTitle", event.target.value)} className="mt-1 h-12 text-base rounded-[12px]" /></div><div><Label htmlFor="hr-people-employment">{text("نوع التوظيف", "Employment type")}</Label><Select value={draft.employmentType} onValueChange={(value) => set("employmentType", value as EmploymentType)}><SelectTrigger id="hr-people-employment" className="mt-1 h-12 text-base w-full rounded-[12px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="full_time">{text("دوام كامل", "Full-time")}</SelectItem><SelectItem value="part_time">{text("دوام جزئي", "Part-time")}</SelectItem><SelectItem value="contract">{text("عقد", "Contract")}</SelectItem></SelectContent></Select></div><div><Label htmlFor="hr-people-hire-date">{text("تاريخ التعيين *", "Hire date *")}</Label><Input id="hr-people-hire-date" type="date" value={draft.hireDate} onChange={(event) => set("hireDate", event.target.value)} className="mt-1 h-12 text-base rounded-[12px]" /></div></div></section>
      {includeSalary ? <section className="rounded-[12px] border border-[var(--counter-grid)] bg-card p-4 md:col-span-2"><h3 className="text-base font-bold text-foreground">{text("الراتب الأساسي الشهري", "Monthly base salary")}</h3><p className="mt-1 text-xs leading-5 text-muted-foreground">{text("المبلغ المتفق عليه قبل الخصومات؛ يبقى ضمن ملف الموظف ولا يظهر في الدليل.", "Agreed amount before deductions. It stays in the employee record, not the directory.")}</p>{salaryEditable && (!draft.baseSalary || !draft.salaryCurrency) ? <p className="mt-2 text-xs leading-5 text-muted-foreground">{text("لا تتوفر بيانات راتب مكتملة في المصدر. لا يلزم تصحيحها لحفظ بقية الملف؛ عند تعديل الراتب أدخل المبلغ واختر العملة.", "Complete salary data is unavailable. Other record changes can still be saved; to edit salary, enter the amount and select a currency.")}</p> : null}<div className="mt-4 grid gap-4 md:grid-cols-2"><div><Label htmlFor="hr-people-base-salary">{text("المبلغ", "Amount")}</Label><Input id="hr-people-base-salary" type="text" inputMode="numeric" dir="ltr" value={draft.baseSalary} onChange={(event) => { set("baseSalary", event.target.value); onSalaryEdited?.(); }} disabled={!salaryEditable} placeholder={salaryEditable && !draft.baseSalary ? text("غير متوفر", "Unavailable") : undefined} className="counter-num mt-1 h-12 text-base rounded-[12px]" /></div><div><Label htmlFor="hr-people-salary-currency">{text("العملة", "Currency")}</Label><Select value={draft.salaryCurrency} onValueChange={(value) => { set("salaryCurrency", value as SalaryCurrency); onSalaryEdited?.(); }} disabled={!salaryEditable}><SelectTrigger id="hr-people-salary-currency" className="mt-1 h-12 text-base w-full rounded-[12px]"><SelectValue placeholder={text("اختر العملة", "Choose currency")} /></SelectTrigger><SelectContent><SelectItem value="IQD">{text("دينار عراقي (IQD)", "Iraqi dinar (IQD)")}</SelectItem><SelectItem value="USD">{text("دولار أمريكي (USD)", "US dollar (USD)")}</SelectItem></SelectContent></Select></div></div></section> : null}
      <section className="rounded-[12px] border border-[var(--counter-grid)] bg-card p-4"><h3 className="text-base font-bold text-foreground">{text("بيانات شخصية", "Personal details")}</h3><div className="mt-4 grid gap-4"><div><Label htmlFor="hr-people-birth-date">{text("تاريخ الميلاد", "Date of birth")}</Label><Input id="hr-people-birth-date" type="date" value={draft.dateOfBirth} onChange={(event) => set("dateOfBirth", event.target.value)} className="mt-1 h-12 text-base rounded-[12px]" /></div><div><Label htmlFor="hr-people-gender">{text("الجنس", "Gender")}</Label><Select value={draft.gender || "none"} onValueChange={(value) => set("gender", value === "none" ? "" : value as "male" | "female")}><SelectTrigger id="hr-people-gender" className="mt-1 h-12 text-base w-full rounded-[12px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">{text("غير محدد", "Unspecified")}</SelectItem><SelectItem value="male">{text("ذكر", "Male")}</SelectItem><SelectItem value="female">{text("أنثى", "Female")}</SelectItem></SelectContent></Select></div><div><Label htmlFor="hr-people-national-id">{text("رقم الهوية الوطنية", "National ID")}</Label><Input id="hr-people-national-id" value={draft.nationalId} onChange={(event) => set("nationalId", event.target.value)} className="mt-1 h-12 text-base rounded-[12px]" /></div><div><Label htmlFor="hr-people-address">{text("العنوان", "Address")}</Label><Textarea id="hr-people-address" value={draft.address} onChange={(event) => set("address", event.target.value)} rows={2} className="mt-1 rounded-[12px]" /></div></div></section>
      <section className="rounded-[12px] border border-[var(--counter-grid)] bg-card p-4"><h3 className="text-base font-bold text-foreground">{text("جهة اتصال الطوارئ", "Emergency contact")}</h3><div className="mt-4 grid gap-4"><div><Label htmlFor="hr-people-emergency-name">{text("الاسم", "Name")}</Label><Input id="hr-people-emergency-name" value={draft.emergencyContactName} onChange={(event) => set("emergencyContactName", event.target.value)} className="mt-1 h-12 text-base rounded-[12px]" /></div><div><Label htmlFor="hr-people-emergency-phone">{text("رقم الهاتف", "Phone number")}</Label><Input id="hr-people-emergency-phone" value={draft.emergencyContactPhone} onChange={(event) => set("emergencyContactPhone", event.target.value)} dir="ltr" className="mt-1 h-12 text-base rounded-[12px]" /></div><div><Label htmlFor="hr-people-emergency-relation">{text("صلة القرابة", "Relationship")}</Label><Input id="hr-people-emergency-relation" value={draft.emergencyContactRelation} onChange={(event) => set("emergencyContactRelation", event.target.value)} className="mt-1 h-12 text-base rounded-[12px]" /></div><div><Label htmlFor="hr-people-notes">{text("ملاحظات", "Notes")}</Label><Textarea id="hr-people-notes" value={draft.notes} onChange={(event) => set("notes", event.target.value)} rows={2} className="mt-1 rounded-[12px]" /></div></div></section>
    </div>
  );
}

function PerformanceEvidence({ rows }: { rows: any[] }) {
  const { text } = useWorkspaceLanguage();
  const money = (value: number) => <bdi dir="ltr" className="counter-num milon-v8-number">{value.toLocaleString("en-US")} IQD</bdi>;
  const maintenance = (row: any) => <>
    <p>{text("استلام", "Received")}: {row.maintenance.received} · {text("بدء", "Started")}: {row.maintenance.inProgress}</p>
    <p>{text("إكمال", "Completed")}: {row.maintenance.completed} · {text("تسليم", "Delivered")}: {row.maintenance.delivered}</p>
    <p>{text("قيمة الصيانة", "Maintenance charges")}: {money(row.maintenance.chargeAmount)}</p>
  </>;
  const cash = (row: any) => <>
    <p>{text("الحركات", "Transactions")}: <bdi className="counter-num">{row.cash.transactions}</bdi></p>
    <p>{text("داخل", "Cash in")}: {money(row.cash.cashInIQD)}</p>
    <p>{text("خارج", "Cash out")}: {money(row.cash.cashOutIQD)}</p>
  </>;
  const link = (row: any) => row.linkedAccount
    ? <span className="counter-status milon-v8-status--success inline-flex items-center gap-1 rounded-[10px] bg-[var(--pearl-hr-success-soft)] px-2 py-1 text-[var(--pearl-hr-success)]"><Link2 className="h-4 w-4" aria-hidden="true" />{text("مرتبط", "Linked")}</span>
    : <span className="text-muted-foreground">{text("بلا حساب", "No linked account")}</span>;
  return <>
    <div className="counter-table-wrap hr-people-performance-table milon-v8-scroll hidden rounded-[12px] border border-[var(--counter-grid)] md:block" tabIndex={0} role="region" aria-label={text("جدول أدلة الأداء التشغيلي", "Operational performance evidence table")}>
      <table className="w-full min-w-[1120px] text-base">
        <caption className="sr-only">{text("أدلة الفترة المطبقة؛ ليست درجة تقييم للموظف", "Evidence for the applied period, not an employee rating")}</caption>
        <thead className="bg-[var(--counter-bar)] text-muted-foreground"><tr>{[
          text("الموظف", "Employee"), text("الربط", "Account link"), text("المبيعات", "Sales"), text("قيمة المبيعات", "Sales value"), text("الصيانة", "Maintenance"), text("القاصة", "Cash register"), text("اليومية", "Journal"), text("الحضور", "Attendance"), text("التأخر / الغياب", "Late / absent"),
        ].map(label => <th key={label} scope="col" className="px-4 py-3 text-start font-medium">{label}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.employeeId} className="border-t border-[var(--counter-grid)]">
          <td className="px-4 py-4"><p className="font-semibold text-foreground" dir="auto">{row.employeeName}</p><p className="mt-1 text-sm text-muted-foreground" dir="auto">{row.jobTitle}</p></td>
          <td className="px-4 py-4">{link(row)}</td><td className="counter-num px-4 py-4">{row.sales.count}</td><td className="px-4 py-4">{money(row.sales.totalDinar)}</td>
          <td className="px-4 py-4 text-sm leading-6 text-muted-foreground">{maintenance(row)}</td><td className="px-4 py-4 text-sm leading-6">{cash(row)}</td>
          <td className="counter-num px-4 py-4">{row.journal.entries}</td><td className="counter-num px-4 py-4 text-[var(--pearl-hr-success)]">{row.attendance.present}</td><td className="px-4 py-4 text-muted-foreground">{row.attendance.late} {text("متأخر", "late")} · {row.attendance.absent} {text("غائب", "absent")}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="hr-people-performance-mobile space-y-3 md:hidden">{rows.map(row => <details key={row.employeeId} className="milon-v8-panel rounded-[12px] border border-[var(--counter-grid)] bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        <span className="min-w-0"><span className="block break-words font-bold text-foreground" dir="auto">{row.employeeName}</span><span className="mt-1 block text-sm text-muted-foreground" dir="auto">{row.jobTitle}</span></span>
        <span className="counter-num shrink-0 text-sm text-[var(--pearl-hr-success)]">{text("حضور", "Present")} {row.attendance.present}</span>
      </summary>
      <div className="grid gap-3 border-t border-[var(--counter-grid)] p-4 text-base">
        <div>{text("الربط", "Account link")}: {link(row)}</div>
        <p>{text("المبيعات", "Sales")}: <bdi className="counter-num">{row.sales.count}</bdi> · {money(row.sales.totalDinar)}</p>
        <section className="space-y-1"><h4 className="font-semibold">{text("الصيانة الخارجية", "External maintenance")}</h4>{maintenance(row)}</section>
        <section className="space-y-1"><h4 className="font-semibold">{text("القاصة", "Cash register")}</h4>{cash(row)}</section>
        <p>{text("اليومية", "Journal")}: <bdi className="counter-num">{row.journal.entries}</bdi></p>
        <p>{text("الحضور", "Attendance")}: <bdi className="counter-num text-[var(--pearl-hr-success)]">{row.attendance.present}</bdi> · {text("تأخر", "Late")} {row.attendance.late} · {text("غياب", "Absent")} {row.attendance.absent}</p>
      </div>
    </details>)}</div>
  </>;
}
