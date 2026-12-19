import { useDisplayCopy } from "@/lib/displayCopy";
import React from "react";
import { CheckCircle2, Circle, Fingerprint } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";

type Employee = {
  id: string;
  hasAccount: boolean;
  shift: unknown;
  device: unknown;
  faceEnrolled: boolean;
};
type Props = {
  locationConfigured: boolean;
  enabled: boolean;
  verified: boolean;
  employees: Employee[];
  manage: boolean;
  canEditEmployees: boolean;
  canEditAccounts: boolean;
  canEditSchedule?: boolean;
  onOpenSettings?: () => void;
  onOpenDevices?: () => void;
  onOpenSchedule?: () => void;
};

/** Saved setup only; assigning a shift sets expected times, never actual attendance. */
export function AttendanceSetupGuide({
  locationConfigured,
  enabled,
  verified,
  employees,
  manage,
  canEditEmployees,
  canEditAccounts,
  canEditSchedule = false,
  onOpenSettings,
  onOpenDevices,
  onOpenSchedule,
}: Props) {
  const uiCopy = useDisplayCopy();
  const staffReady = employees.length > 0 && employees.every(e => e.hasAccount);
  const scheduleReady =
    employees.length > 0 && employees.every(e => Boolean(e.shift));
  const phonesReady =
    employees.length > 0 &&
    employees.every(e => Boolean(e.device) && e.faceEnrolled);
  const needsSettings =
    manage &&
    (!locationConfigured || !enabled || !verified) &&
    Boolean(onOpenSettings);
  const needsAccount = canEditAccounts && employees.some(e => !e.hasAccount);
  const needsStaff = canEditEmployees && !staffReady;
  const needsSchedule =
    canEditSchedule &&
    !scheduleReady &&
    employees.length > 0 &&
    Boolean(onOpenSchedule);
  const needsDevice =
    manage && !phonesReady && employees.length > 0 && Boolean(onOpenDevices);
  const steps = [
    {
      label: uiCopy("موقع المتجر"),
      done: locationConfigured,
      detail: uiCopy("حدد الدبوس والسياج من الخريطة، ثم احفظ الموقع."),
    },
    {
      label: uiCopy("حساب الموظف"),
      done: staffReady,
      detail: uiCopy("يلزم موظف نشط في المتجر وحساب دخول مرتبط به."),
    },
    {
      label: uiCopy("الوردية وأوقات الدوام"),
      done: scheduleReady,
      detail:
        uiCopy("من «الدوام والورديات» حدّد وقت البداية والانصراف وأيام العمل، ثم اربط الوردية بالموظف."),
    },
    {
      label: uiCopy("الوجه والهاتف"),
      done: phonesReady,
      detail:
        uiCopy("من قسم الموظفين والأجهزة أرسل رابط التفعيل؛ يسجل الموظف وجهه وPasskey من هاتفه."),
    },
    {
      label: uiCopy("تشغيل البصمة"),
      done: enabled && verified && locationConfigured,
      detail:
        uiCopy("فعّل النظام بعد حفظ الموقع؛ الوجه وحركة الرأس والتحقق بالجهاز إلزامية."),
    },
  ];
  const completed = steps.filter(step => step.done).length;
  if (completed === steps.length) {
    return (
      <p
        role="status"
        className="counter-status mt-4 flex gap-2 rounded-[3px] bg-[#eef5f3] px-4 py-3 text-sm text-[#2b7a4b]"
      >
        <CheckCircle2 className="h-5 w-5 shrink-0" />{uiCopy(" البصمة جاهزة. يسجل الموظف الدخول والانصراف من صفحة «بصمة الحضور» على هاتفه.")}</p>
    );
  }
  const next = needsSettings
    ? "settings"
    : needsAccount
      ? "account"
      : needsStaff
        ? "staff"
        : needsSchedule
          ? "schedule"
          : needsDevice
            ? "device"
            : null;
  const action = (kind: string, primary = false) => {
    const style = primary
      ? "counter-action-primary h-11"
      : "counter-action-secondary h-11";
    const variant = primary ? ("default" as const) : ("outline" as const);
    if (kind === "settings" && onOpenSettings)
      return (
        <Button variant={variant} className={style} onClick={onOpenSettings}>{uiCopy("تجهيز الموقع والتفعيل")}</Button>
      );
    if (kind === "account")
      return (
        <Button variant={variant} className={style} asChild>
          <Link href="/hr?tab=people">{uiCopy("ربط حساب الموظف")}</Link>
        </Button>
      );
    if (kind === "staff")
      return (
        <Button variant={variant} className={style} asChild>
          <Link href="/hr?tab=people">{uiCopy("بيانات الموظفين")}</Link>
        </Button>
      );
    if (kind === "schedule")
      return (
        <Button variant={variant} className={style} onClick={onOpenSchedule}>{uiCopy("تحديد أوقات الدوام وربط الوردية")}</Button>
      );
    return (
      <Button variant={variant} className={style} onClick={onOpenDevices}>{uiCopy("تفعيل وجه وهاتف الموظف")}</Button>
    );
  };
  return (
    <div
      className="counter-panel mt-4 rounded-[3px] p-4"
      aria-labelledby="attendance-setup-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4
            id="attendance-setup-title"
            className="flex items-center gap-2 text-base font-semibold"
          >
            <Fingerprint className="h-5 w-5 text-[#b65422]" />{uiCopy(" إكمال تجهيز البصمة")}</h4>
          <p className="mt-1 text-sm text-muted-foreground">
            {completed}{uiCopy(" من ")}{steps.length}{uiCopy(" خطوات مكتملة. أكمل التفعيل قبل أول بصمة.")}</p>
        </div>
        {next && action(next, true)}
      </div>
      <details
        className="mt-3 border-t border-border pt-3"
        data-attendance-setup-details
      >
        <summary className="cursor-pointer text-sm font-medium text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{uiCopy("خطوات التجهيز والربط")}</summary>
        <ol className="mt-3 grid gap-3 md:grid-cols-2">
          {steps.map((step, i) => (
            <li key={step.label} className="flex items-start gap-2.5">
              {step.done ? (
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600"
                  aria-label={uiCopy("مكتمل")}
                />
              ) : (
                <Circle
                  className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground"
                  aria-label={uiCopy("غير مكتمل")}
                />
              )}
              <div className="min-w-0">
                <p className="text-sm font-semibold">
                  {i + 1}. {step.label}
                </p>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {step.detail}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">
          {needsSettings && next !== "settings" && action("settings")}
          {needsSchedule && next !== "schedule" && action("schedule")}
          {needsDevice && next !== "device" && action("device")}
          {needsStaff && next !== "staff" && action("staff")}
          {needsAccount && next !== "account" && action("account")}
        </div>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">{uiCopy("الوردية تحدّد الأوقات المطلوبة فقط؛ الحضور الفعلي يُثبت بالبصمة الذكية وحدها. لا تُحتسب أيام ما قبل بدء البصمة كغياب.")}</p>
      </details>
    </div>
  );
}
