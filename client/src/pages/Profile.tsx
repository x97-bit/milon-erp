import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/*
 * User Profile Page
 * Milon Counter visual system
 */

import { useState, useEffect, useRef, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { useWorkspaceBack } from "@/contexts/WorkspaceBackMotion";
import {
  LayoutGrid,
  User,
  Shield,
  Calendar,
  Clock,
  LogOut,
  Key,
  Save,
  Eye,
  EyeOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
} from "@/components/counter/CounterPage";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useSessionLogout } from "@/hooks/useSessionLogout";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { MIN_PASSWORD_LENGTH } from "@shared/passwordPolicy";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";

type PasswordError = { field: "new" | "confirm" | "form"; kind: "short" | "mismatch" | "rejected" | "failed"; message?: string };

export default function Profile() {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const { leave } = useWorkspaceBack();
  const [, setLocation] = useLocation();
  const { language, isRtl, text } = useWorkspaceLanguage();
  const { logout, isPending: isLoggingOut } = useSessionLogout();
  const [username, setUsername] = useState("");
  const [storedRole, setStoredRole] = useState("");
  const [loginTime, setLoginTime] = useState("");
  const [timeRecordedHere, setTimeRecordedHere] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<PasswordError | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const newPasswordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);
  const passwordTriggerRef = useRef<HTMLButtonElement>(null);
  const wasPasswordOpen = useRef(false);

  useWorkspaceLeaveGuard(
    Boolean(currentPassword || newPassword || confirmPassword),
    text("لديك تعديل غير محفوظ لكلمة المرور. هل تريد مغادرة الصفحة وإسقاطه؟", "You have an unsaved password change. Leave this page and discard it?")
  );

  useEffect(() => {
    const authUser = sessionStorage.getItem("authUser");
    const authTime = sessionStorage.getItem("authTime");
    setStoredRole(sessionStorage.getItem("authRole") || "");

    if (authUser) {
      setUsername(authUser);
    }

    if (authTime) {
      setLoginTime(authTime);
    } else {
      // Preserve the existing session-storage fallback; do not call it a login.
      const now = new Date().toISOString();
      sessionStorage.setItem("authTime", now);
      setLoginTime(now);
      setTimeRecordedHere(true);
    }
  }, []);

  useEffect(() => {
    if (!showChangePassword && wasPasswordOpen.current) passwordTriggerRef.current?.focus();
    wasPasswordOpen.current = showChangePassword;
  }, [showChangePassword]);

  const handleLogout = () => {
    if (!isLoggingOut) void logout();
  };

  const changePassword = trpc.users.changePassword.useMutation();
  const isPasswordPending = isSaving || changePassword.isPending;
  const roleLabel = storedRole === "store_admin"
    ? text("مدير المتجر", "Store administrator")
    : storedRole === "admin"
      ? text("مدير النظام", "System administrator")
      : storedRole === "user"
        ? text("مستخدم", "User")
        : text("غير متوفر", "Unavailable");
  const sessionDate = loginTime ? new Date(loginTime) : null;
  const sessionTime = sessionDate && !Number.isNaN(sessionDate.getTime())
    ? sessionDate.toLocaleString(displayLocale === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB")
    : text("غير متوفر", "Unavailable");
  const passwordErrorText = passwordError?.kind === "short"
    ? text(uiCopy`كلمة المرور الجديدة يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`, `The new password must contain at least ${MIN_PASSWORD_LENGTH} characters`)
    : passwordError?.kind === "mismatch"
      ? text("كلمة المرور الجديدة غير متطابقة", "The new passwords do not match")
      : passwordError?.kind === "rejected"
        ? passwordError.message || text("تعذر تغيير كلمة المرور", "Unable to change the password")
        : passwordError
          ? text("تعذر تغيير كلمة المرور. حاول مرة أخرى.", "Unable to change the password. Please try again.")
          : "";

  const clearPasswordDraft = () => {
    setShowChangePassword(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowCurrentPassword(false);
    setShowNewPassword(false);
    setPasswordError(null);
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (savingRef.current || changePassword.isPending) return;
    setPasswordError(null);

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordError({ field: "new", kind: "short" });
      toast.error(text(uiCopy`كلمة المرور الجديدة يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`, `The new password must contain at least ${MIN_PASSWORD_LENGTH} characters`));
      newPasswordRef.current?.focus();
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordError({ field: "confirm", kind: "mismatch" });
      toast.error(text("كلمة المرور الجديدة غير متطابقة", "The new passwords do not match"));
      confirmPasswordRef.current?.focus();
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    try {
      const result = await changePassword.mutateAsync({ currentPassword, newPassword });
      if (!result.success) {
        setPasswordError({ field: "form", kind: "rejected", message: result.message });
        toast.error(result.message || text("تعذر تغيير كلمة المرور", "Unable to change the password"));
        return;
      }

      toast.success(text("تم تغيير كلمة المرور بنجاح", "Password changed successfully"));
      clearPasswordDraft();
    } catch {
      setPasswordError({ field: "form", kind: "failed" });
      toast.error(text("تعذر تغيير كلمة المرور. حاول مرة أخرى.", "Unable to change the password. Please try again."));
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const eyeClassName = "absolute end-0.5 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-[10px] text-[var(--milon-muted)] hover:bg-[var(--milon-hover)] hover:text-[var(--milon-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] disabled:pointer-events-none disabled:opacity-50";

  return (
    <div data-milon-page="Profile" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language}>
      <CounterPage page="profile" className="milon-v8-page mx-auto max-w-6xl">
        <CounterPageHeader
          eyebrow={text("الحساب والجلسة", "Account and session")}
          title={text("الملف الشخصي", "Profile")}
          subtitle={text("راجع بيانات حسابك وأدِر كلمة المرور من مساحة عمل واحدة.", "Review your account details and manage your password in one workspace.")}
          icon={User}
          actions={
            <>
              <Button asChild variant="outline" className="counter-action-secondary h-12 px-4">
                <Link href="/dashboard" onClick={event => {
                  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                  event.preventDefault();
                  leave(() => setLocation("/dashboard"));
                }}>
                  <LayoutGrid aria-hidden="true" className="size-4" strokeWidth={1.75} />
                  {text("شاشة التطبيقات", "Apps home")}
                </Link>
              </Button>
              <Button
                onClick={handleLogout}
                disabled={isLoggingOut}
                variant="outline"
                className="milon-v8-status--danger h-12 border-[var(--milon-danger)] bg-[var(--milon-surface)] px-4 text-[var(--milon-danger)] hover:bg-[var(--milon-hover)]"
              >
                <LogOut className="size-4" aria-hidden="true" strokeWidth={1.75} />
                {isLoggingOut ? text("جارٍ تسجيل الخروج...", "Signing out...") : text("تسجيل الخروج", "Sign out")}
              </Button>
            </>
          }
        />

        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(285px,0.55fr)]">
          <CounterPanel className="milon-v8-panel min-w-0" title={text("بيانات الحساب", "Account details")}>
            <div className="-m-4 mb-0 border-b border-[var(--milon-line)] bg-[var(--milon-header)] p-4 sm:p-5">
              <div className="flex items-center gap-4">
                <div className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-[var(--milon-selected)] text-[var(--milon-ink)]">
                  <User className="size-7" aria-hidden="true" strokeWidth={1.6} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-[14px] font-bold text-[var(--milon-muted)]">{text("حساب المستخدم", "User account")}</p>
                  <h2 className="mt-1 break-words text-[22px] font-extrabold leading-snug text-[var(--milon-ink)]">
                    <bdi dir="auto">{username || text("غير متوفر", "Unavailable")}</bdi>
                  </h2>
                  <p className="mt-1 text-[16px] text-[var(--milon-muted)]">{text("البيانات المحفوظة للجلسة الحالية", "Stored details for the current session")}</p>
                </div>
              </div>
            </div>

            <dl className="grid gap-px border-t border-[var(--milon-line)] bg-[var(--milon-line)] sm:grid-cols-2">
              <div className="min-w-0 bg-[var(--milon-surface)] p-4">
                <dt className="flex items-center gap-2 text-[14px] font-bold text-[var(--milon-muted)]">
                  <User className="size-4" aria-hidden="true" strokeWidth={1.75} />
                  {text("اسم المستخدم", "Username")}
                </dt>
                <dd className="mt-2 break-words text-[17px] font-bold text-[var(--milon-ink)]"><bdi dir="auto">{username || text("غير متوفر", "Unavailable")}</bdi></dd>
              </div>
              <div className="min-w-0 bg-[var(--milon-surface)] p-4">
                <dt className="flex items-center gap-2 text-[14px] font-bold text-[var(--milon-muted)]">
                  <Shield className="size-4" aria-hidden="true" strokeWidth={1.75} />
                  {text("الدور المحفوظ للجلسة", "Stored session role")}
                </dt>
                <dd className="mt-2 text-[17px] font-bold text-[var(--milon-ink)]">{roleLabel}</dd>
              </div>
              <div className="min-w-0 bg-[var(--milon-surface)] p-4">
                <dt className="flex items-center gap-2 text-[14px] font-bold text-[var(--milon-muted)]">
                  <Clock className="size-4" aria-hidden="true" strokeWidth={1.75} />
                  {timeRecordedHere ? text("وقت فتح الصفحة", "Page opening time") : text("الوقت المحفوظ للجلسة", "Stored session time")}
                </dt>
                <dd className="milon-v8-number mt-2 break-words text-[16px] font-bold text-[var(--milon-ink)]"><bdi>{sessionTime}</bdi></dd>
              </div>
              <div className="min-w-0 bg-[var(--milon-surface)] p-4">
                <dt className="flex items-center gap-2 text-[14px] font-bold text-[var(--milon-muted)]">
                  <Calendar className="size-4" aria-hidden="true" strokeWidth={1.75} />
                  {text("تاريخ إنشاء الحساب", "Account creation date")}
                </dt>
                <dd className="mt-2 text-[17px] font-bold text-[var(--milon-ink)]">{text("غير متوفر", "Unavailable")}</dd>
              </div>
            </dl>
          </CounterPanel>

          <CounterPanel className="milon-v8-panel min-w-0" title={text("معلومات الجلسة", "Session information")}>
            <p className="m-0 text-[16px] leading-7 text-[var(--milon-muted)]">
              {text("يعرض الوقت القيمة المحفوظة محليًا للجلسة، أو وقت فتح هذه الصفحة عند غيابها. لا يمثل سجلًا لآخر دخول ولا يثبت حالة الاتصال.", "The time shows the locally stored session value, or this page's opening time when absent. It is not a last-login history or proof of online status.")}
            </p>
            <p className="mt-4 border-t border-[var(--milon-line)] pt-3 text-[16px] leading-7 text-[var(--milon-muted)]">
              {text("استخدم تسجيل الخروج عند الانتهاء من العمل على جهاز مشترك.", "Sign out when you finish working on a shared device.")}
            </p>
          </CounterPanel>
        </div>

        <CounterPanel
          className="milon-v8-panel"
          title={text("أمان الحساب", "Account security")}
          actions={
            !showChangePassword ? (
              <Button
                ref={passwordTriggerRef}
                onClick={() => {
                  setShowCurrentPassword(false);
                  setShowNewPassword(false);
                  setPasswordError(null);
                  setShowChangePassword(true);
                }}
                variant="outline"
                className="counter-action-primary h-12 px-4"
              >
                <Key className="size-4" aria-hidden="true" strokeWidth={1.75} />
                {text("تغيير كلمة المرور", "Change password")}
              </Button>
            ) : null
          }
        >
          {!showChangePassword ? (
            <div className="flex items-start gap-3 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4">
              <Key className="mt-1 size-5 shrink-0 text-[var(--milon-muted)]" aria-hidden="true" strokeWidth={1.75} />
              <p className="m-0 text-[16px] leading-7 text-[var(--milon-muted)]">
                {text(uiCopy`لحماية حسابك، استخدم كلمة مرور جديدة لا تقل عن ${MIN_PASSWORD_LENGTH} أحرف.`, `To protect your account, use a new password of at least ${MIN_PASSWORD_LENGTH} characters.`)}
              </p>
            </div>
          ) : (
            <form onSubmit={handleChangePassword} aria-busy={isPasswordPending} aria-describedby={passwordError ? "profile-password-error" : "profile-password-help"} className="max-w-[44rem] space-y-5">
              <div className="border-b border-[var(--milon-line)] pb-4">
                <p className="milon-v8-section-title m-0 text-[18px] font-extrabold text-[var(--milon-ink)]">{text("تغيير كلمة المرور", "Change password")}</p>
                <p id="profile-password-help" className="mt-1 text-[16px] text-[var(--milon-muted)]">{text("أدخل بياناتك ثم احفظ التغيير. لا يمكن التحرير أو الإلغاء أثناء الحفظ.", "Enter your details, then save. Editing and cancellation are unavailable while saving.")}</p>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="profile-current-password" className="text-[16px] font-bold text-[var(--milon-ink)]">{text("كلمة المرور الحالية", "Current password")}</Label>
                  <div className="relative" dir="ltr">
                    <Input
                      id="profile-current-password"
                      autoComplete="current-password"
                      autoFocus
                      type={showCurrentPassword ? "text" : "password"}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="h-12 bg-[var(--milon-surface)] pe-14 text-[16px]"
                      disabled={isPasswordPending}
                      aria-describedby={passwordError?.field === "form" ? "profile-password-error" : "profile-password-help"}
                      required
                      dir="ltr"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                      disabled={isPasswordPending}
                      aria-label={showCurrentPassword ? text("إخفاء كلمة المرور الحالية", "Hide current password") : text("إظهار كلمة المرور الحالية", "Show current password")}
                      aria-pressed={showCurrentPassword}
                      aria-controls="profile-current-password"
                      className={eyeClassName}
                    >
                      {showCurrentPassword ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="profile-new-password" className="text-[16px] font-bold text-[var(--milon-ink)]">{text("كلمة المرور الجديدة", "New password")}</Label>
                  <div className="relative" dir="ltr">
                    <Input
                      id="profile-new-password"
                      ref={newPasswordRef}
                      autoComplete="new-password"
                      type={showNewPassword ? "text" : "password"}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="h-12 bg-[var(--milon-surface)] pe-14 text-[16px]"
                      disabled={isPasswordPending}
                      aria-invalid={passwordError?.field === "new"}
                      aria-describedby={passwordError?.field === "new" || passwordError?.field === "form" ? "profile-password-error" : "profile-password-help"}
                      required
                      dir="ltr"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword(!showNewPassword)}
                      disabled={isPasswordPending}
                      aria-label={showNewPassword ? text("إخفاء كلمة المرور الجديدة", "Hide new password") : text("إظهار كلمة المرور الجديدة", "Show new password")}
                      aria-pressed={showNewPassword}
                      aria-controls="profile-new-password"
                      className={eyeClassName}
                    >
                      {showNewPassword ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-2 lg:col-span-2">
                  <Label htmlFor="profile-confirm-password" className="text-[16px] font-bold text-[var(--milon-ink)]">{text("تأكيد كلمة المرور الجديدة", "Confirm new password")}</Label>
                  <Input
                    id="profile-confirm-password"
                    ref={confirmPasswordRef}
                    autoComplete="new-password"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="h-12 bg-[var(--milon-surface)] text-[16px]"
                    disabled={isPasswordPending}
                    aria-invalid={passwordError?.field === "confirm"}
                    aria-describedby={passwordError?.field === "confirm" || passwordError?.field === "form" ? "profile-password-error" : "profile-password-help"}
                    required
                    dir="ltr"
                  />
                </div>
              </div>

              {passwordError ? <p id="profile-password-error" role="alert" dir="auto" className="milon-v8-state milon-v8-status--danger text-[16px] text-[var(--milon-danger)]">{passwordErrorText}</p> : null}
              {isPasswordPending ? <p role="status" className="milon-v8-state text-[16px] text-[var(--milon-muted)]">{text("جارٍ حفظ كلمة المرور، انتظر تأكيد النتيجة.", "Saving your password. Please wait for confirmation.")}</p> : null}

              <div className="flex flex-col gap-3 border-t border-[var(--milon-line)] pt-4 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isPasswordPending}
                  onClick={() => { if (!savingRef.current && !changePassword.isPending) clearPasswordDraft(); }}
                  className="counter-action-secondary h-12 px-6"
                >
                  {text("إلغاء", "Cancel")}
                </Button>
                <Button
                  type="submit"
                  disabled={isPasswordPending}
                  className="counter-action-primary h-12 px-6"
                >
                  <Save className="size-4" aria-hidden="true" />
                  {isPasswordPending ? text("جارٍ الحفظ...", "Saving...") : text("حفظ التغييرات", "Save changes")}
                </Button>
              </div>
            </form>
          )}
        </CounterPanel>
      </CounterPage>
    </div>
  );
}
