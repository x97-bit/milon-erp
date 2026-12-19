import { useDisplayCopy } from "@/lib/displayCopy";
import React from "react";
import { Camera, ShieldCheck } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

export type MaintenanceIntakeValues = {
  intakeScreenCondition: "good" | "scratched" | "cracked" | "unknown";
  intakeBodyCondition: "good" | "scratched" | "dented" | "damaged" | "unknown";
  intakePowersOn: boolean;
  intakeLiquidDamage: boolean;
  intakeAccessories: string;
  intakeNotes: string;
  privacyAcknowledged: boolean;
  backupConfirmed: boolean;
  simRemovedConfirmed: boolean;
  repairModeConfirmed: boolean;
  deviceLockRemovedConfirmed: boolean;
};

export function MaintenanceIntakeChecklist({ values, multiMode, selectedFiles, onChange, onFilesChange }: {
  values: MaintenanceIntakeValues;
  multiMode: boolean;
  selectedFiles: File[];
  onChange: (patch: Partial<MaintenanceIntakeValues>) => void;
  onFilesChange: (files: File[]) => void;
}) {
  const uiCopy = useDisplayCopy();
  const { isRtl, text } = useWorkspaceLanguage();
  return (
    <section className="counter-panel milon-v8-panel space-y-4 rounded-xl p-4" aria-labelledby="maintenance-intake-title">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 bg-[var(--counter-navy)] p-2 text-white"><ShieldCheck className="h-4 w-4" /></div>
        <div><h3 id="maintenance-intake-title" className="font-semibold text-foreground">{uiCopy("فحص الاستلام والخصوصية")}</h3><p className="text-xs text-muted-foreground">{uiCopy("وثّق حالة الجهاز والملحقات فقط. لا تكتب رمز القفل أو كلمة مرور الحساب.")}</p></div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div><Label htmlFor="intake-screen-condition">{uiCopy("حالة الشاشة *")}</Label><Select value={values.intakeScreenCondition} onValueChange={(value: MaintenanceIntakeValues["intakeScreenCondition"]) => onChange({ intakeScreenCondition: value })}><SelectTrigger id="intake-screen-condition" className="mt-1 h-11"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="good">{uiCopy("سليمة")}</SelectItem><SelectItem value="scratched">{uiCopy("خدوش")}</SelectItem><SelectItem value="cracked">{uiCopy("مكسورة")}</SelectItem><SelectItem value="unknown">{uiCopy("غير مفحوصة")}</SelectItem></SelectContent></Select></div>
        <div><Label htmlFor="intake-body-condition">{uiCopy("حالة الهيكل *")}</Label><Select value={values.intakeBodyCondition} onValueChange={(value: MaintenanceIntakeValues["intakeBodyCondition"]) => onChange({ intakeBodyCondition: value })}><SelectTrigger id="intake-body-condition" className="mt-1 h-11"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="good">{uiCopy("سليم")}</SelectItem><SelectItem value="scratched">{uiCopy("خدوش")}</SelectItem><SelectItem value="dented">{uiCopy("انبعاج")}</SelectItem><SelectItem value="damaged">{uiCopy("متضرر")}</SelectItem><SelectItem value="unknown">{uiCopy("غير مفحوص")}</SelectItem></SelectContent></Select></div>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Check id="intake-powers-on" label={uiCopy("الجهاز يعمل")} checked={values.intakePowersOn} onChange={(checked) => onChange({ intakePowersOn: checked })} />
        <Check id="intake-liquid-damage" label={uiCopy("توجد آثار سوائل")} checked={values.intakeLiquidDamage} onChange={(checked) => onChange({ intakeLiquidDamage: checked })} />
      </div>
      <div><Label htmlFor="intake-accessories">{uiCopy("الملحقات المستلمة")}</Label><Input id="intake-accessories" name="intakeAccessories" value={values.intakeAccessories} onChange={(event) => onChange({ intakeAccessories: event.target.value })} className="mt-1 h-11" placeholder={uiCopy("شاحن، غطاء، شريحة...")} /></div>
      <div><Label htmlFor="intake-notes">{uiCopy("ملاحظات حالة الجهاز")}</Label><Textarea id="intake-notes" name="intakeNotes" value={values.intakeNotes} onChange={(event) => onChange({ intakeNotes: event.target.value })} className="mt-1" rows={2} placeholder={uiCopy("خدش أعلى اليسار، زر الصوت ضعيف...")} /></div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Check id="backup-confirmed" label={uiCopy("أكد الزبون وجود نسخة احتياطية أو قبوله بالمخاطر")} checked={values.backupConfirmed} onChange={(checked) => onChange({ backupConfirmed: checked })} />
        <Check id="sim-removed-confirmed" label={uiCopy("تمت إزالة الشريحة والذاكرة الخارجية")} checked={values.simRemovedConfirmed} onChange={(checked) => onChange({ simRemovedConfirmed: checked })} />
        <Check id="repair-mode-confirmed" label={uiCopy("تم تفعيل وضع الصيانة إن كان متاحاً")} checked={values.repairModeConfirmed} onChange={(checked) => onChange({ repairModeConfirmed: checked })} />
        <Check id="device-lock-confirmed" label={uiCopy("تمت إزالة قفل الجهاز عند الحاجة للفحص")} checked={values.deviceLockRemovedConfirmed} onChange={(checked) => onChange({ deviceLockRemovedConfirmed: checked })} />
      </div>
      {!multiMode && <div><Label htmlFor="intake-photos" className="flex items-center gap-2"><Camera className="h-4 w-4" />{uiCopy(" صور الاستلام الخاصة")}</Label><Input id="intake-photos" name="intakePhotos" type="file" accept="image/jpeg,image/png,image/webp" multiple className="mt-1 h-11" onChange={(event) => onFilesChange(Array.from(event.target.files || []).slice(0, 4))} /><p className="mt-1 text-xs text-muted-foreground">{uiCopy("حتى 4 صور، 3MB لكل صورة. مختارة الآن: ")}{selectedFiles.length}{uiCopy(". لا تُفتح إلا لمستخدم مصرح من المتجر.")}</p></div>}
      {!isRtl && <p className="milon-v8-muted text-sm">{text("نص الموافقة المعتمد متاح بالعربية.", "The approved consent text is available in Arabic.")}</p>}
      <label lang="ar" dir="rtl" className="flex items-start gap-3 border border-[var(--counter-line)] bg-[var(--counter-bar)] p-3 text-sm font-medium"><input id="privacy-acknowledged" name="privacyAcknowledged" type="checkbox" className="mt-1" checked={values.privacyAcknowledged} onChange={(event) => onChange({ privacyAcknowledged: event.target.checked })} required /><span>{uiCopy("أقرّ بأن الزبون اطّلع على تعليمات النسخ والخصوصية، وأن المتجر لم يطلب أو يخزن رمز القفل أو كلمة مرور الحساب.")}</span></label>
    </section>
  );
}

function Check({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label htmlFor={id} className="flex min-h-11 items-start gap-2 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] px-3 py-2 text-base"><input id={id} name={id} type="checkbox" className="mt-1" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span>{label}</span></label>;
}
