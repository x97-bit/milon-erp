import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useMemo, useState } from "react";
import { CheckCircle2, Clipboard, ExternalLink, MessageCircle, RefreshCw, Send, XCircle } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

type Target = { id: string; deviceModel: string; status: string };

export function MaintenanceEngagementPanel({ open, onOpenChange, target, canManage, onChanged }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: Target | null;
  canManage: boolean;
  onChanged?: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const statusLabels: Record<string, string> = { prepared: uiCopy("مهيأة"), sent: uiCopy("تم الإرسال"), delivered: uiCopy("تم التسليم"), failed: uiCopy("فشلت") };
  const eventLabels: Record<string, string> = { estimate: uiCopy("عرض السعر"), status: uiCopy("تحديث الحالة"), parts: uiCopy("انتظار القطعة"), ready: uiCopy("جاهز للاستلام"), reminder: uiCopy("تذكير الاستلام") };
  const { text, isRtl } = useWorkspaceLanguage();
  const utils = trpc.useUtils();
  const [channel, setChannel] = useState<"whatsapp" | "sms" | "manual">("whatsapp");
  const [eventType, setEventType] = useState<"estimate" | "status" | "parts" | "ready" | "reminder">("status");
  const [prepared, setPrepared] = useState<{ communicationId: string; actionUrl: string | null; messageBody: string; recipientMasked: string } | null>(null);
  const [failureMessage, setFailureMessage] = useState("");

  const communications = trpc.maintenanceEngagement.communicationList.useQuery({ maintenanceId: target?.id || "" }, { enabled: open && Boolean(target?.id) });
  const estimates = trpc.externalMaintenance.estimateList.useQuery({ id: target?.id || "" }, { enabled: open && Boolean(target?.id) });
  const currentEstimate = useMemo(() => estimates.data?.find((estimate: any) => ["sent", "approved"].includes(estimate.status)) || null, [estimates.data]);

  const refresh = async () => {
    await communications.refetch();
    onChanged?.();
  };

  const prepare = trpc.maintenanceEngagement.prepareCommunication.useMutation({
    onSuccess: (result) => { setPrepared(result); setFailureMessage(""); toast.success(uiCopy("تمت تهيئة الرسالة وتسجيل المحاولة")); },
    onError: (error) => toast.error(error.message),
  });
  const confirm = trpc.maintenanceEngagement.confirmCommunication.useMutation({
    onSuccess: async (_, variables) => { toast.success(variables.outcome === "sent" ? uiCopy("تم تثبيت الإرسال") : uiCopy("تم توثيق فشل المحاولة")); setPrepared(null); setFailureMessage(""); await refresh(); },
    onError: (error) => toast.error(error.message),
  });

  const prepareMessage = (retryOfCommunicationId?: string) => {
    if (!target) return;
    prepare.mutate({ maintenanceId: target.id, channel, eventType, estimateId: eventType === "estimate" ? currentEstimate?.id : undefined, retryOfCommunicationId });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { onOpenChange(next); if (!next) { setPrepared(null); setFailureMessage(""); } }}>
      <DialogContent dir={isRtl ? "rtl" : "ltr"} className="milon-v8-dialog-body max-h-[calc(100dvh-2rem)] sm:max-w-3xl overflow-y-auto rounded-2xl">
        <DialogHeader className="text-start">
          <DialogTitle className="flex items-center gap-2"><MessageCircle className="h-5 w-5 text-[var(--milon-action)]" /> {text("التواصل وتتبع الزبون", "Customer communication and tracking")}</DialogTitle>
          <DialogDescription>{target?.deviceModel}{uiCopy(" · رقم الطلب ")}<span dir="ltr">{target?.id}</span></DialogDescription>
        </DialogHeader>

        <section className="border border-[var(--counter-line)] bg-[var(--counter-bar)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="font-bold text-slate-900">{uiCopy("بوابة متابعة آمنة")}</p><p className="mt-1 text-sm leading-6 text-slate-600">{uiCopy("يرسل الرابط العام فقط؛ يتحقق الزبون برقم الطلب وآخر 4 أرقام من هاتفه، والجلسة صالحة 15 دقيقة.")}</p></div>
            <Button variant="outline" size="sm" className="counter-action-secondary" onClick={() => navigator.clipboard.writeText(`${window.location.origin}/repair-tracking`).then(() => toast.success(uiCopy("تم نسخ رابط التتبع")))}><Clipboard className="ml-2 h-4 w-4" />{uiCopy(" نسخ الرابط")}</Button>
          </div>
        </section>

        {canManage && (
          <section className="milon-v8-panel space-y-4 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="maintenance-communication-event">{uiCopy("نوع الرسالة")}</Label><Select value={eventType} onValueChange={(value: typeof eventType) => setEventType(value)}><SelectTrigger id="maintenance-communication-event"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="status">{uiCopy("تحديث الحالة")}</SelectItem><SelectItem value="estimate">{uiCopy("عرض السعر")}</SelectItem><SelectItem value="parts">{uiCopy("انتظار القطعة")}</SelectItem><SelectItem value="ready">{uiCopy("جاهز للاستلام")}</SelectItem><SelectItem value="reminder">{uiCopy("تذكير الاستلام")}</SelectItem></SelectContent></Select>{eventType === "estimate" && !currentEstimate && <p className="text-xs text-amber-700">{uiCopy("لا يوجد عرض مرسل أو معتمد لهذا الطلب.")}</p>}</div>
              <div className="space-y-2"><Label htmlFor="maintenance-communication-channel">{uiCopy("القناة")}</Label><Select value={channel} onValueChange={(value: typeof channel) => setChannel(value)}><SelectTrigger id="maintenance-communication-channel"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="whatsapp">{uiCopy("واتساب يدوي موثق")}</SelectItem><SelectItem value="sms">{uiCopy("رسالة SMS من الجهاز")}</SelectItem><SelectItem value="manual">{uiCopy("نسخ الرسالة يدوياً")}</SelectItem></SelectContent></Select></div>
            </div>
            <Button className="counter-action-primary" onClick={() => prepareMessage()} disabled={prepare.isPending || (eventType === "estimate" && !currentEstimate)}><Send className="ml-2 h-4 w-4" /> {prepare.isPending ? uiCopy("جاري التهيئة…") : uiCopy("تهيئة رسالة وتسجيل محاولة")}</Button>
          </section>
        )}

        {prepared && (
          <section className="space-y-3 border border-emerald-200 bg-emerald-50/50 p-4">
            <div className="flex items-center justify-between gap-3"><p className="font-bold text-emerald-900">{uiCopy("الرسالة مهيأة إلى ")}{prepared.recipientMasked}</p>{prepared.actionUrl && <Button asChild size="sm"><a href={prepared.actionUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="ml-2 h-4 w-4" />{uiCopy(" فتح القناة")}</a></Button>}</div>
            <Textarea readOnly value={prepared.messageBody} className="min-h-32 bg-white" aria-label={uiCopy("نص رسالة الصيانة المهيأة")} />
            <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => navigator.clipboard.writeText(prepared.messageBody).then(() => toast.success(uiCopy("تم نسخ الرسالة")))}><Clipboard className="ml-2 h-4 w-4" />{uiCopy(" نسخ")}</Button><Button onClick={() => confirm.mutate({ communicationId: prepared.communicationId, outcome: "sent" })} disabled={confirm.isPending}><CheckCircle2 className="ml-2 h-4 w-4" />{uiCopy(" تأكيد الإرسال")}</Button></div>
            <Label htmlFor="maintenance-communication-failure">{text("سبب فشل إرسال الرسالة", "Reason message sending failed")}</Label>
            <div className="grid gap-2 border-t border-emerald-200 pt-3 sm:grid-cols-[1fr_auto]"><Textarea id="maintenance-communication-failure" name="failureMessage" value={failureMessage} onChange={(event) => setFailureMessage(event.target.value)} placeholder={uiCopy("إن تعذر الإرسال، اكتب السبب للتدقيق وإعادة المحاولة")} maxLength={1000} /><Button variant="destructive" disabled={confirm.isPending || failureMessage.trim().length < 3} onClick={() => confirm.mutate({ communicationId: prepared.communicationId, outcome: "failed", failureMessage: failureMessage.trim() })}><XCircle className="ml-2 h-4 w-4" />{uiCopy(" تثبيت الفشل")}</Button></div>
          </section>
        )}

        <section className="space-y-3">
          <div className="flex items-center justify-between"><h3 className="font-bold">{uiCopy("سجل المحاولات")}</h3><Button variant="ghost" size="sm" onClick={() => communications.refetch()}><RefreshCw className="ml-2 h-4 w-4" />{uiCopy(" تحديث")}</Button></div>
          {communications.isLoading ? <div className="flex items-center gap-2 rounded-xl border p-5 text-sm text-slate-500"><Spinner className="h-4 w-4" />{uiCopy(" تحميل السجل…")}</div> : communications.error ? <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{communications.error.message}</div> : !communications.data?.length ? <div className="rounded-xl border border-dashed p-6 text-center text-sm text-slate-500">{uiCopy("لا توجد محاولات تواصل مسجلة بعد.")}</div> : <div className="space-y-2">{communications.data.map((item: any) => <div key={item.id} className="rounded-xl border bg-card p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><Badge variant="outline">{eventLabels[item.eventType] || item.eventType}</Badge><Badge className={item.status === "sent" ? "bg-emerald-600" : item.status === "failed" ? "bg-red-600" : "bg-slate-600"}>{statusLabels[item.status] || item.status}</Badge><span className="text-xs text-muted-foreground">{uiCopy("المحاولة ")}{item.attemptCount}</span></div><time className="text-xs text-muted-foreground">{new Date(item.createdAt).toLocaleString("ar-IQ-u-nu-latn")}</time></div><p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{item.messageBody}</p>{item.failureMessage && <p className="mt-2 text-sm text-red-700">{uiCopy("سبب الفشل: ")}{item.failureMessage}</p>}{canManage && item.status === "failed" && <Button variant="outline" size="sm" className="mt-3" onClick={() => prepareMessage(item.id)} disabled={prepare.isPending}><RefreshCw className="ml-2 h-4 w-4" />{uiCopy(" إعادة المحاولة")}</Button>}</div>)}</div>}
        </section>
      </DialogContent>
    </Dialog>
  );
}
