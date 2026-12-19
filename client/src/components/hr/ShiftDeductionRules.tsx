import { useDisplayCopy } from "@/lib/displayCopy";
import { Banknote, Settings2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

export type ShiftDeductionValues = {
  allowedDelayMinutes: number;
  lateDeductionPerMinute: number;
  earlyLeaveDeductionPerMinute: number;
  absentDeductionDays: number;
  overtimePricePerHour: number;
};
export type AttendanceEngineRules = {
  lateCountMode: "after_grace" | "from_start";
  earlyLeaveGraceMinutes: number;
  overtimeMinMinutes: number;
};
type StoredRules = {
  lateDeductionPerMinute?: number | null;
  earlyLeaveDeductionPerMinute?: number | null;
  absentDeductionDays?: number | string | null;
  overtimePricePerHour?: number | null;
};

// These existing columns are signed MySQL INTs, not fractional currency amounts.
const MAX_SHIFT_RATE = 2_147_483_647;

export function validateShiftDeductions(value: ShiftDeductionValues): string | null {
  if (!Number.isInteger(value.allowedDelayMinutes) || value.allowedDelayMinutes < 0 || value.allowedDelayMinutes > 120) {
    return "مهلة التأخير يجب أن تكون عدداً صحيحاً بين 0 و120 دقيقة.";
  }
  for (const [label, amount] of [
    ["خصم التأخير لكل دقيقة", value.lateDeductionPerMinute],
    ["خصم الخروج المبكر لكل دقيقة", value.earlyLeaveDeductionPerMinute],
    ["سعر ساعة الإضافي", value.overtimePricePerHour],
  ] as const) {
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_SHIFT_RATE) {
      return `${label}: أدخل مبلغاً صحيحاً من 0 إلى ${MAX_SHIFT_RATE.toLocaleString("en-US")} دون كسور.`;
    }
  }
  const absence = value.absentDeductionDays;
  if (!Number.isFinite(absence) || absence < 0 || absence > 5 || Math.abs(absence * 10 - Math.round(absence * 10)) > 0.000001) {
    return "خصم الغياب يجب أن يكون بين 0 و5 أيام أجر، بمنزلة عشرية واحدة كحد أقصى.";
  }
  return null;
}

function storedNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}
export function shiftMinuteRateLabel(value: number | null | undefined): string {
  const amount = storedNumber(value);
  return amount === null ? "غير متاح" : amount === 0 ? "لا خصم نقدي · 0" : `${amount.toLocaleString("en-US")} / دقيقة محسوبة`;
}

export function ShiftDeductionSummary({ rules }: { rules: StoredRules }) {
  const uiCopy = useDisplayCopy();
  const absence = storedNumber(rules.absentDeductionDays);
  const overtime = storedNumber(rules.overtimePricePerHour);
  return (
    <section aria-label={uiCopy("قواعد الخصم المحفوظة")} className="space-y-3 border-t border-border pt-4">
      <h4 className="flex items-center gap-2 text-sm font-bold text-foreground">
        <Banknote className="h-4 w-4 shrink-0 text-[#b65422]" strokeWidth={1.8} />{uiCopy(" قواعد الخصم")}</h4>
      <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        <Rule label={uiCopy("التأخير")} value={shiftMinuteRateLabel(rules.lateDeductionPerMinute)} />
        <Rule label={uiCopy("الخروج المبكر")} value={shiftMinuteRateLabel(rules.earlyLeaveDeductionPerMinute)} />
        <Rule label={uiCopy("الغياب لكل يوم")} value={absence === null ? "غير متاح" : absence === 0 ? "لا خصم للغياب · 0" : `${absence.toLocaleString("en-US")} × أجر يوم`} />
        <Rule label={uiCopy("أجر الإضافي")} value={overtime === null ? "غير متاح" : overtime === 0 ? "أجر الساعة × 1.5 · تلقائي" : `${overtime.toLocaleString("en-US")} / ساعة محسوبة`} />
      </dl>
      <p className="text-xs leading-5 text-muted-foreground">{uiCopy("المبالغ بوحدة عملة راتب الموظف؛ أجر اليوم = الراتب الأساسي ÷ 30، مقرباً لأقرب وحدة. تغيير القواعد لا يغيّر كشفاً محفوظاً.")}</p>
    </section>
  );
}

