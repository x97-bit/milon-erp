import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
/*
 * Store staff accounts (إدارة حسابات الموظفين)
 * Lists and manages ONLY the regular employee accounts of the signed-in
 * store. Every caller role (store owner, or a platform account attached to
 * the store) gets the same store-scoped view; cross-store user administration
 * lives only in the super-admin panel.
 */

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { Link } from "wouter";
import {
  Users,
  Edit,
  Trash2,
  Shield,
  ShieldCheck,
  ShieldOff,
  LogOut,
  Eye,
  EyeOff,
  RefreshCw,
  UserPlus,
  Key,
  Activity,
  Clock,
  CheckCircle2,
  XCircle,
  Search,
  UserCog,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useSessionLogout } from "@/hooks/useSessionLogout";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-11-branch.css";
import { EmployeePermissionsDialog, EmployeePermissionsEditor } from "@/components/EmployeePermissionsDialog";
import { arabicPermissionCount } from "@/lib/employeePermissionsUi";
import {
  employeeEditableKeys, snapshotEmployeePermissions, type EmployeePermissionValues,
} from "@/config/employeePermissionCatalog";
import { RESTRICTED_EMPLOYEE_PERMISSIONS, type DelegableEmployeePermission } from "@shared/employeePermissions";
import { CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { MIN_PASSWORD_LENGTH } from "@shared/passwordPolicy";
import { StaffAccountsAccess, type StaffAccountsPrincipal } from "./hrStaffAccountsAccess";
import "./hrStaffAccountsPanel.css";

export interface HRStaffAccountsPanelProps { employeeId?: string }

/** A bounded workspace surface, never a standalone route. */
export default function HRStaffAccountsPanel({ employeeId }: HRStaffAccountsPanelProps) {
  return <StaffAccountsAccess>{(principal, sessionKey, isCurrent) =>
    <StaffAccountsContent key={`${sessionKey}:${employeeId === undefined ? "all" : `employee:${employeeId}`}`} employeeId={employeeId} principal={principal} isCurrent={isCurrent} />
  }</StaffAccountsAccess>;
}

interface UserFormData {
  username: string;
  password: string;
  displayName: string;
  employeeId: string;
}

type CreateAccountStep = "account" | "permissions";

/** Least-privilege starting point shown in the create dialog (same as the server default). */
const defaultNewEmployeePermissions = (): EmployeePermissionValues =>
  snapshotEmployeePermissions(RESTRICTED_EMPLOYEE_PERMISSIONS);

/** Only delegable keys are sent; the server rejects owner-only keys outright. */
function newEmployeePermissionsPayload(values: EmployeePermissionValues): Partial<Record<DelegableEmployeePermission, boolean>> {
  return Object.fromEntries(employeeEditableKeys.map(key => [key, values[key] === true])) as Partial<Record<DelegableEmployeePermission, boolean>>;
}

const attendancePresentation: Record<string, { label: string; labelEn: string; className: string }> = {
  present: { label: "حاضر", labelEn: "Present", className: "counter-status border border-[color:var(--counter-success)] bg-[color:var(--counter-bar)] text-[color:var(--counter-success)]" },
  late: { label: "متأخر", labelEn: "Late", className: "counter-status border border-[color:var(--branch-warning)] bg-[color:var(--counter-bar)] text-[color:var(--branch-warning)]" },
  absent: { label: "غائب", labelEn: "Absent", className: "counter-status border border-[color:var(--counter-danger)] bg-[color:var(--counter-bar)] text-[color:var(--counter-danger)]" },
  half_day: { label: "نصف دوام", labelEn: "Half day", className: "counter-status border border-border bg-muted text-foreground" },
  holiday: { label: "عطلة", labelEn: "Holiday", className: "counter-status border border-border bg-muted text-foreground" },
  day_off: { label: "راحة", labelEn: "Day off", className: "counter-status border border-border bg-muted text-foreground" },
};

function AttendanceBadge({ attendance }: { attendance: any }) {
  const { text } = useWorkspaceLanguage();
  const todayRecord = attendance?.today;
  const latestRecord = attendance?.latest;
  if (!todayRecord && !latestRecord) {
    return <Badge variant="outline" className="counter-status border-border text-muted-foreground">{text("لا يوجد تسجيل", "No record")}</Badge>;
  }
  if (!todayRecord) {
    return (
      <div className="space-y-1">
        <Badge variant="outline" className="counter-status border-border text-muted-foreground">{text("لا يوجد اليوم", "No record today")}</Badge>
        <p className="text-[0.75rem] text-muted-foreground" dir="ltr">{text("آخر تسجيل:", "Last record:")} {latestRecord.date}</p>
      </div>
    );
  }
  const presentation = attendancePresentation[todayRecord.status] || attendancePresentation.day_off;
  return (
    <div className="space-y-1">
      <Badge variant="outline" className={presentation.className}>{text(presentation.label, presentation.labelEn)}</Badge>
      <p className="text-[0.75rem] text-muted-foreground" dir="ltr">{todayRecord.date}</p>
    </div>
  );
}

function StaffAccountsContent({ employeeId, principal, isCurrent }: HRStaffAccountsPanelProps & { principal: StaffAccountsPrincipal; isCurrent: () => boolean }) {
  const uiCopy = useDisplayCopy();
  const profileMode = employeeId !== undefined;
  const utils = trpc.useUtils();
  const { logout } = useSessionLogout();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [showChangePasswordDialog, setShowChangePasswordDialog] = useState(false);
  const [showPermissionsDialog, setShowPermissionsDialog] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [accountFilter, setAccountFilter] = useState<"all" | "unlinked">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [passwordData, setPasswordData] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [formData, setFormData] = useState<UserFormData>({
    username: "",
    password: "",
    displayName: "",
    employeeId: "",
  });
  const [createStep, setCreateStep] = useState<CreateAccountStep>("account");
  const [newEmployeePermissions, setNewEmployeePermissions] = useState<EmployeePermissionValues>(defaultNewEmployeePermissions);
  // Capture the opening snapshot, not query data: a refetch must not reset or
  // silently redefine what the user has changed.
  const formBaseline = useRef<UserFormData>(formData);
  const [permissionDraftState, setPermissionDraftState] = useState({ dirty: false, pending: false });
  const onPermissionDraftStateChange = useCallback((next: { dirty: boolean; pending: boolean }) => {
    setPermissionDraftState(current => current.dirty === next.dirty && current.pending === next.pending ? current : next);
  }, []);

  // Query observers exist only after live server authorization. Always demand a
  // post-mount response: identity-independent query keys may contain old-store data.
  const usersQuery = trpc.users.list.useQuery(undefined, { refetchOnMount: "always", staleTime: 0 });
  const profilesQuery = trpc.users.availableEmployeeProfiles.useQuery(undefined, { refetchOnMount: "always", staleTime: 0 });
  const { isError, refetch } = usersQuery;
  const isLoading = usersQuery.isLoading || (!usersQuery.isFetchedAfterMount && !isError);
  const users = !isError && usersQuery.isFetchedAfterMount ? usersQuery.data?.filter(account =>
    account.role === "user" && account.storeId === principal.storeId && (!profileMode || account.employeeId === employeeId)
  ) : undefined;
  const isEmployeeProfilesError = profilesQuery.isError;
  const isLoadingEmployeeProfiles = profilesQuery.isLoading || (!profilesQuery.isFetchedAfterMount && !isEmployeeProfilesError);
  const isFetchingEmployeeProfiles = profilesQuery.isFetching;
  const refetchEmployeeProfiles = profilesQuery.refetch;
  const employeeProfiles = !isEmployeeProfilesError && profilesQuery.isFetchedAfterMount ? profilesQuery.data?.filter(profile => !profileMode || profile.id === employeeId) : undefined;
  const scopedProfile = profileMode ? employeeProfiles?.find(profile => profile.id === employeeId) : undefined;
  // Dialog targets are looked up by stable account ID in the CURRENT bounded data.
  const editingUser = users?.find(account => account.openId === editingAccountId);
  const canCreate = !isLoading && !isError && !isLoadingEmployeeProfiles && !isEmployeeProfilesError &&
    (!profileMode || Boolean(scopedProfile && !scopedProfile.linkedAccountId && !users?.length));
  const refreshAccountLinks = () => {
    // Both sides of the link must refresh after every successful account mutation.
    void utils.users.list.invalidate();
    void utils.users.availableEmployeeProfiles.invalidate();
    void utils.hr.employees.list.invalidate();
    void utils.permissions.get.invalidate();
  };
  const validTarget = (openId: string) => isCurrent() && users?.some(account => account.openId === openId);

  // A failed HR read is not an empty directory. Retry leaves the account draft intact.
  const employeeProfileFeedback = (id: string, creating: boolean) => (
    <div id={id} className="space-y-2 text-sm" aria-live="polite">
      {isLoadingEmployeeProfiles ? <p className="milon-v8-muted">{text("جاري تحميل ملفات الموظفين…", "Loading employee files…")}</p>
        : isEmployeeProfilesError ? (
          <div className="milon-v8-state milon-v8-status--danger space-y-2" role="alert">
            <p>{text("تعذّر تحميل ملفات الموارد البشرية. أعد المحاولة؛ بيانات الحساب المدخلة محفوظة هنا.", "Could not load HR files. Retry; your account draft is kept here.")}</p>
            <Button type="button" variant="outline" disabled={isFetchingEmployeeProfiles} onClick={() => void refetchEmployeeProfiles()}>
              {isFetchingEmployeeProfiles ? text("جاري إعادة المحاولة…", "Retrying…") : text("إعادة تحميل ملفات الموظفين", "Retry employee files")}
            </Button>
          </div>
        ) : employeeProfiles?.length === 0 ? (
          <p className="milon-v8-status--warning">{text("لا توجد ملفات موظفين نشطة قابلة للربط.", "No active employee files available to link.")} <Link href="/hr" onClick={guardAccountLink} className="font-semibold underline underline-offset-2">{text("أضف موظفاً في الموارد البشرية أولاً", "Add an employee in HR first")}</Link></p>
        ) : (
          <>
            {creating && employeeProfiles?.every((profile) => Boolean(profile.linkedAccountId)) && <p className="milon-v8-status--warning">{text("جميع الملفات النشطة مرتبطة بحسابات بالفعل؛ لا يوجد ملف غير مرتبط لإنشاء حساب جديد.", "All active files already have accounts; no unlinked file is available for a new account.")}</p>}
            <p className="milon-v8-muted">{text("كل ملف موظف يمكن ربطه بحساب دخول واحد فقط.", "Each employee file can link to only one sign-in account.")}</p>
          </>
        )}
    </div>
  );

  // Mutations
  const createMutation = trpc.users.create.useMutation({
    onSuccess: (data, variables) => {
      if (!isCurrent()) return;
      if (data.success) {
        const granted = variables.permissions ? Object.values(variables.permissions).filter(Boolean).length : 0;
        toast.success(text(uiCopy`تم إنشاء حساب الموظف مع ${granted} من ${employeeEditableKeys.length} صلاحية`, `Employee account created with ${granted} of ${employeeEditableKeys.length} permissions`));
        setShowAddDialog(false);
        resetForm();
        refreshAccountLinks();
      } else {
        // e.g. username already taken: return to the account step to fix it.
        setCreateStep("account");
        toast.error(data.message || text("فشل إنشاء المستخدم", "Could not create user"));
      }
    },
    onError: (error) => {
      toast.error(error.message || text("حدث خطأ أثناء إنشاء المستخدم", "Could not create user"));
    },
  });

  const updateMutation = trpc.users.update.useMutation({
    onSuccess: () => {
      if (!isCurrent()) return;
      toast.success(text("تم تحديث المستخدم بنجاح", "User updated successfully"));
      setShowEditDialog(false);
      setEditingAccountId(null);
      resetForm();
      refreshAccountLinks();
    },
    onError: () => {
      toast.error(text("حدث خطأ أثناء تحديث المستخدم", "Could not update user"));
    },
  });

  const deleteMutation = trpc.users.delete.useMutation({
    onSuccess: (data) => {
      if (!isCurrent()) return;
      if (data.success) {
        toast.success(text("تم حذف المستخدم بنجاح", "User deleted successfully"));
        refreshAccountLinks();
      } else {
        toast.error(data.message || text("فشل حذف المستخدم", "Could not delete user"));
      }
    },
    onError: () => {
      toast.error(text("حدث خطأ أثناء حذف المستخدم", "Could not delete user"));
    },
  });

  const toggleActiveMutation = trpc.users.toggleActive.useMutation({
    onSuccess: (data) => {
      if (!isCurrent()) return;
      if (data.success) {
        toast.success(data.isActive ? text("تم تفعيل المستخدم", "User enabled") : text("تم تعطيل المستخدم", "User disabled"));
        refreshAccountLinks();
      } else {
        toast.error(data.message || text("فشل تغيير حالة المستخدم", "Could not change account status"));
      }
    },
    onError: () => {
      toast.error(text("حدث خطأ أثناء تغيير حالة المستخدم", "Could not change account status"));
    },
  });

  const changePasswordMutation = trpc.users.changePassword.useMutation({
    onSuccess: (data) => {
      if (!isCurrent()) return;
      if (data.success) {
        toast.success(text("تم تغيير كلمة المرور بنجاح", "Password changed successfully"));
        setShowChangePasswordDialog(false);
        setPasswordData({ currentPassword: "", newPassword: "", confirmPassword: "" });
      } else {
        toast.error(data.message || text("فشل تغيير كلمة المرور", "Could not change password"));
      }
    },
    onError: () => {
      toast.error(text("حدث خطأ أثناء تغيير كلمة المرور", "Could not change password"));
    },
  });

  const handleChangePassword = () => {
    if (profileMode || !isCurrent()) return;
    if (!passwordData.currentPassword || !passwordData.newPassword || !passwordData.confirmPassword) {
      toast.error(text("يرجى ملء جميع الحقول", "Please fill all fields"));
      return;
    }
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      toast.error(text("كلمة المرور الجديدة غير متطابقة", "New passwords do not match"));
      return;
    }
    if (passwordData.newPassword.length < MIN_PASSWORD_LENGTH) {
      toast.error(text("كلمة المرور يجب أن تكون 8 أحرف على الأقل", "Password must be at least 8 characters"));
      return;
    }
    changePasswordMutation.mutate({
      currentPassword: passwordData.currentPassword,
      newPassword: passwordData.newPassword,
    });
  };

  const resetForm = () => {
    const blank = {
      username: "",
      password: "",
      displayName: "",
      employeeId: profileMode ? employeeId || "" : "",
    };
    formBaseline.current = blank;
    setFormData(blank);
    setShowPassword(false);
    setCreateStep("account");
    setNewEmployeePermissions(defaultNewEmployeePermissions());
  };

  const openCreateDialog = () => {
    // The edit dialog shares formData; never prefill a new account with another user's details.
    if (!canCreate || !isCurrent()) return;
    setEditingAccountId(null);
    resetForm();
    if (profileMode) {
      const initial = { username: "", password: "", displayName: scopedProfile?.name || "", employeeId: employeeId || "" };
      formBaseline.current = initial;
      setFormData(initial);
    }
    setShowAddDialog(true);
  };

  /** Step 1 checks; returns the normalised username when the account details are valid. */
  const validateAccountStep = (): string | null => {
    const username = formData.username.trim().toLowerCase();
    if (!username || !formData.password) {
      toast.error(text("يرجى ملء جميع الحقول المطلوبة", "Please fill all required fields"));
      return null;
    }
    if (!/^[a-zA-Z0-9_-]{3,30}$/.test(username)) {
      toast.error(text("اسم المستخدم يجب أن يكون 3–30 حرفاً إنجليزياً أو رقماً أو شرطة أو شرطة سفلية", "Username must be 3–30 English letters, digits, hyphens or underscores"));
      return null;
    }
    if (formData.password.length < MIN_PASSWORD_LENGTH) {
      toast.error(text("كلمة المرور يجب أن تكون 8 أحرف على الأقل", "Password must be at least 8 characters"));
      return null;
    }
    if (!isCurrent() || !canCreate || (profileMode && formData.employeeId !== employeeId) ||
        !employeeProfiles?.some(profile => profile.id === formData.employeeId && !profile.linkedAccountId)) {
      toast.error(text("اختر ملف موظف نشطاً وغير مرتبط من متجرك", "Select an active, unlinked employee file in this store"));
      return null;
    }
    if (!formData.employeeId) {
      toast.error(text("اختر ملف الموظف من الموارد البشرية أولاً", "Select an employee file in HR first"));
      return null;
    }
    return username;
  };

  // The store page creates employee accounts only (server rejects other roles).
  const isEmployeeAccount = true;
  const newAccountName = formData.displayName.trim() || formData.username.trim() || text("الموظف", "Employee");
  const newEmployeeEnabledCount = employeeEditableKeys.filter((key) => newEmployeePermissions[key]).length;
  const newEmployeePermissionCount = text(arabicPermissionCount(newEmployeeEnabledCount), `${newEmployeeEnabledCount} permissions`);

  const goToPermissionsStep = () => {
    if (validateAccountStep()) setCreateStep("permissions");
  };

  const handleCreate = () => {
    const username = validateAccountStep();
    if (!username) {
      setCreateStep("account");
      return;
    }
    createMutation.mutate({
      username,
      password: formData.password,
      displayName: formData.displayName || formData.username,
      role: "user",
      employeeId: formData.employeeId,
      permissions: newEmployeePermissionsPayload(newEmployeePermissions),
    });
  };

  const handleUpdate = () => {
    if (!editingUser || !validTarget(editingUser.openId) || (profileMode && formData.employeeId !== employeeId)) return;
    
    const updateData: any = {};
    if (formData.displayName && formData.displayName !== formBaseline.current.displayName) updateData.displayName = formData.displayName;
    if (formData.password) updateData.password = formData.password;
    const bindingChanged = formData.employeeId !== formBaseline.current.employeeId;
    if (bindingChanged && !formData.employeeId) {
      toast.error(text("لا يمكن فصل حساب الموظف عن ملفه", "The employee account cannot be detached from its file"));
      return;
    }
    // Legacy unlinked accounts accept explicit name/password edits without a
    // made-up HR ID. Only an explicitly selected valid replacement changes a link.
    if (bindingChanged) {
      const nextProfile = employeeProfiles?.find(profile => profile.id === formData.employeeId);
      if (!nextProfile || (nextProfile.linkedAccountId && nextProfile.linkedAccountId !== editingUser.openId)) {
        toast.error(text("اختر ملف موظف نشطاً وغير مرتبط من متجرك", "Select an active, unlinked employee file in this store"));
        return;
      }
      updateData.employeeId = formData.employeeId;
    }

    if (formData.password && formData.password.length < MIN_PASSWORD_LENGTH) {
      toast.error(text("كلمة المرور يجب أن تكون 8 أحرف على الأقل", "Password must be at least 8 characters"));
      return;
    }
    if (Object.keys(updateData).length === 0) return;
    if (!confirm(text(uiCopy`حفظ تغييرات حساب @${editingUser.username}؟`, `Save changes to account @${editingUser.username}?`)) || !validTarget(editingUser.openId)) return;
    updateMutation.mutate({
      openId: editingUser.openId,
      data: updateData,
    });
  };

  const handleLogout = () => {
    if (!window.dispatchEvent(new Event("milon:hr-before-account-leave", { cancelable: true }))) return;
    void logout();
    toast.success(text("تم تسجيل الخروج", "Signed out"));
  };

  const openEditDialog = (user: any) => {
    if (!validTarget(user.openId)) return;
    setEditingAccountId(user.openId);
    const initial = {
      username: user.username || "",
      password: "",
      displayName: user.displayName || "",
      employeeId: user.employeeId || "",
    };
    formBaseline.current = initial;
    setFormData(initial);
    setShowPassword(false);
    setShowEditDialog(true);
  };

  const openPermissionsDialog = (user: any) => {
    if (!validTarget(user.openId)) return;
    setEditingAccountId(user.openId);
    setShowPermissionsDialog(true);
  };


  // Filter users based on search
  const filteredUsers = users?.filter(user => accountFilter !== "unlinked" || !user.employeeId).filter(user =>
    user.username?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    user.displayName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    user.employeeProfile?.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    user.employeeProfile?.jobTitle?.toLowerCase().includes(searchQuery.toLowerCase())
  ) || [];

  // Stats
  const totalUsers = users?.length || 0;
  const activeUsers = users?.filter(u => u.isActive).length || 0;
  const unlinkedEmployees = users?.filter(u => u.role === "user" && !u.employeeId).length || 0;
  const summaryValue = (value: number) => isLoading ? text("جارٍ التحميل", "Loading") : isError ? text("غير متاح", "Unavailable") : value;
  // Each mutation owns one request at a time; lock conflicting row actions until it settles.
  const accountActionPending = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending || toggleActiveMutation.isPending;
  const formDirty = (Object.keys(formData) as (keyof UserFormData)[]).some(key => formData[key] !== formBaseline.current[key]);
  const createDirty = formDirty || employeeEditableKeys.some(key => newEmployeePermissions[key] !== defaultNewEmployeePermissions()[key]);
  const passwordDirty = Object.values(passwordData).some(Boolean);
  const hasAccountDraft = (showAddDialog && createDirty) || (showEditDialog && formDirty) ||
    (showChangePasswordDialog && passwordDirty) || (showPermissionsDialog && permissionDraftState.dirty);
  const accountLeavePending = accountActionPending || changePasswordMutation.isPending || permissionDraftState.pending;
  useWorkspaceLeaveGuard(hasAccountDraft || accountLeavePending, text("لديك تغييرات حساب لم تُحفظ. هل تريد تجاهلها والمغادرة؟", "You have unsaved account changes. Discard them and leave?"), accountLeavePending);
  const confirmDiscard = () => window.confirm(text("لديك تغييرات حساب لم تُحفظ. هل تريد تجاهلها والمغادرة؟", "You have unsaved account changes. Discard them and leave?"));

  useEffect(() => {
    const beforePendingClick = (event: globalThis.MouseEvent) => {
      if (!accountLeavePending || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self") || link.origin !== window.location.origin || link.getAttribute("aria-current") === "page") return;
      if (link.pathname === "/login" || link.pathname === "/agent/login") return;
      if (link.pathname === window.location.pathname && link.search === window.location.search) return;
      // Window capture precedes the shared document guard: saving is a hard
      // veto, not a choice to discard a draft or cancel the submitted operation.
      event.preventDefault();
      event.stopImmediatePropagation();
      toast.error(text("انتظر اكتمال حفظ تغييرات الحساب قبل المغادرة", "Wait for the account operation to finish before leaving"));
    };
    const beforeLeave = (event: Event) => {
      if (!event.cancelable || event.defaultPrevented) return;
      if (accountLeavePending) {
        event.preventDefault();
        toast.error(text("انتظر اكتمال حفظ تغييرات الحساب قبل المغادرة", "Wait for the account operation to finish before leaving"));
      } else if (hasAccountDraft && !confirmDiscard()) event.preventDefault();
    };
    const beforeHRLeave = (event: Event) => {
      // Intra-HR exits have one native account decision. Running operations
      // are hard vetoes and must never open the root discard dialog.
      if (!event.cancelable || event.defaultPrevented) return;
      if (!accountLeavePending && (!hasAccountDraft || confirmDiscard())) return;
      event.preventDefault();
      const detail = (event as CustomEvent).detail;
      if (detail) detail.handled = true;
      if (accountLeavePending) toast.error(text("انتظر اكتمال حفظ تغييرات الحساب قبل المغادرة", "Wait for the account operation to finish before leaving"));
    };
    window.addEventListener("milon:hr-before-account-leave", beforeLeave);
    window.addEventListener("milon:hr-before-navigation", beforeHRLeave);
    window.addEventListener("click", beforePendingClick, true);
    return () => {
      window.removeEventListener("milon:hr-before-account-leave", beforeLeave);
      window.removeEventListener("milon:hr-before-navigation", beforeHRLeave);
      window.removeEventListener("click", beforePendingClick, true);
    };
  }, [accountLeavePending, hasAccountDraft, text]);

  const guardAccountLink = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (accountLeavePending) event.preventDefault();
  };
  const closeCreateDialog = () => {
    if (createMutation.isPending || (createDirty && !confirmDiscard())) return;
    setShowAddDialog(false);
    resetForm();
  };
  const closeEditDialog = () => {
    if (updateMutation.isPending || (formDirty && !confirmDiscard())) return;
    setShowEditDialog(false);
    setEditingAccountId(null);
    resetForm();
  };
  const closePasswordDialog = () => {
    if (changePasswordMutation.isPending || (passwordDirty && !confirmDiscard())) return;
    setShowChangePasswordDialog(false);
    setPasswordData({ currentPassword: "", newPassword: "", confirmPassword: "" });
  };

  const renderAccountActions = (user: NonNullable<typeof users>[number]) => {
    const deleting = deleteMutation.isPending && deleteMutation.variables === user.openId;
    const toggling = toggleActiveMutation.isPending && toggleActiveMutation.variables === user.openId;
    const label = user.displayName || user.username;
    return <div className="hr-staff-account-actions" data-table-actions aria-busy={accountActionPending}>
      <Button variant="outline" onClick={() => openPermissionsDialog(user)} disabled={accountActionPending} className="hr-staff-permissions-action counter-action-secondary gap-1.5" aria-label={text(uiCopy`صلاحيات ${label}`, `Permissions for ${label}`)} title={text("تعديل صلاحيات الموظف", "Edit employee permissions")}><UserCog className="h-4 w-4" aria-hidden="true" />{text("الصلاحيات", "Permissions")}</Button>
      <Button variant="outline" size="icon" onClick={() => openEditDialog(user)} disabled={accountActionPending} className="counter-action-secondary h-11 w-11 shrink-0" aria-label={text(uiCopy`تعديل حساب ${label}`, `Edit account for ${label}`)} title={text("تعديل", "Edit")}><Edit className="h-4 w-4" aria-hidden="true" /></Button>
      <Button variant="outline" size="icon" disabled={accountActionPending} className="counter-action-secondary h-11 w-11 shrink-0" aria-label={text(uiCopy`${user.isActive ? "تعطيل" : "تفعيل"} حساب ${label}`, `${user.isActive ? "Disable" : "Enable"} account for ${label}`)} title={user.isActive ? text("تعطيل", "Disable") : text("تفعيل", "Enable")} onClick={() => {
        const openId = user.openId;
        if (!validTarget(openId)) return;
        if (confirm(text(uiCopy`${user.isActive ? "تعطيل" : "تفعيل"} حساب @${user.username}؟`, `${user.isActive ? "Disable" : "Enable"} account @${user.username}?`)) && validTarget(openId)) toggleActiveMutation.mutate(openId);
      }}>{user.isActive ? <ShieldOff className="h-4 w-4" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}</Button>
      <Button variant="outline" size="icon" disabled={accountActionPending} className="h-11 w-11 shrink-0 border-destructive text-destructive" aria-label={text(uiCopy`حذف حساب ${label}`, `Delete account for ${label}`)} title={text("حذف", "Delete")} onClick={() => {
        const openId = user.openId;
        if (!validTarget(openId)) return;
        if (confirm(text(uiCopy`حذف حساب @${user.username}؟ لا يُحذف ملف الموظف.`, `Delete account @${user.username}? The employee file will not be deleted.`)) && validTarget(openId)) deleteMutation.mutate(openId);
      }}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
      {(deleting || toggling) && <p className="milon-v8-muted w-full text-sm" role="status">{deleting ? text("جارٍ حذف الحساب…", "Deleting account…") : text("جارٍ تغيير حالة الحساب…", "Changing account status…")}</p>}
    </div>;
  };

  return (
    <section data-milon-page="Admin" data-hr-staff-accounts={profileMode ? "profile" : "all"} data-employee-id={employeeId} dir={isRtl ? "rtl" : "ltr"} className="hr-staff-accounts-panel pearl-branch-admin min-w-0 space-y-4">
      {!profileMode && <header className="hr-staff-account-header flex flex-wrap items-center justify-between gap-3">
        <h2 className="milon-v8-section-title text-xl font-semibold">{text("إدارة حسابات الموظفين", "Staff accounts")}</h2>
        <div className="hr-staff-own-actions flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setShowChangePasswordDialog(true)} className="counter-action-secondary gap-2"><Key className="h-4 w-4" aria-hidden="true" />{text("تغيير كلمة المرور", "Change password")}</Button>
          <Button variant="outline" onClick={handleLogout} className="gap-2 border-destructive text-destructive"><LogOut className="h-4 w-4" aria-hidden="true" />{text("خروج", "Sign out")}</Button>
        </div>
      </header>}
      {profileMode ? <CounterPanel title={text("حساب دخول الموظف", "Employee sign-in account")} className="hr-staff-account-profile milon-v8-panel">
        {isLoading ? <p role="status">{text("جارٍ تحميل الحساب…", "Loading account…")}</p> : isError ? <div role="alert"><p>{text("تعذّر تحميل الحساب. لا تُعرض بيانات محفوظة.", "Could not load the account. Cached data is not displayed.")}</p><Button variant="outline" onClick={() => void refetch()}>{text("إعادة المحاولة", "Retry")}</Button></div> : users?.length ? users.map(user => <article key={user.openId} data-account-id={user.openId} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><h3 className="font-semibold"><bdi>{user.displayName || user.username}</bdi></h3><p dir="ltr">@{user.username}</p></div><Badge variant="outline" className="counter-status">{user.isActive ? text("نشط", "Active") : text("معطل", "Disabled")}</Badge></div>
          <p className="text-sm text-muted-foreground">{text("مرتبط بهذا الملف فقط؛ الصلاحيات مستقلة عن المسمى الوظيفي.", "Linked to this employee file only; permissions are independent of job title.")}</p>
          {renderAccountActions(user)}
        </article>) : <div className="space-y-3" data-unlinked-profile><p>{text("لا يوجد حساب دخول مرتبط بهذا الموظف.", "No sign-in account is linked to this employee.")}</p>
          {employeeProfileFeedback("profile-account-help", true)}
          <Button onClick={openCreateDialog} disabled={!canCreate || accountActionPending} className="counter-action-primary gap-2"><UserPlus className="h-4 w-4" aria-hidden="true" />{text("إنشاء حساب لموظف", "Create an employee account")}</Button>
        </div>}
      </CounterPanel> : <>
        <p className="pearl-branch-scope-inline" data-store-account-scope>
          <ShieldCheck aria-hidden="true" />
          {text("حسابات هذا المتجر فقط. المسمى الوظيفي لا يمنح وصولاً؛ «مدير فرع» قالب صلاحيات لحساب موظف، ولا يحوّله إلى مالك أو مدير نظام.", "Accounts in this store only. A job title does not grant access; “Branch manager” is a permission template for an employee, not an owner or system-administrator role.")}
        </p>

        <section className="pearl-branch-account-summary milon-v8-panel" aria-busy={isLoading} aria-label={text("ملخص حسابات الموظفين", "Staff account summary")}>
          <div className="pearl-branch-account-stat">
            <Users className="h-5 w-5 text-[color:var(--counter-navy)]" aria-hidden="true" />
            <div className="min-w-0"><p className="text-sm text-muted-foreground">{text("إجمالي الحسابات", "Total accounts")}</p><p className="counter-num milon-v8-number text-xl font-extrabold">{summaryValue(totalUsers)}</p></div>
          </div>
          <div className="pearl-branch-account-stat">
            <CheckCircle2 className="h-5 w-5 text-[color:var(--counter-success)]" aria-hidden="true" />
            <div className="min-w-0"><p className="text-sm text-muted-foreground">{text("الحسابات النشطة", "Active accounts")}</p><p className="counter-num milon-v8-number text-xl font-extrabold">{summaryValue(activeUsers)}</p></div>
          </div>
          <div className="pearl-branch-account-stat">
            <Shield className="h-5 w-5 text-[color:var(--branch-warning)]" aria-hidden="true" />
            <div className="min-w-0"><p className="text-sm text-muted-foreground">{text("حسابات غير مرتبطة", "Unlinked accounts")}</p><p className="counter-num milon-v8-number text-xl font-extrabold">{summaryValue(unlinkedEmployees)}</p></div>
          </div>
          <div className="pearl-branch-account-stat">
            <Activity className="h-5 w-5 text-[color:var(--counter-danger)]" aria-hidden="true" />
            <div className="min-w-0"><p className="text-sm text-muted-foreground">{text("الحسابات المعطلة", "Disabled accounts")}</p><p className="counter-num milon-v8-number text-xl font-extrabold">{summaryValue(totalUsers - activeUsers)}</p></div>
          </div>
        </section>

        <section aria-labelledby="store-staff-heading">
          <CounterPanel
            title={<span id="store-staff-heading">{text("سجل حسابات الموظفين", "Staff account register")}</span>}
            className="milon-v8-panel"
            actions={
              <Button onClick={openCreateDialog} disabled={!canCreate || accountActionPending} className="counter-action-primary gap-2">
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                {text("إنشاء حساب لموظف", "Create an employee account")}
              </Button>
            }
          >
            <CounterToolbar label={text("أدوات قائمة حسابات الموظفين", "Staff account list tools")} className="milon-v8-toolbar justify-between">
              <p className="text-sm text-muted-foreground" role="status">{isLoading ? text("جاري تحميل الحسابات…", "Loading accounts…") : isError ? text("عدد الحسابات غير متاح حالياً", "Account count is currently unavailable") : text(uiCopy`${filteredUsers.length} من ${totalUsers} حساب · حسابات موظفي متجرك فقط`, `${filteredUsers.length} of ${totalUsers} accounts · Employee accounts in this store only`)}</p>
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
                <div className="pearl-branch-search min-w-0 flex-1 sm:w-72 sm:flex-none">
                  <Search className="pearl-branch-search-icon" aria-hidden="true" />
                  <Input
                    id="employee-accounts-search"
                    name="employeeAccountsSearch"
                    aria-label={text("البحث في حسابات الموظفين باسم المستخدم أو الاسم أو ملف الموظف أو الوظيفة", "Search staff accounts by username, name, employee file or job title")}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={text("اسم المستخدم أو الاسم أو الوظيفة…", "Username, name or job title…")}
                    className="w-full"
                  />
                </div>
                <label className="hr-staff-account-filter flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={accountFilter === "unlinked"} onChange={event => setAccountFilter(event.target.checked ? "unlinked" : "all")} />
                  {text("الحسابات غير المرتبطة فقط", "Unlinked accounts only")}
                </label>
                <Button
                  onClick={() => { void refetch(); }}
                  variant="outline"
                  size="icon"
                  className="counter-action-secondary h-11 w-11 shrink-0"
                  aria-label={text("تحديث قائمة حسابات الموظفين", "Refresh staff accounts")}
                  title={text("تحديث القائمة", "Refresh list")}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </CounterToolbar>

            <p className="milon-v8-muted mt-3 text-sm">{text("على الشاشات الضيقة، مرّر السجل أفقياً لعرض البيانات والإجراءات كلها.", "On narrow screens, scroll the register horizontally to see all details and actions.")}</p>
            <div className="counter-table-wrap milon-v8-scroll mt-2" role="region" tabIndex={0} aria-label={text("سجل حسابات الموظفين؛ مرّر أفقياً لعرض جميع الأعمدة", "Staff account register; scroll horizontally to view all columns")}>
              <Table>
                <TableCaption className="sr-only">{text("حسابات الدخول المرتبطة بموظفي هذا المتجر", "Sign-in accounts linked to employees in this store")}</TableCaption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead scope="col">{text("المستخدم", "User")}</TableHead>
                    <TableHead scope="col">{text("ملف الموظف", "Employee file")}</TableHead>
                    <TableHead scope="col">{text("الوظيفة والقسم", "Job title & department")}</TableHead>
                    <TableHead scope="col">{text("حضور اليوم", "Today’s attendance")}</TableHead>
                    <TableHead scope="col">{text("الحالة", "Status")}</TableHead>
                    <TableHead scope="col">{text("آخر دخول", "Last sign-in")}</TableHead>
                    <TableHead scope="col" className="pearl-branch-actions-heading">{text("الإجراءات", "Actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-4">
                        <div className="space-y-2" aria-label={text("جاري تحميل حسابات الموظفين", "Loading staff accounts")}>
                          {[...Array(5)].map((_, i) => (
                            <div key={i} className="h-11 animate-pulse bg-[color:var(--counter-bar)]" />
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : isError ? (
                    <TableRow>
                      <TableCell colSpan={7}>
                        <div className="pearl-branch-empty" role="alert">
                          <p>{text("تعذّر تحميل حسابات الموظفين. أعد المحاولة؛ لا تُعرض قائمة محفوظة عند الخطأ.", "Could not load staff accounts. Retry; a cached list is not shown on error.")}</p>
                          <Button type="button" variant="outline" onClick={() => void refetch()}>{text("إعادة المحاولة", "Retry")}</Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : filteredUsers.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-12 text-center">
                        <Users className="mx-auto mb-3 h-10 w-10 text-muted-foreground" aria-hidden="true" />
                        <p className="text-muted-foreground">{searchQuery.trim() ? text("لا يوجد حساب يطابق البحث.", "No account matches your search.") : text("لا توجد حسابات موظفين بعد", "No staff accounts yet")}</p>
                        {searchQuery.trim() ? <Button type="button" variant="outline" className="mt-4" onClick={() => setSearchQuery("")}>{text("مسح البحث", "Clear search")}</Button> : <Button asChild variant="outline" className="counter-action-secondary mt-4 gap-2">
                          <Link href="/hr" onClick={guardAccountLink}>
                            <UserPlus className="h-4 w-4" aria-hidden="true" />
                            {text("أضف موظفاً في الموارد البشرية أولاً", "Add an employee in HR first")}
                          </Link>
                        </Button>}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredUsers.map((user) => {
                      // Names are labels, never identity. Only a matching profile
                      // from the current store-scoped row can supply a profile link.
                      const employeeProfile = user.employeeId && user.employeeProfile?.id === user.employeeId ? user.employeeProfile : null;
                      return (
                      <TableRow key={user.openId} data-account-id={user.openId} className="hover:bg-[color:var(--counter-hover)]">
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <div className="relative shrink-0">
                              {(user as any).logoUrl ? (
                                <img
                                  src={(user as any).logoUrl}
                                  alt={user.displayName || text("المستخدم", "User")}
                                  className="h-10 w-10 border border-border object-cover"
                                />
                              ) : (
                                <div className="grid h-10 w-10 place-items-center border border-[color:var(--counter-line)] bg-[color:var(--counter-bar)]">
                                  <span className="font-semibold text-foreground">
                                    {(user.displayName || user.username || "U").charAt(0).toUpperCase()}
                                  </span>
                                </div>
                              )}

                            </div>
                            <div className="min-w-0 max-w-[13rem] whitespace-normal [overflow-wrap:anywhere]">
                              <p className="font-semibold text-foreground"><bdi>{user.displayName || user.username}</bdi></p>
                              <p className="text-sm text-muted-foreground" dir="ltr">@{user.username}</p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          {employeeProfile ? (
                            <Link href={`/hr?tab=people&task=profile&employeeId=${encodeURIComponent(user.employeeId!)}`} onClick={guardAccountLink} className="inline-flex max-w-[13rem] items-center gap-1.5 whitespace-normal font-medium text-[color:var(--counter-navy)] hover:underline [overflow-wrap:anywhere]">
                              <CheckCircle2 className="h-4 w-4 text-[color:var(--counter-success)]" aria-hidden="true" />
                              <bdi>{employeeProfile.name}</bdi>
                            </Link>
                          ) : (
                            <Badge variant="outline" className="counter-status border-[color:var(--branch-warning)] bg-[color:var(--counter-bar)] text-[color:var(--branch-warning)]">{user.employeeId ? text("الملف المرتبط غير متاح", "Linked file unavailable") : text("غير مرتبط", "Unlinked")}</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          {employeeProfile ? (
                            <div className="max-w-[13rem] space-y-0.5 whitespace-normal [overflow-wrap:anywhere]">
                              <p className="text-sm text-foreground" dir="auto">{employeeProfile.jobTitle || text("بدون مسمى وظيفي", "No job title")}</p>
                              <p className="text-sm text-muted-foreground" dir="auto">{employeeProfile.departmentName || text("بدون قسم", "No department")}</p>
                            </div>
                          ) : <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell>
                          {employeeProfile ? <AttendanceBadge attendance={user.attendance} /> : <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={user.isActive
                              ? "counter-status border border-[color:var(--counter-success)] bg-[color:var(--counter-bar)] text-[color:var(--counter-success)]"
                              : "counter-status border border-[color:var(--counter-danger)] bg-[color:var(--counter-bar)] text-[color:var(--counter-danger)]"}
                          >
                            {user.isActive ? (
                              <><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />{text("نشط", "Active")}</>
                            ) : (
                              <><XCircle className="h-3.5 w-3.5" aria-hidden="true" />{text("معطل", "Disabled")}</>
                            )}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2 text-muted-foreground">
                            <Clock className="h-4 w-4" aria-hidden="true" />
                            <span className="counter-num milon-v8-number text-sm" dir="ltr">
                              {user.lastLogin
                                ? new Date(user.lastLogin).toLocaleDateString(language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB")
                                : "-"}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          {renderAccountActions(user)}
                        </TableCell>
                      </TableRow>
                    ); })
                  )}
                </TableBody>
              </Table>
            </div>
          </CounterPanel>
        </section>
      </>}

      {/* Add User Dialog: employee accounts are created in two steps (sign-in details, then permissions). */}
      <Dialog open={showAddDialog} onOpenChange={(open) => { if (!open) closeCreateDialog(); }}>
        <DialogContent
          dir={isRtl ? "rtl" : "ltr"}
          data-create-account-step={isEmployeeAccount ? createStep : "account"}
          data-milon-page="Admin"
          className="hr-staff-account-dialog pearl-branch-dialog pearl-branch-create-dialog flex max-h-[92dvh] flex-col gap-0 overflow-hidden rounded-2xl border-border bg-card p-0 text-foreground sm:max-w-3xl"
        >
          <DialogHeader className="pearl-branch-dialog-header gap-3">
            <DialogTitle className="flex items-center gap-2 text-lg">
              <div className="grid h-8 w-8 place-items-center border border-[color:var(--counter-navy)] bg-[color:var(--counter-navy)] text-primary-foreground">
                {isEmployeeAccount && createStep === "permissions" ? <ShieldCheck className="h-4 w-4" aria-hidden="true" /> : <UserPlus className="h-4 w-4" aria-hidden="true" />}
              </div>
              {text("إنشاء حساب لموظف", "Create an employee account")}
            </DialogTitle>
            <DialogDescription className="text-right text-muted-foreground leading-6">
              {!isEmployeeAccount
                ? text("أدخل بيانات المستخدم الجديد", "Enter the new user’s details")
                : createStep === "account"
                  ? text("اختر ملف الموظف النشط وأنشئ بيانات الدخول، ثم حدّد صلاحياته في الخطوة التالية.", "Select an active employee file and create sign-in details, then choose permissions in the next step.")
                  : text(
                    uiCopy`حدّد ما يستطيع ${newAccountName} رؤيته أو تنفيذه. صلاحيات مدير المتجر ونسخ البيانات لا تُمنح للموظفين.`,
                    `Choose what ${newAccountName} can view or do. Store-owner and data-backup permissions cannot be granted to employees.`,
                  )}
            </DialogDescription>
            {isEmployeeAccount && (
              <ol aria-label={text("خطوات إنشاء حساب الموظف", "Employee account creation steps")} className="flex gap-2">
                {([
                  { id: "account", number: 1, title: text("بيانات الدخول", "Sign-in details") },
                  { id: "permissions", number: 2, title: text("الصلاحيات", "Permissions") },
                ] as const).map((step) => {
                  const current = createStep === step.id;
                  const done = step.id === "account" && createStep === "permissions";
                  return (
                    <li key={step.id} className="min-w-0 flex-1">
                      <button
                        type="button"
                        aria-current={current ? "step" : undefined}
                        disabled={createMutation.isPending}
                        onClick={() => (step.id === "account" ? setCreateStep("account") : goToPermissionsStep())}
                        className={`flex h-full min-h-11 w-full items-center gap-2 border px-3 py-2 max-sm:gap-1.5 max-sm:px-2 text-right text-sm leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                          current ? "border-primary bg-primary/10 text-foreground font-semibold" : "border-border bg-muted/40 text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span className={`grid h-6 w-6 max-sm:h-5 max-sm:w-5 shrink-0 place-items-center text-xs font-bold ${
                          current || done ? "bg-primary text-primary-foreground" : "bg-border text-muted-foreground"
                        }`}>
                          {done ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : step.number}
                        </span>
                        <span className="min-w-0" data-step-title>{step.title}</span>
                        {step.id === "permissions" && (
                          <span className="ms-auto shrink-0 text-xs font-normal text-muted-foreground max-sm:hidden" dir="ltr">
                            {newEmployeeEnabledCount}/{employeeEditableKeys.length}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </DialogHeader>

          {isEmployeeAccount && createStep === "permissions" ? (
            <EmployeePermissionsEditor
              value={newEmployeePermissions}
              onChange={setNewEmployeePermissions}
              disabled={createMutation.isPending}
              pendingNote={text("تُطبَّق عند إنشاء الحساب", "Applied when the account is created")}
            />
          ) : (
          <div className="milon-v8-dialog-body flex-1 overflow-y-auto min-h-0 px-5 py-4 space-y-4" data-create-account-fields>
            <div className="space-y-2">
              <Label htmlFor="new-employee-profile" className="text-muted-foreground">{text("ملف الموظف في الموارد البشرية *", "Employee file in HR *")}</Label>
              {profileMode ? <Input id="new-employee-profile" readOnly value={`${scopedProfile?.name || employeeId || ""} (${employeeId || ""})`} aria-label={text("ملف الموظف المحدد، غير قابل للتغيير", "Selected employee file, cannot be changed")} /> : <Select
                value={formData.employeeId || undefined}
                onValueChange={(employeeId) => {
                  const selectedProfile = employeeProfiles?.find((profile) => profile.id === employeeId);
                  setFormData((current) => ({ ...current, employeeId, displayName: current.displayName || selectedProfile?.name || "" }));
                }}
                disabled={isLoadingEmployeeProfiles || isEmployeeProfilesError || employeeProfiles?.length === 0}
              >
                <SelectTrigger id="new-employee-profile" aria-describedby="new-employee-profile-help" aria-label={text("ملف الموظف في الموارد البشرية", "Employee file in HR")} className="border-border bg-card text-foreground">
                  <SelectValue placeholder={isLoadingEmployeeProfiles ? text("جاري تحميل ملفات الموظفين...", "Loading employee files…") : text("اختر ملف الموظف", "Select employee file")} />
                </SelectTrigger>
                <SelectContent className="bg-card border-border">
                  {employeeProfiles?.map((profile) => (
                    <SelectItem key={profile.id} value={profile.id} disabled={Boolean(profile.linkedAccountId)} className="text-foreground hover:bg-accent">
                      {profile.name}{profile.jobTitle ? ` — ${profile.jobTitle}` : ""}{profile.departmentName ? ` / ${profile.departmentName}` : ""}{profile.linkedAccountId ? text(" (مرتبط بحساب)", " (already linked to an account)") : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>}
              {employeeProfileFeedback("new-employee-profile-help", true)}
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-account-username" className="text-muted-foreground">{text("اسم المستخدم *", "Username *")}</Label>
              <Input
                id="new-account-username"
                name="username"
                aria-describedby="new-account-username-help"
                value={formData.username}
                onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                placeholder={text("أدخل اسم المستخدم", "Enter username")}
                className="border-border bg-card text-foreground placeholder:text-muted-foreground"
                dir="ltr"
              />
              <p id="new-account-username-help" className="milon-v8-muted text-sm">{text("3–30 حرفاً إنجليزياً أو رقماً أو شرطة أو شرطة سفلية.", "3–30 English letters, digits, hyphens or underscores.")}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-account-password" className="text-muted-foreground">{text("كلمة المرور *", "Password *")}</Label>
              <div className="relative">
                <Input
                  id="new-account-password"
                  name="newAccountPassword"
                  aria-describedby="new-account-password-help"
                  type={showPassword ? "text" : "password"}
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder={text("أدخل كلمة المرور", "Enter password")}
                  className="border-border bg-card pe-12 text-foreground placeholder:text-muted-foreground"
                  dir="ltr"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? text("إخفاء كلمة المرور", "Hide password") : text("إظهار كلمة المرور", "Show password")}
                  aria-pressed={showPassword}
                  className="pearl-branch-password-toggle"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p id="new-account-password-help" className="milon-v8-muted text-sm">{text("كلمة مرور الحساب الجديد: 8 أحرف على الأقل.", "New account password: at least 8 characters.")}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-account-display-name" className="text-muted-foreground">{text("الاسم المعروض", "Display name")}</Label>
              <Input
                id="new-account-display-name"
                name="displayName"
                value={formData.displayName}
                onChange={(e) => setFormData({ ...formData, displayName: e.target.value })}
                placeholder={text("أدخل الاسم المعروض", "Enter display name")}
                className="border-border bg-card text-foreground placeholder:text-muted-foreground"
              />
            </div>

          </div>
          )}

          <DialogFooter className="pearl-branch-dialog-footer milon-v8-dialog-footer">
            {isEmployeeAccount && createStep === "permissions" ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={createMutation.isPending}
                  onClick={() => setCreateStep("account")}
                  className="counter-action-secondary min-h-11"
                >
                  {text("رجوع", "Back")}
                </Button>
                <Button
                  type="button"
                  onClick={handleCreate}
                  disabled={createMutation.isPending}
                  className="counter-action-primary min-h-11"
                >
                  {createMutation.isPending ? text("جاري الإنشاء...", "Creating...") : text(uiCopy`إنشاء الحساب (${newEmployeePermissionCount})`, `Create account (${newEmployeePermissionCount})`)}
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={createMutation.isPending}
                  onClick={closeCreateDialog}
                  className="counter-action-secondary min-h-11"
                >
                  {text("إلغاء", "Cancel")}
                </Button>
                {isEmployeeAccount ? (
                  <Button
                    type="button"
                    onClick={goToPermissionsStep}
                    className="counter-action-primary min-h-11"
                  >
                    {text("التالي: الصلاحيات", "Next: permissions")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={handleCreate}
                    disabled={createMutation.isPending}
                    className="counter-action-primary min-h-11"
                  >
                    {createMutation.isPending ? text("جاري الإنشاء...", "Creating…") : text("إنشاء", "Create")}
                  </Button>
                )}
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit User Dialog */}
      <Dialog open={showEditDialog && Boolean(editingUser)} onOpenChange={(open) => { if (!open) closeEditDialog(); }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} data-milon-page="Admin" className="hr-staff-account-dialog pearl-branch-dialog pearl-branch-account-dialog flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 max-w-xl border-border bg-card text-foreground">
          <DialogHeader className="pearl-branch-dialog-header">
            <DialogTitle className="flex items-center gap-2">
              <div className="grid h-8 w-8 place-items-center border border-[color:var(--counter-navy)] bg-[color:var(--counter-navy)] text-white">
                <Edit className="h-4 w-4" aria-hidden="true" />
              </div>
              {text("تعديل حساب الموظف", "Edit employee account")}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {text("تعديل بيانات:", "Editing:")} <bdi>{editingUser?.displayName || editingUser?.username}</bdi> <bdi dir="ltr">@{editingUser?.username}</bdi>
            </DialogDescription>
          </DialogHeader>

          <div className="milon-v8-dialog-body min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="space-y-2">
              <Label htmlFor="edit-employee-profile" className="text-muted-foreground">{editingUser?.employeeId ? text("ملف الموظف المرتبط *", "Linked employee file *") : text("ملف الموظف (ربط اختياري للحساب القديم)", "Employee file (optional link for legacy account)")}</Label>
              {profileMode ? <Input id="edit-employee-profile" readOnly value={`${editingUser?.employeeProfile?.name || employeeId || ""} (${employeeId || ""})`} aria-label={text("ملف الموظف المحدد، غير قابل للتغيير", "Selected employee file, cannot be changed")} /> : <Select
                value={formData.employeeId || undefined}
                onValueChange={(employeeId) => {
                  setFormData((current) => ({ ...current, employeeId }));
                }}
                disabled={isLoadingEmployeeProfiles || isEmployeeProfilesError}
              >
                <SelectTrigger id="edit-employee-profile" aria-describedby="edit-employee-profile-help edit-employee-profile-scope" aria-label={text("ملف الموظف المرتبط", "Linked employee file")} className="border-border bg-card text-foreground">
                  <SelectValue placeholder={text("اختر ملف الموظف", "Select employee file")} />
                </SelectTrigger>
                <SelectContent className="bg-card border-border">
                  {editingUser?.employeeProfile && editingUser.employeeId && !employeeProfiles?.some((profile) => profile.id === editingUser.employeeId) && (
                    <SelectItem value={editingUser.employeeId} disabled className="text-muted-foreground">
                      {editingUser.employeeProfile.name} {text("(غير نشط ولا يمكن ربطه من جديد)", "(inactive; cannot be linked again)")}
                    </SelectItem>
                  )}
                  {employeeProfiles?.map((profile) => (
                    <SelectItem
                      key={profile.id}
                      value={profile.id}
                      disabled={Boolean(profile.linkedAccountId && profile.linkedAccountId !== editingUser?.openId)}
                      className="text-foreground hover:bg-accent"
                    >
                      {profile.name}{profile.jobTitle ? ` — ${profile.jobTitle}` : ""}{profile.departmentName ? ` / ${profile.departmentName}` : ""}{profile.linkedAccountId && profile.linkedAccountId !== editingUser?.openId ? text(" (مرتبط بحساب)", " (already linked to an account)") : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>}
              {employeeProfileFeedback("edit-employee-profile-help", false)}
              <div id="edit-employee-profile-scope" className="border border-[color:var(--branch-warning)] bg-[color:var(--counter-bar)] px-3 py-2 text-sm text-[color:var(--branch-warning)]">
                {editingUser?.employeeId
                  ? text("لا يمكن فصل حساب الموظف عن ملفه. يمكنك استبداله فقط بملف نشط وغير مرتبط، ولا يمكن منح ملف منتهٍ حساب دخول.", "The employee account cannot be detached from its file. Replace it only with an active, unlinked file; an inactive file cannot receive a sign-in account.")
                  : text("هذا حساب قديم غير مرتبط. يمكنك تعديل الاسم أو كلمة المرور دون ربطه. لا يتم الربط تلقائياً؛ اختر ملفاً نشطاً وغير مرتبط فقط إذا أردت ربطه صراحةً.", "This legacy account is unlinked. You can edit its name or password without linking it. Linking is never automatic; select an active, unlinked file only if you explicitly want to link it.")}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-account-display-name" className="text-muted-foreground">{text("الاسم المعروض", "Display name")}</Label>
              <Input
                id="edit-account-display-name"
                value={formData.displayName}
                onChange={(e) => setFormData({ ...formData, displayName: e.target.value })}
                placeholder={text("أدخل الاسم المعروض", "Enter display name")}
                className="border-border bg-card text-foreground placeholder:text-muted-foreground"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-account-password" className="text-muted-foreground">{text("كلمة المرور الجديدة (اتركها فارغة للإبقاء)", "New password (leave blank to keep current)")}</Label>
              <div className="relative">
                <Input
                  id="edit-account-password"
                  type={showPassword ? "text" : "password"}
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder={text("أدخل كلمة المرور الجديدة", "Enter new password")}
                  className="border-border bg-card pe-12 text-foreground placeholder:text-muted-foreground"
                  dir="ltr"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? text("إخفاء كلمة المرور", "Hide password") : text("إظهار كلمة المرور", "Show password")}
                  aria-pressed={showPassword}
                  className="pearl-branch-password-toggle"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

          </div>

          <DialogFooter className="pearl-branch-dialog-footer milon-v8-dialog-footer">
            <Button
              variant="ghost"
              disabled={updateMutation.isPending}
              onClick={closeEditDialog}
              className="counter-action-secondary"
            >
              {text("إلغاء", "Cancel")}
            </Button>
            <Button
              onClick={handleUpdate}
              disabled={updateMutation.isPending}
              className="counter-action-primary"
            >
              {updateMutation.isPending ? text("جاري الحفظ...", "Saving…") : text("حفظ التغييرات", "Save changes")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {showPermissionsDialog && editingUser?.role === "user" && (
        <EmployeePermissionsDialog
          key={editingUser.openId}
          account={editingUser}
          onDraftStateChange={onPermissionDraftStateChange}
          onClose={() => { setShowPermissionsDialog(false); setEditingAccountId(null); setPermissionDraftState({ dirty: false, pending: false }); }}
        />
      )}

      {/* Change Password Dialog */}
      <Dialog open={showChangePasswordDialog} onOpenChange={(open) => { if (!open) closePasswordDialog(); }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} data-milon-page="Admin" className="hr-staff-account-dialog pearl-branch-dialog pearl-branch-account-dialog flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 max-w-md border-border bg-card text-foreground">
          <DialogHeader className="pearl-branch-dialog-header">
            <DialogTitle className="flex items-center gap-2">
              <div className="grid h-8 w-8 place-items-center border border-[color:var(--branch-warning)] bg-[color:var(--counter-navy)] text-white">
                <Key className="h-4 w-4" aria-hidden="true" />
              </div>
              {text("تغيير كلمة المرور", "Change password")}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {text("أدخل كلمة المرور الحالية والجديدة", "Enter your current and new passwords")}
            </DialogDescription>
          </DialogHeader>

          <div className="milon-v8-dialog-body min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="space-y-2">
              <Label htmlFor="own-current-password" className="text-muted-foreground">{text("كلمة المرور الحالية", "Current password")}</Label>
              <Input
                id="own-current-password"
                type="password"
                value={passwordData.currentPassword}
                onChange={(e) => setPasswordData({ ...passwordData, currentPassword: e.target.value })}
                placeholder={text("أدخل كلمة المرور الحالية", "Enter current password")}
                className="border-border bg-card text-foreground placeholder:text-muted-foreground"
                dir="ltr"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="own-new-password" className="text-muted-foreground">{text("كلمة المرور الجديدة", "New password")}</Label>
              <Input
                id="own-new-password"
                aria-describedby="own-new-password-help"
                type="password"
                value={passwordData.newPassword}
                onChange={(e) => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                placeholder={text("أدخل كلمة المرور الجديدة", "Enter new password")}
                className="border-border bg-card text-foreground placeholder:text-muted-foreground"
                dir="ltr"
              />
              <p id="own-new-password-help" className="milon-v8-muted text-sm">{text("كلمة مرور المدير الجديدة: 8 أحرف على الأقل.", "New manager password: at least 8 characters.")}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="own-confirm-password" className="text-muted-foreground">{text("تأكيد كلمة المرور", "Confirm password")}</Label>
              <Input
                id="own-confirm-password"
                type="password"
                value={passwordData.confirmPassword}
                onChange={(e) => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
                placeholder={text("أعد إدخال كلمة المرور الجديدة", "Re-enter new password")}
                className="border-border bg-card text-foreground placeholder:text-muted-foreground"
                dir="ltr"
              />
            </div>
          </div>

          <DialogFooter className="pearl-branch-dialog-footer milon-v8-dialog-footer">
            <Button
              variant="ghost"
              disabled={changePasswordMutation.isPending}
              onClick={closePasswordDialog}
              className="counter-action-secondary"
            >
              {text("إلغاء", "Cancel")}
            </Button>
            <Button
              onClick={handleChangePassword}
              disabled={changePasswordMutation.isPending}
              className="counter-action-primary"
            >
              {changePasswordMutation.isPending ? text("جاري التغيير...", "Changing…") : text("تغيير", "Change")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
