import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

/** Optional owner-only commercial decision. No policy is selected or applied
 * implicitly. Server permissions and feature gate remain authoritative. */
export function WarrantyCoverageControls({ warrantyId, onSaved }: { warrantyId?: string; onSaved: () => void }) {
  const { text, isRtl } = useWorkspaceLanguage();
  const capabilities = trpc.warranties.coverageCapabilities.useQuery(undefined, { retry: false });
  const [open, setOpen] = useState(false);
  const [policy, setPolicy] = useState<"" | "single_claim" | "until_expiry">("");
  const [maintenanceId, setMaintenanceId] = useState("");
  const [days, setDays] = useState(30);
  const [reason, setReason] = useState("");
  const [conditions, setConditions] = useState("");
  const done = () => { setOpen(false); onSaved(); };
  const configure = trpc.warranties.configureCoverage.useMutation({ onSuccess: done });
  const service = trpc.warranties.createServiceWarranty.useMutation({ onSuccess: done });
  const pending = configure.isPending || service.isPending;
  const error = configure.error?.message || service.error?.message;
  if (!capabilities.data?.enabled || !capabilities.data.canConfigure) return null;
  const submit = () => {
    if (!policy || pending || reason.trim().length < 5) return;
    if (warrantyId) configure.mutate({ warrantyId, policy, reason: reason.trim() });
    else service.mutate({ maintenanceId: maintenanceId.trim(), policy, durationDays: days, conditions: conditions.trim(), reason: reason.trim() });
  };
  return <>
    <Button variant="outline" onClick={() => { setOpen(true); setPolicy(""); configure.reset(); service.reset(); }}>
      {warrantyId ? text("اعتماد سياسة التغطية", "Approve coverage policy") : text("ضمان خدمة صيانة", "Maintenance service warranty")}
    </Button>
    <Dialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }}>
      <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-lg max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{warrantyId ? text("سياسة تغطية ضمان البيع", "Sale warranty coverage policy") : text("إصدار ضمان خدمة بلا فاتورة بيع", "Issue service warranty without a sale")}</DialogTitle>
          <DialogDescription>{text("قرار تجاري موثق للمالك. السياسة غير قابلة للاستبدال؛ الاسترداد والاستبدال حلان نهائيان. لا ينشئ هذا الإجراء إيراداً أو حركة نقدية.", "Documented owner decision. The policy cannot be overwritten; refund and replacement are final. This creates no revenue or cash movement.")}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={pending} className="space-y-3">
          <label className="block space-y-1"><span>{text("سياسة التغطية", "Coverage policy")}</span>
            <select className="w-full rounded-md border bg-background p-2" value={policy} onChange={event => setPolicy(event.target.value as typeof policy)}>
              <option value="">{text("اختر سياسة صريحة", "Select an explicit policy")}</option>
              <option value="single_claim">{text("مطالبة واحدة", "Single claim")}</option>
              <option value="until_expiry">{text("عودة إصلاح متعددة حتى نهاية المدة", "Repeat repaired claims until expiry")}</option>
            </select>
          </label>
          {!warrantyId && <>
            <label className="block space-y-1"><span>{text("معرف الصيانة الأصلية المعتمدة", "Approved original maintenance ID")}</span><Input dir="ltr" value={maintenanceId} onChange={event => setMaintenanceId(event.target.value)} /></label>
            <label className="block space-y-1"><span>{text("مدة الضمان بالأيام", "Warranty duration in days")}</span><Input type="number" min={1} max={3650} value={days} onChange={event => setDays(Number(event.target.value))} /></label>
            <label className="block space-y-1"><span>{text("نطاق وشروط الخدمة المشمولة", "Covered service scope and conditions")}</span><Textarea dir="auto" maxLength={2000} value={conditions} onChange={event => setConditions(event.target.value)} /></label>
          </>}
          <label className="block space-y-1"><span>{text("سبب اعتماد المالك", "Owner approval reason")}</span><Textarea dir="auto" maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></label>
          {error && <p role="alert">{error}</p>}
          <Button disabled={pending || !policy || reason.trim().length < 5 || (!warrantyId && (!maintenanceId.trim() || !Number.isInteger(days) || days < 1 || days > 3650 || conditions.trim().length < 5))} onClick={submit}>{pending ? text("جارٍ الاعتماد...", "Confirming...") : text("اعتماد موثق", "Confirm documented decision")}</Button>
        </fieldset>
      </DialogContent>
    </Dialog>
  </>;
}