export function ShiftEngineRulesNotice({ rules, onOpenSettings }: { rules?: AttendanceEngineRules; onOpenSettings?: () => void }) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  return (
    <aside aria-label={text("كيف تُحتسب دقائق الخصم", "How deduction minutes are counted")} className="counter-panel milon-v8-panel space-y-3 rounded-[12px] bg-[var(--milon-surface)] p-4 text-base leading-6">
      <p className="flex items-start gap-2 font-semibold text-foreground"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--milon-muted)]" strokeWidth={1.8} aria-hidden="true" />{text("كيف تُحتسب دقائق الخصم؟", "How are deduction minutes counted?")}</p>
      <p className="text-muted-foreground">{text("مهلة التأخير تحددها كل وردية. إذا لم يتجاوزها الموظف، فلا دقائق تأخير تُخصم. مبلغ الدقيقة لا يغيّر طريقة احتساب الوقت.", "Each shift defines its lateness grace period. No lateness minutes are deducted within it. The per-minute amount does not change time calculation.")}</p>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Rule label={text("طريقة عدّ التأخير · إعداد المتجر", "Lateness count · store setting")} value={rules ? rules.lateCountMode === "after_grace" ? text("الدقائق بعد مهلة الوردية فقط", "Only minutes after the shift grace period") : text("كامل التأخير من البداية عند تجاوز المهلة", "All lateness from the start once grace is exceeded") : text("من إعدادات البصمة؛ القيمة غير متاحة هنا", "From attendance settings; unavailable here")} />
        <Rule label={text("سماح الخروج المبكر · إعداد المتجر", "Early departure grace · store setting")} value={rules ? text(uiCopy`${rules.earlyLeaveGraceMinutes} دقيقة؛ عند التجاوز يُحسب كامل الخروج المبكر`, `${rules.earlyLeaveGraceMinutes} minutes; all early departure counts once exceeded`) : text("من إعدادات البصمة؛ عند التجاوز تُحسب كامل الدقائق", "From attendance settings; all minutes count once exceeded")} />
        <Rule label={text("الحد الأدنى للإضافي · إعداد المتجر", "Minimum overtime · store setting")} value={rules ? text(uiCopy`${rules.overtimeMinMinutes} دقيقة؛ أقل منها لا يُحتسب إضافي`, `${rules.overtimeMinMinutes} minutes; shorter durations do not count as overtime`) : text("من إعدادات البصمة، وليس من مبلغ ساعة الإضافي", "From attendance settings, not the hourly overtime amount")} />
      </dl>
      {onOpenSettings && <Button type="button" variant="outline" className="h-12 gap-2 rounded-[10px]" onClick={onOpenSettings}><Settings2 className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />{text("تعديل إعدادات محرك البصمة", "Edit attendance engine settings")}</Button>}
      <p className="text-muted-foreground">{text("التأخير الطويل يتبع قواعد المحرك الحالية، مستقلاً عن مبلغ خصم الدقيقة. فقدان بصمة الانصراف يحتاج معالجة وتصحيحاً إدارياً من متابعة الحضور؛ لا يُعامل كغياب أو نصف يوم تلقائياً ولا يُفترض منه انصراف مبكر أو عمل إضافي. لا يغيّر ذلك الدليل المالي التاريخي المحفوظ.", "Long lateness follows the current engine rules independently of the per-minute amount. Missing checkout requires review and an administrative correction in attendance follow-up. It is not automatic absence or half day, and early departure or overtime is not assumed. Stored historical financial evidence remains unchanged.")}</p>
      <p className="text-sm leading-6 text-muted-foreground">{text("هذه إعدادات عامة لكل المتجر؛ تعديلها يتطلب صلاحية إدارة البصمة. أما مبالغ الخصم فتُعدّل بصلاحية إدارة الورديات.", "These settings apply store-wide and require attendance management permission. Deduction amounts require shift management permission.")}</p>
    </aside>
  );
}

