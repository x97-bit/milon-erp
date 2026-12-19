import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useRef, useState } from "react";
import { Link } from "wouter";
import {
  Banknote,
  CheckCircle2,
  Clock3,
  Edit3,
  RefreshCw,
  ShieldCheck,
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
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { usePermissions } from "@/hooks/usePermissions";
import { trpc } from "@/lib/trpc";
import {
  MAX_BASE_SALARY,
  parseEmployeeSalary,
} from "@/lib/attendance/employeeSalary";
import { attendanceErrMsg } from "@/lib/attendance/format";
import { toast } from "sonner";

type SalaryEmployee = {
  id: string;
  name: string;
  jobTitle: string | null;
  baseSalary: number;
  salaryCurrency: "IQD" | "USD";
  shiftId: string | null;
};
type Props = { onOpenSchedule?: () => void };

/** Salary is employee data, not attendance data. Never add it to the attendance overview response. */
export function SmartAttendanceSalary(props: Props) {
  const { canView } = usePermissions();
  // Unmount the financial subtree if access is revoked; cached data or drafts must not render.
  if (!canView("hrEmployees")) return null;
  return <SalaryEditor {...props} />;
}

function SalaryEditor({ onOpenSchedule }: Props) {
  const uiCopy = useDisplayCopy();
  const { canView, canManage } = usePermissions();
  const manage = canView("hrEmployees") && canManage("hrEmployees");
  const viewShifts = canView("hrShifts");
  const utils = trpc.useUtils();
  const employeesQuery = trpc.hr.employees.list.useQuery(
    { status: "active" },
    { refetchOnWindowFocus: true }
  );
  const shiftsQuery = trpc.hr.shifts.list.useQuery(undefined, {
    enabled: viewShifts,
  });
  const updateSalary = trpc.hr.employees.update.useMutation();
  const employees = (employeesQuery.data ?? []) as SalaryEmployee[];
  const [editing, setEditing] = useState<SalaryEmployee | null>(null);
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<"IQD" | "USD">("IQD");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);

  const openEditor = (employee: SalaryEmployee) => {
    if (!manage || employeesQuery.isFetching || saveLock.current) return;
    setEditing(employee);
    setAmount(employee.baseSalary > 0 ? String(employee.baseSalary) : "");
    setCurrency(employee.salaryCurrency);
    setError(null);
  };
  const closeEditor = () => {
    if (saveLock.current) return;
    setEditing(null);
    setError(null);
  };
  const save = async () => {
    if (!manage || !editing || saveLock.current) return;
    const salary = parseEmployeeSalary(amount);
    if (salary === null) {
      setError(
        `أدخل مبلغاً صحيحاً من 0 إلى ${MAX_BASE_SALARY.toLocaleString("en-US")} دون كسور أو فواصل.`
      );
      return;
    }
    setError(null);
    setSaving(true);
    saveLock.current = true;
    try {
      // A partial update preserves the employee's shift, account, employment and attendance history.
      await updateSalary.mutateAsync({
        id: editing.id,
        baseSalary: salary,
        salaryCurrency: currency,
      });
    } catch (cause) {
      setError(
        attendanceErrMsg(
          cause,
          "تعذر حفظ الراتب. لم تُغلق النافذة؛ راجع البيانات وحاول مرة أخرى."
        )
      );
      setSaving(false);
      saveLock.current = false;
      return;
    }
    setEditing(null);
    toast.success(uiCopy("تم حفظ الراتب الأساسي للموظف."));
    // A refresh failure must never be presented as a failed save or invite a duplicate write.
    try {
      await Promise.all([
        utils.hr.employees.invalidate(),
        utils.attendance.admin.overview.invalidate(),
        utils.hr.payroll.invalidate(),
      ]);
    } catch {
      toast.warning(
        uiCopy("تم حفظ الراتب، لكن تعذر تحديث العرض. اضغط تحديث للتحقق من المبلغ المحفوظ.")
      );
    } finally {
      setSaving(false);
      saveLock.current = false;
    }
  };

  if (employeesQuery.isLoading)
    return (
      <OperationalQueryState
        kind="loading"
        compact
        title={uiCopy("جارٍ تحميل رواتب الموظفين")}
      />
    );
  if (employeesQuery.error || !employeesQuery.data)
    return (
      <OperationalQueryState
        kind="error"
        compact
        title={uiCopy("تعذر تحميل رواتب الموظفين")}
        description={uiCopy("لا نعرض مبلغاً قديماً أو نفترض أن الراتب صفر عند فشل القراءة.")}
        onRetry={() => {
          void employeesQuery.refetch();
        }}
      />
    );

  return (
    <section
      aria-labelledby="employee-salary-title"
      className="space-y-4"
      dir="rtl"
    >
      <header className="counter-panel rounded-[3px] bg-[var(--counter-bar)] p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2
              id="employee-salary-title"
              className="flex items-center gap-2 text-lg font-bold text-[#112b4f] dark:text-white"
            >
              <Banknote className="h-5 w-5 shrink-0 text-[#b65422]" />{uiCopy(" راتب الموظف")}</h2>
            <p
              className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground"
              style={{ textWrap: "pretty" }}
            >{uiCopy("عيّن مبلغ الراتب الأساسي الشهري لكل موظف وعملته هنا. هذا هو المبلغ الذي يبدأ منه حساب الرواتب، وليس صافي الراتب بعد الخصومات.")}</p>
          </div>
          <Button
            variant="outline"
            className="h-11 shrink-0 rounded-[3px]"
            disabled={employeesQuery.isFetching || saving}
            onClick={() => {
              void employeesQuery.refetch();
              if (viewShifts) void shiftsQuery.refetch();
            }}
          >
            <RefreshCw
              className={`ml-1.5 h-4 w-4 ${employeesQuery.isFetching ? "animate-spin" : ""}`}
            />{" "}{uiCopy("تحديث الرواتب")}</Button>
        </div>
      </header>

      {employees.length === 0 ? (
        <div className="counter-panel rounded-[3px] border-dashed p-8 text-center">
          <p className="font-semibold">{uiCopy("لا يوجد موظفون نشطون لتعيين راتبهم")}</p>
          {manage && (
            <Button
              asChild
              variant="outline"
              className="mt-4 h-11 rounded-[3px]"
            >
              <Link href="/hr?tab=people">{uiCopy("إضافة موظف")}</Link>
            </Button>
          )}
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {employees.map(employee => {
            const shift =
              viewShifts && !shiftsQuery.error
                ? shiftsQuery.data?.find(row => row.id === employee.shiftId)
                : undefined;
            const currencyLabel =
              employee.salaryCurrency === "USD"
                ? "دولار أمريكي"
                : "دينار عراقي";
            return (
              <article
                key={employee.id}
                data-salary-employee={employee.id}
                className="counter-panel overflow-hidden rounded-[3px]"
              >
                <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="break-words text-base font-bold text-foreground">
                      {employee.name}
                    </h3>
                    {employee.jobTitle && (
                      <p className="mt-1 text-sm text-muted-foreground">
                        {employee.jobTitle}
                      </p>
                    )}
                  </div>
                  {manage && (
                    <Button
                      variant="outline"
                      className="h-11 shrink-0 gap-2 rounded-[3px]"
                      disabled={employeesQuery.isFetching || saving}
                      onClick={() => openEditor(employee)}
                      aria-label={`${employee.baseSalary > 0 ? "تعديل الراتب" : "تعيين الراتب"} — ${employee.name}`}
                    >
                      <Edit3 className="h-4 w-4" />{" "}
                      {employee.baseSalary > 0
                        ? uiCopy("تعديل الراتب")
                        : uiCopy("تعيين الراتب")}
                    </Button>
                  )}
                </div>
                <div className="mx-5 rounded-[3px] bg-[var(--counter-bar)] p-4">
                  <p className="text-sm text-muted-foreground">{uiCopy("الراتب الأساسي الشهري")}</p>
                  <p className="mt-2 flex flex-wrap items-baseline gap-2 text-[#112b4f] dark:text-white">
                    {employee.baseSalary > 0 ? (
                      <>
                        <bdi
                          dir="ltr"
                          className="text-2xl font-bold tabular-nums"
                        >
                          {employee.baseSalary.toLocaleString("en-US")}
                        </bdi>
                        <span className="text-sm font-medium">
                          {currencyLabel} · {employee.salaryCurrency}
                        </span>
                      </>
                    ) : (
                      <span className="text-lg font-semibold text-[#b65422] dark:text-orange-200">{uiCopy("لم يُحدد مبلغ موجب · القيمة الحالية 0")}</span>
                    )}
                  </p>
                </div>
                <div className="space-y-3 p-5">
                  <p className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Clock3 className="mt-0.5 h-4 w-4 shrink-0" />
                    {!employee.shiftId
                      ? uiCopy("لم تُربط وردية بهذا الموظف. حدّد الدوام لحساب التأخير والغياب بدقة.")
                      : !viewShifts
                        ? uiCopy("الوردية مرتبطة؛ عرض قواعدها يتطلب صلاحية عرض الدوام والورديات.")
                        : shiftsQuery.isLoading
                          ? uiCopy("جارٍ تحميل قواعد الوردية...")
                          : shiftsQuery.error
                            ? uiCopy("تعذر تحميل قواعد الوردية. لا تُعرض قيم مفترضة.")
                            : shift
                              ? uiCopy`الوردية: ${shift.name}`
                              : uiCopy("الوردية المرتبطة غير متاحة. راجع ربط الدوام.")}
                  </p>
                  {shift && (
                    <dl
                      className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2"
                      aria-label={uiCopy("قواعد الراتب من الوردية")}
                    >
                      <Rule
                        label={uiCopy("خصم التأخير")}
                        value={`${shift.lateDeductionPerMinute} لكل دقيقة محسوبة`}
                      />
                      <Rule
                        label={uiCopy("خصم الانصراف المبكر")}
                        value={`${shift.earlyLeaveDeductionPerMinute} لكل دقيقة محسوبة`}
                      />
                      <Rule
                        label={uiCopy("خصم الغياب")}
                        value={`${Number(shift.absentDeductionDays)} × أجر اليوم لكل يوم غياب`}
                      />
                      <Rule
                        label={uiCopy("العمل الإضافي")}
                        value={
                          shift.overtimePricePerHour > 0
                            ? `${shift.overtimePricePerHour} لكل ساعة إضافية`
                            : "أجر الساعة × 1.5 (الحساب التلقائي)"
                        }
                      />
                    </dl>
                  )}
                  {shift && (
                    <p className="text-xs leading-5 text-muted-foreground">{uiCopy("مبالغ الدقيقة والساعة تُطبق بعملة راتب الموظف (")}{employee.salaryCurrency}{uiCopy("). أجر اليوم في المحرك الحالي = الراتب الأساسي ÷ 30.")}</p>
                  )}
                  {viewShifts &&
                    (onOpenSchedule ? (
                      <Button
                        variant="ghost"
                        className="h-11 rounded-[3px] px-0 text-[#b65422] hover:text-[#8a3e17] dark:text-orange-200"
                        onClick={onOpenSchedule}
                      >
                        {canManage("hrShifts")
                          ? uiCopy("إدارة الوردية وقواعد الخصم")
                          : uiCopy("عرض الوردية وقواعد الخصم")}
                      </Button>
                    ) : (
                      <Button
                        asChild
                        variant="ghost"
                        className="h-11 rounded-[3px] px-0 text-[#b65422] hover:text-[#8a3e17] dark:text-orange-200"
                      >
                        <Link href="/hr?tab=schedule">
                          {canManage("hrShifts")
                            ? uiCopy("إدارة الوردية وقواعد الخصم")
                            : uiCopy("عرض الوردية وقواعد الخصم")}
                        </Link>
                      </Button>
                    ))}
                  {viewShifts && shiftsQuery.error && (
                    <Button
                      variant="outline"
                      className="h-11 rounded-[3px]"
                      onClick={() => {
                        void shiftsQuery.refetch();
                      }}
                    >{uiCopy("إعادة تحميل القواعد")}</Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      <div className="counter-panel rounded-[3px] bg-[var(--counter-bar)] p-4 text-sm leading-6 text-muted-foreground">
        <p className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#b65422]" />
          <span>{uiCopy("الراتب الأساسي من بيانات الموظف، وقواعد الخصم من الوردية، ونتائج الحضور من البصمات المقبولة فقط. حفظ المبلغ لا يصرف أموالاً ولا ينشئ حضوراً أو كشف راتب.")}</span>
        </p>
        <p className="mt-2">{uiCopy("التعديل يُستخدم عند إصدار كشف جديد؛ لا يعيد كتابة كشوف الرواتب المحفوظة أو المدفوعة. عند تغيير العملة، راجع مبالغ قواعد الوردية والسلف والمكافآت المرتبطة أولاً؛ لا يحدث تحويل تلقائي للعملة.")}</p>
        {canView("hrPayroll") && (
          <Button asChild variant="outline" className="mt-3 h-11 rounded-[3px]">
            <Link href="/hr?tab=payroll">{uiCopy("الانتقال إلى كشوف الرواتب")}</Link>
          </Button>
        )}
      </div>

      <Dialog
        open={Boolean(editing) && manage}
        onOpenChange={open => {
          if (!open) closeEditor();
        }}
      >
        <DialogContent
          className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
          dir="rtl"
          showCloseButton={!saving}
          onEscapeKeyDown={event => {
            if (saving) event.preventDefault();
          }}
          onPointerDownOutside={event => {
            if (saving) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Banknote className="h-5 w-5 text-[#b65422]" />{uiCopy(" تعيين راتب الموظف")}</DialogTitle>
            <DialogDescription className="leading-6">
              {editing?.name}{uiCopy(" · مبلغ شهري أساسي قبل الخصومات والإضافي والسلف.")}</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={event => {
              event.preventDefault();
              void save();
            }}
            className="space-y-4"
          >
            <div>
              <Label htmlFor="employee-base-salary">{uiCopy("مبلغ الراتب الشهري")}</Label>
              <Input
                id="employee-base-salary"
                inputMode="numeric"
                dir="ltr"
                autoComplete="off"
                value={amount}
                onChange={event => {
                  setAmount(event.target.value);
                  setError(null);
                }}
                aria-describedby="employee-base-salary-help"
                aria-invalid={Boolean(error)}
                placeholder={uiCopy("أدخل المبلغ المتفق عليه")}
                className="mt-2 h-12 text-left text-lg tabular-nums"
                disabled={saving}
              />
              <p
                id="employee-base-salary-help"
                className="mt-2 text-xs leading-5 text-muted-foreground"
              >{uiCopy("مبلغ صحيح دون كسور أو فواصل؛ يمكن إدخال 0 صراحةً. لا نفترض راتباً للموظف.")}</p>
            </div>
            <div>
              <Label htmlFor="employee-salary-currency">{uiCopy("عملة الراتب")}</Label>
              <select
                id="employee-salary-currency"
                value={currency}
                onChange={event =>
                  setCurrency(event.target.value as "IQD" | "USD")
                }
                className="mt-2 h-12 w-full rounded-[3px] border border-input bg-background px-3 text-sm text-foreground"
                disabled={saving}
              >
                <option value="IQD">{uiCopy("دينار عراقي (IQD)")}</option>
                <option value="USD">{uiCopy("دولار أمريكي (USD)")}</option>
              </select>
            </div>
            {editing && currency !== editing.salaryCurrency && (
              <p className="rounded-[3px] bg-[#f7ecdf] p-3 text-sm leading-6 text-[#8a3e17] dark:bg-[#b65422]/20 dark:text-orange-100">{uiCopy("تغيّر عملة الراتب، وليس تحويل المبلغ. راجع قيم الوردية والسلف والمكافآت قبل إصدار الكشف الجديد.")}</p>
            )}
            {error && (
              <p
                role="alert"
                className="rounded-[3px] border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-200"
              >
                {error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                className="h-11 rounded-[3px]"
                disabled={saving}
                onClick={closeEditor}
              >{uiCopy("إلغاء")}</Button>
              <Button
                type="submit"
                className="h-11 gap-2 rounded-[3px]"
                disabled={saving}
              >
                {saving ? (
                  <Spinner className="h-4 w-4" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {saving ? uiCopy("جارٍ حفظ الراتب...") : uiCopy("حفظ الراتب")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function Rule({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-[3px] bg-muted/50 p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-medium leading-6 text-foreground">{value}</dd>
    </div>
  );
}