export function ShiftDeductionFields({ value, onChange, disabled }: {
  value: ShiftDeductionValues;
  onChange: (patch: Partial<ShiftDeductionValues>) => void;
  disabled: boolean;
}) {
  const uiCopy = useDisplayCopy();
  return (
    <fieldset aria-describedby="shift-deductions-help" className="space-y-4 rounded-[3px] border border-border bg-muted/20 p-4 sm:p-5" disabled={disabled}>
      <legend className="px-2 text-base font-bold text-[#112b4f] dark:text-white">{uiCopy("قواعد الراتب والخصم من البصمة")}</legend>
      <p id="shift-deductions-help" className="text-sm leading-6 text-muted-foreground">{uiCopy("أدخل المبلغ الذي يُخصم عن كل دقيقة محسوبة، بوحدة عملة راتب الموظف. الصفر يعني لا خصم نقدي؛ لا يعني تجاهل التأخير في كشف البصمة.")}</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <NumberField id="shift-delay-minutes" label={uiCopy("مهلة التأخير (دقيقة)")} value={value.allowedDelayMinutes} max={120} onChange={allowedDelayMinutes => onChange({ allowedDelayMinutes })} help="حتى هذه المهلة لا يُحسب تأخير. بعد تجاوزها تُطبق طريقة العدّ من إعدادات البصمة العامة." />
        <NumberField id="shift-late-deduction" label={uiCopy("خصم التأخير لكل دقيقة")} value={value.lateDeductionPerMinute} max={MAX_SHIFT_RATE} onChange={lateDeductionPerMinute => onChange({ lateDeductionPerMinute })} help="الخصم = دقائق التأخير المحتسبة × مبلغ الدقيقة. القيمة 0 تلغي هذا الخصم النقدي فقط." />
        <NumberField id="shift-early-deduction" label={uiCopy("خصم الخروج المبكر لكل دقيقة")} value={value.earlyLeaveDeductionPerMinute} max={MAX_SHIFT_RATE} onChange={earlyLeaveDeductionPerMinute => onChange({ earlyLeaveDeductionPerMinute })} help="الخصم = دقائق الخروج المبكر المحتسبة × مبلغ الدقيقة، بعد تطبيق السماح العام للمتجر." />
        <NumberField id="shift-absent-deduction" label={uiCopy("خصم الغياب (عدد أيام الأجر)")} value={value.absentDeductionDays} max={5} step={0.1} onChange={absentDeductionDays => onChange({ absentDeductionDays })} help="لكل يوم غياب: 1 يعني أجر يوم، و0.5 نصف أجر يوم، و0 لا خصم غياب. أجر اليوم = الراتب الأساسي ÷ 30، مقرباً لأقرب وحدة." />
      </div>
      <div className="border-t border-border pt-4">
        <h4 className="font-semibold text-foreground">{uiCopy("العمل الإضافي")}</h4>
        <div className="mt-3 max-w-md"><NumberField id="shift-overtime-price" label={uiCopy("سعر الإضافي لكل ساعة")} value={value.overtimePricePerHour} max={MAX_SHIFT_RATE} onChange={overtimePricePerHour => onChange({ overtimePricePerHour })} help="مبلغ موجب يحدد سعر الساعة. عند 0 يستخدم الخادم أجر الساعة الأساسي × 1.5، ولا يوقف الإضافي. الحد الأدنى للدقائق من إعدادات البصمة العامة." /></div>
      </div>
      <div className="space-y-2 border-t border-border pt-4 text-sm leading-6 text-muted-foreground">
        <p>{uiCopy("الإجازة المعتمدة غير المدفوعة تُخصم بأجر اليوم مستقلاً، ولا تتبع مضاعف عقوبة الغياب. صافي الراتب يتأثر أيضاً بالمكافآت والعقوبات والسلف.")}</p>
        <p className="font-medium text-foreground">{uiCopy("تُطبق هذه القواعد عند إصدار كشف رواتب جديد في الخادم من نتائج البصمات المقبولة فقط. الحفظ لا يصرف أموالاً ولا يعيد كتابة كشف محفوظ أو مدفوع.")}</p>
      </div>
    </fieldset>
  );
}

function NumberField({ id, label, value, max, step = 1, help, onChange }: {
  id: string; label: string; value: number; max: number; step?: number; help: string; onChange: (value: number) => void;
}) {
  return (
    <div className="min-w-0">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" inputMode={step === 1 ? "numeric" : "decimal"} min={0} max={max} step={step} dir="ltr" value={Number.isNaN(value) ? "" : value} onChange={event => onChange(event.target.value === "" ? Number.NaN : Number(event.target.value))} aria-describedby={`${id}-help`} className="mt-2 h-12 text-left text-base tabular-nums" />
      <p id={`${id}-help`} className="mt-2 text-xs leading-5 text-muted-foreground">{help}</p>
    </div>
  );
}
function Rule({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 rounded-[3px] bg-muted/50 p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold leading-6 text-foreground">{value}</dd></div>;
}
