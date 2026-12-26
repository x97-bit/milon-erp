import { useState, type Dispatch, type SetStateAction } from "react";
import type { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { ShieldCheck, Smartphone, TrendingDown, CalendarPlus, Wrench, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RequiredServiceSelect } from "@/components/maintenance/ServiceNavigation";
import { WarrantyCard } from "@/components/WarrantyCard";
import { WarrantyCoverageControls } from "@/pages/WarrantyCoverageControls";
import { canRunWarrantyAction } from "@/pages/warrantyPermissions";
import { businessDate } from "@shared/businessDate";
import { CreateClaimForm, CreateWarrantyForm } from "./WarrantyForms";
import type { useWarrantyDialogState } from "./useWarrantyDialogState";
import type { useWarrantyWorkflow } from "./useWarrantyWorkflow";
import type { useWarrantyData } from "./useWarrantyData";
import type { WarrantyType } from "./warrantyModel";

export function StatusBadge({ status }: { status: string }) {
  const { text } = useWorkspaceLanguage();
  const config: Record<string, { class: string; label: string }> = {
    active: { class: "milon-v8-status--success", label: text("سارية", "Active") },
    expired: { class: "milon-v8-status--danger", label: text("منتهية", "Expired") },
    voided: { class: "milon-v8-status--danger", label: text("ملغاة", "Voided") },
    claimed: { class: "milon-v8-status--neutral", label: text("مستخدمة", "Claimed") },
    open: { class: "milon-v8-status--neutral", label: text("مفتوحة", "Open") },
    in_progress: { class: "milon-v8-status--warning", label: text("قيد التنفيذ", "In progress") },
    resolved: { class: "milon-v8-status--success", label: text("تم الحل", "Resolved") },
    closed: { class: "milon-v8-status--neutral", label: text("مغلقة", "Closed") },
    pending: { class: "milon-v8-status--warning", label: text("قيد المراجعة", "Pending review") },
    approved: { class: "milon-v8-status--success", label: text("مقبولة", "Approved") },
    rejected: { class: "milon-v8-status--danger", label: text("مرفوضة", "Rejected") },
    partial: { class: "milon-v8-status--warning", label: text("جزئية", "Partial") },
  };
  const c = config[status] || { class: "milon-v8-status--neutral", label: status };
  return <Badge variant="outline" className={`counter-status ${c.class} border`}>{c.label}</Badge>;
}

type ClaimDecisionPayload = { id: string; decision: "approved" } | { id: string; decision: "rejected"; status: "closed"; decisionReason: string };

/** Local review only: preserves the existing approval/rejection payload and awaits the server. */
export function WarrantyClaimDecisionReview({ claim, decision, onSubmit, onClose }: {
  claim: any; decision: "approved" | "rejected"; onSubmit: (payload: ClaimDecisionPayload) => Promise<unknown>; onClose: () => void;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [decisionReason, setDecisionReason] = useState("خارج نطاق الضمان");
  const confirm = async () => {
    if (pending) return;
    if (decision === "rejected" && decisionReason.trim().length < 3) {
      setError(text("أدخل سبب رفض موثقاً من ثلاثة أحرف على الأقل.", "Enter a documented rejection reason of at least three characters."));
      return;
    }
    setPending(true);
    setError("");
    try {
      await onSubmit(decision === "approved" ? { id: claim.id, decision: "approved" } : { id: claim.id, decision: "rejected", status: "closed", decisionReason: decisionReason.trim() });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text("تعذر اعتماد القرار. بقيت المطالبة مفتوحة للمراجعة.", "The decision could not be confirmed. The claim remains available for review."));
    } finally {
      setPending(false);
    }
  };
  return <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
    <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-lg milon-v8-dialog-body" aria-busy={pending}>
      <DialogHeader>
        <DialogTitle>{decision === "approved" ? text("مراجعة الموافقة على المطالبة", "Review claim approval") : text("مراجعة رفض المطالبة", "Review claim rejection")}</DialogTitle>
        <DialogDescription>{decision === "approved" ? text("الموافقة تنشئ طلب صيانة تلقائياً. راجع المشكلة قبل التأكيد.", "Approval automatically creates a maintenance request. Review the issue before confirming.") : text("الرفض يغلق المطالبة بسبب موثق دون إصلاح أو استرداد صوري.", "Rejection closes the claim with a documented reason, without fictional repair or refund.")}</DialogDescription>
      </DialogHeader>
      <div className="space-y-3 min-w-0">
        <p className="font-semibold"><bdi>{claim.claimNumber}</bdi></p>
        <p dir="auto" className="break-words">{claim.warranty?.customerName} · {claim.warranty?.deviceName}</p>
        <p dir="auto" className="whitespace-pre-wrap break-words text-base">{claim.problemDescription}</p>
        {decision === "rejected" && <label className="block space-y-2">
          <span>{text("سبب الرفض الموثق", "Documented rejection reason")}</span>
          <Textarea dir="auto" value={decisionReason} maxLength={2000} disabled={pending} onChange={event => setDecisionReason(event.target.value)} />
        </label>}
        {error && <p role="alert" className="milon-v8-status--danger rounded-xl p-3 break-words">{error}</p>}
      </div>
      <div className="milon-v8-dialog-footer flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={pending} onClick={onClose}>{text("تراجع", "Cancel")}</Button>
        <Button variant={decision === "rejected" ? "destructive" : "default"} disabled={pending} onClick={confirm}>
          {pending ? text("جارٍ اعتماد القرار...", "Confirming decision...") : text("تأكيد القرار", "Confirm decision")}
        </Button>
      </div>
    </DialogContent>
  </Dialog>;
}

type WarrantyDialogsProps = ReturnType<typeof useWarrantyDialogState> & ReturnType<typeof useWarrantyWorkflow> & Pick<ReturnType<typeof useWarrantyData>, "refetchWarranties" | "replacementInventory"> & { uiCopy: ReturnType<typeof useDisplayCopy>; text: (ar: string, en: string) => string; isRtl: boolean; permissions: Parameters<typeof canRunWarrantyAction>[0]; selectedWarranty: any; setSelectedWarranty: Dispatch<SetStateAction<any>>; onDismiss?: () => void; warrantyTypeLabels: Record<WarrantyType, string>; durationOptions: { value: number; label: string }[]; canCreateWarranty: boolean; canCreateClaim: boolean; canExtendWarranty: boolean; canVoidWarranty: boolean };

export function WarrantyDialogs({ uiCopy, text, isRtl, permissions, selectedWarranty, setSelectedWarranty, onDismiss, warrantyTypeLabels, durationOptions, canCreateWarranty, canCreateClaim, canExtendWarranty, canVoidWarranty, refetchWarranties, replacementInventory, decisionTarget, setDecisionTarget, resolutionTarget, setResolutionTarget, resolutionForm, setResolutionForm, showExtendDialog, setShowExtendDialog, extendDays, setExtendDays, extendReason, setExtendReason, showVoidDialog, setShowVoidDialog, voidReason, setVoidReason, showCreateClaim, setShowCreateClaim, showCreateWarranty, setShowCreateWarranty, runAuthorizedWarrantyAction, extendMutation, createWarrantyMutation, voidWarrantyMutation, createClaimMutation, updateClaimMutation, resolveClaimMutation, syncMaintenanceMutation }: WarrantyDialogsProps) {
  return <>
      {decisionTarget && <WarrantyClaimDecisionReview
        key={`${decisionTarget.claim.id}-${decisionTarget.decision}`}
        claim={decisionTarget.claim}
        decision={decisionTarget.decision}
        onClose={() => setDecisionTarget(null)}
        onSubmit={async (payload) => {
          if (!canRunWarrantyAction(permissions, "updateClaim")) throw new Error(text("لا تملك الصلاحية المطلوبة لتنفيذ هذا الإجراء.", "You don't have the required permission to perform this action."));
          await updateClaimMutation.mutateAsync(payload);
        }}
      />}

      <Dialog open={Boolean(resolutionTarget)} onOpenChange={(open) => { if (!open && !resolveClaimMutation.isPending) setResolutionTarget(null); }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="milon-v8-dialog-body max-h-[90dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#b65422]" />
              {text("حل مطالبة الضمان", "Resolve warranty claim")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-5">
            <div className="rounded-xl border border-[#e2c1aa] bg-[#fdf6f0] p-3 text-sm text-[#6b3518]">
              {text("الاستبدال أو الاسترداد حل بديل لمسار الإصلاح. إذا كانت المطالبة مرتبطة بصيانة نشطة، ألغِ الصيانة أولاً بسبب موثق كي تُعاد الحجوزات والقطع بصورة صحيحة.", "Replacement or refund is an alternative to repair. If active maintenance is linked, cancel it first with a documented reason so reservations and parts are returned correctly.")}</div>

            <div className="grid gap-3 sm:grid-cols-2">
              <button type="button" aria-pressed={resolutionForm.resolution === "replaced"} onClick={() => setResolutionForm((current) => ({ ...current, resolution: "replaced" }))} className={`rounded-xl border p-4 text-start transition-colors ${resolutionForm.resolution === "replaced" ? "border-primary bg-[var(--milon-selected)]" : "hover:bg-[var(--milon-hover)]"}`}>
                <Smartphone className="mb-2 h-5 w-5 text-primary" />
                <p className="font-semibold">{text("استبدال من المخزون", "Replacement from inventory")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{text("صرف جهاز أو ملحق فعلي وتثبيت كلفته المصدرية", "Issue an actual device or accessory and record its source cost")}</p>
              </button>
              <button type="button" aria-pressed={resolutionForm.resolution === "refunded"} onClick={() => setResolutionForm((current) => ({ ...current, resolution: "refunded" }))} className={`rounded-xl border p-4 text-start transition-colors ${resolutionForm.resolution === "refunded" ? "border-[#b65422] bg-[#fdf6f0]" : "hover:bg-[var(--milon-hover)]"}`}>
                <TrendingDown className="mb-2 h-5 w-5 text-[#8e451c]" />
                <p className="font-semibold">{text("استرداد مالي", "Financial refund")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{text("مصروف قاصة وقيد يومية ضمن سقف أصل البيع", "Cash-register expense and journal entry within the original sale limit")}</p>
              </button>
            </div>

            {resolutionForm.resolution === "replaced" ? (
              <div>
                <label htmlFor="warranty-resolution-inventory" className="mb-1.5 block text-sm font-medium">{text("صنف الاستبدال", "Replacement item")}</label>
                <Select value={resolutionForm.inventoryId || "none"} onValueChange={(value) => setResolutionForm((current) => ({ ...current, inventoryId: value === "none" ? "" : value }))}>
                  <SelectTrigger id="warranty-resolution-inventory" className="h-11"><SelectValue placeholder={text("اختر من مخزون المتجر", "Choose from store inventory")} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{text("اختر الصنف", "Choose an item")}</SelectItem>
                    {replacementInventory.map((item: any) => <SelectItem key={item.id} value={item.id}>{item.name}{item.model ? ` — ${item.model}` : ""}{item.imei ? ` · ${item.imei}` : ""} · {text("متاح", "Available")} {Number(item.availableQuantity || 0)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[#e2c1aa] bg-[#fdf6f0] px-3 py-2 text-sm text-[#6b3518] sm:col-span-2">{text("الاسترداد المباشر مخصص للبيع النقدي أو الإلكتروني المحصل. البيع الآجل أو الأقساط أو التوصيل يُسوّى من مسار إرجاع البيع حتى لا يُصرف مبلغ غير محصل.", "Direct refunds apply to collected cash or electronic sales. Credit, installment or delivery sales are settled through the sale-return workflow to avoid refunding an uncollected amount.")}</div>
                <div><label htmlFor="warranty-refund-amount" className="mb-1.5 block text-sm font-medium">{text("مبلغ الاسترداد د.ع", "Refund amount (IQD)")}</label><Input id="warranty-refund-amount" name="warrantyRefundAmount" type="number" min={1} value={resolutionForm.refundAmount || ""} onChange={(event) => setResolutionForm((current) => ({ ...current, refundAmount: Number(event.target.value) || 0 }))} /></div>
                <div><label htmlFor="warranty-refund-method" className="mb-1.5 block text-sm font-medium">{text("طريقة الاسترداد", "Refund method")}</label><Select value={resolutionForm.refundPaymentMethod} onValueChange={(value: "cash" | "electronic") => setResolutionForm((current) => ({ ...current, refundPaymentMethod: value }))}><SelectTrigger id="warranty-refund-method"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="cash">{text("نقدي من القاصة", "Cash from register")}</SelectItem><SelectItem value="electronic">{text("إلكتروني", "Electronic")}</SelectItem></SelectContent></Select></div>
                <div className="sm:col-span-2"><label htmlFor="warranty-refund-reference" className="mb-1.5 block text-sm font-medium">{text("المرجع", "Reference")}</label><Input id="warranty-refund-reference" name="warrantyRefundReference" value={resolutionForm.refundReference} onChange={(event) => setResolutionForm((current) => ({ ...current, refundReference: event.target.value }))} placeholder={resolutionForm.refundPaymentMethod === "electronic" ? text("مرجع التحويل مطلوب", "Transfer reference required") : text("مرجع سند الصرف اختياري", "Expense voucher reference (optional)")} /></div>
              </div>
            )}

            <div><label htmlFor="warranty-resolution-notes" className="mb-1.5 block text-sm font-medium">{text("تفاصيل الحل", "Resolution details")}</label><Textarea id="warranty-resolution-notes" name="warrantyResolutionNotes" className="min-h-24" value={resolutionForm.resolutionNotes} onChange={(event) => setResolutionForm((current) => ({ ...current, resolutionNotes: event.target.value }))} placeholder={text("لماذا اختير هذا الحل وما الذي سُلّم للزبون؟", "Why was this resolution chosen and what was handed to the customer?")} /></div>
            <div><label htmlFor="warranty-resolution-evidence" className="mb-1.5 block text-sm font-medium">{text("دليل موافقة/استلام الزبون", "Customer approval/receipt evidence")}</label><Textarea id="warranty-resolution-evidence" name="warrantyResolutionEvidence" className="min-h-20" value={resolutionForm.resolutionEvidence} onChange={(event) => setResolutionForm((current) => ({ ...current, resolutionEvidence: event.target.value }))} placeholder={text("رقم سند، رسالة موثقة، أو وصف الإقرار الموقع", "Voucher number, documented message or signed acknowledgment description")} /></div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setResolutionTarget(null)} disabled={resolveClaimMutation.isPending}>{text("تراجع", "Cancel")}</Button>
              <Button
                onClick={() => runAuthorizedWarrantyAction("resolveClaim", () => {
                  if (!resolutionTarget) return;
                  resolveClaimMutation.mutate({
                    id: resolutionTarget.id,
                    resolution: resolutionForm.resolution,
                    resolutionNotes: resolutionForm.resolutionNotes,
                    resolutionEvidence: resolutionForm.resolutionEvidence,
                    ...(resolutionForm.resolution === "replaced" ? { inventoryId: resolutionForm.inventoryId } : { refundAmount: resolutionForm.refundAmount, refundPaymentMethod: resolutionForm.refundPaymentMethod, refundReference: resolutionForm.refundReference || undefined }),
                  });
                })}
                disabled={resolveClaimMutation.isPending || resolutionForm.resolutionNotes.trim().length < 3 || resolutionForm.resolutionEvidence.trim().length < 3 || (resolutionForm.resolution === "replaced" ? !resolutionForm.inventoryId : resolutionForm.refundAmount < 1 || (resolutionForm.refundPaymentMethod === "electronic" && resolutionForm.refundReference.trim().length < 3))}
              >
                {resolveClaimMutation.isPending ? text("جاري الاعتماد...", "Confirming...") : resolutionForm.resolution === "replaced" ? text("اعتماد الاستبدال", "Confirm replacement") : text("اعتماد الاسترداد", "Confirm refund")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ==================== EXTEND WARRANTY DIALOG ==================== */}
      <Dialog open={showExtendDialog} onOpenChange={setShowExtendDialog}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-sm milon-v8-dialog-body">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarPlus className="w-5 h-5 text-primary" />
              {text("تمديد الضمان", "Extend warranty")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div>
              <label htmlFor="warranty-extend-days" className="text-sm font-medium text-foreground mb-1.5 block">{text("عدد الأيام الإضافية", "Additional days")}</label>
              <RequiredServiceSelect
                id="warranty-extend-days"
                label={text("عدد الأيام الإضافية", "Additional days")}
                className="min-h-12 text-base"
                options={durationOptions.map(opt => ({ value: String(opt.value), label: opt.label }))}
                value={String(extendDays)}
                onValueChange={(v) => setExtendDays(Number(v))}
              />
            </div>
            <div>
              <label htmlFor="warranty-extend-reason" className="text-sm font-medium text-foreground mb-1.5 block">{text("سبب التمديد", "Extension reason")}</label>
              <Input
                id="warranty-extend-reason"
                name="warrantyExtendReason"
                value={extendReason}
                onChange={(e) => setExtendReason(e.target.value)}
                placeholder={text("اكتب سبباً واضحاً لا يقل عن 5 أحرف", "Enter a clear reason of at least 5 characters")}
                className="h-12 rounded-xl"
              />
            </div>
            <Button
              onClick={() => runAuthorizedWarrantyAction("extendWarranty", () => {
                if (selectedWarranty?.status === "active" && selectedWarranty.endDate >= businessDate() && Number.isInteger(extendDays) && extendDays > 0 && extendReason.trim().length >= 5) {
                  extendMutation.mutate({
                    warrantyId: selectedWarranty.id,
                    additionalDays: extendDays,
                    reason: extendReason.trim(),
                  });
                }
              })}
              disabled={selectedWarranty?.status !== "active" || selectedWarranty.endDate < businessDate() || extendMutation.isPending || extendReason.trim().length < 5 || !Number.isInteger(extendDays) || extendDays < 1}
              className="counter-action-primary min-h-12 w-full"
            >
              {extendMutation.isPending ? text("جاري التمديد...", "Extending...") : text(uiCopy`تمديد +${extendDays} يوم`, `Extend +${extendDays} days`)}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ==================== WARRANTY DETAIL DIALOG ==================== */}
      <Dialog open={!!selectedWarranty} onOpenChange={open => { if (!open) { setSelectedWarranty(null); onDismiss?.(); } }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-lg max-h-[85dvh] overflow-y-auto milon-v8-dialog-body">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              {text("تفاصيل الضمان", "Warranty details")}</DialogTitle>
          </DialogHeader>
          {selectedWarranty && (
            <div className="space-y-4">
              {/* Warranty Info */}
              <div className="bg-muted/50 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-mono text-muted-foreground"><bdi>{selectedWarranty.warrantyNumber}</bdi></span>
                  <StatusBadge status={selectedWarranty.status} />
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <p className="text-muted-foreground text-xs">{text("الجهاز", "Device")}</p>
                    <p className="font-medium">{selectedWarranty.deviceName}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("الموديل", "Model")}</p>
                    <p className="font-medium">{selectedWarranty.deviceModel || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">IMEI</p>
                    <p className="font-mono text-xs"><bdi dir="ltr">{selectedWarranty.deviceImei || "—"}</bdi></p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("اللون", "Color")}</p>
                    <p className="font-medium">{selectedWarranty.deviceColor || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("العميل", "Customer")}</p>
                    <p className="font-medium">{selectedWarranty.customerName}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("الهاتف", "Phone")}</p>
                    <p className="font-medium"><bdi dir="ltr">{selectedWarranty.customerPhone || "—"}</bdi></p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("نوع الضمان", "Warranty type")}</p>
                    <p className="font-medium">{warrantyTypeLabels[selectedWarranty.warrantyType as WarrantyType]}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("المدة", "Duration")}</p>
                    <p className="font-medium">{selectedWarranty.durationDays} {text("يوم", "days")}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("تاريخ البدء", "Start date")}</p>
                    <p className="font-medium">{selectedWarranty.startDate}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("تاريخ الانتهاء", "End date")}</p>
                    <p className="font-medium">{selectedWarranty.endDate}</p>
                  </div>
                </div>
                <p className="milon-v8-muted">{text("الشروط والاستثناءات القانونية متاحة بالعربية.", "Legal conditions and exclusions are available in Arabic.")}</p>
                {selectedWarranty.conditions && (
                  <div>
                    <p className="text-muted-foreground text-xs mb-1">{text("الشروط", "Conditions")}</p>
                    <p lang="ar" dir="rtl" className="text-sm whitespace-pre-wrap break-words">{selectedWarranty.conditions}</p>
                  </div>
                )}
                {selectedWarranty.exclusions && (
                  <div>
                    <p className="text-muted-foreground text-xs mb-1">{text("الاستثناءات", "Exclusions")}</p>
                    <p lang="ar" dir="rtl" className="text-sm text-[var(--milon-danger)] whitespace-pre-wrap break-words">{selectedWarranty.exclusions}</p>
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="flex flex-wrap gap-2">
                {selectedWarranty.origin !== "maintenance" && <WarrantyCard warranty={selectedWarranty} />}
                {!selectedWarranty.coveragePolicy && selectedWarranty.origin !== "maintenance" && canCreateWarranty && <WarrantyCoverageControls warrantyId={selectedWarranty.id} onSaved={() => { refetchWarranties(); setSelectedWarranty(null); }} />}
                {selectedWarranty.coveragePolicy && <p className="text-sm text-muted-foreground">{selectedWarranty.coveragePolicy === "until_expiry" ? text("التغطية مستمرة حتى نهاية المدة وفق السياسة المعتمدة؛ الاسترداد والاستبدال نهائيان.", "Coverage continues until expiry under the approved policy; refund and replacement are final.") : text("سياسة التغطية: مطالبة واحدة.", "Coverage policy: single claim.")}</p>}
                {selectedWarranty.status !== "active" && selectedWarranty.coverageEligible && canCreateClaim && <Button onClick={() => runAuthorizedWarrantyAction("createClaim", () => setShowCreateClaim(true))}>{text("مطالبة عودة ضمن التغطية", "Repeat covered claim")}</Button>}
              {selectedWarranty.status === "active" && (
                  <>
                    {canExtendWarranty && selectedWarranty.origin !== "maintenance" && selectedWarranty.endDate >= businessDate() && <Button
                      className="counter-action-primary min-h-12 gap-2 text-sm"
                      onClick={() => runAuthorizedWarrantyAction("extendWarranty", () => setShowExtendDialog(true))}
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      {text("تمديد", "Extend")}</Button>}
                    {canCreateClaim && selectedWarranty.coverageEligible !== false && <Button
                      className="counter-action-secondary min-h-11 text-sm gap-2"
                      onClick={() => runAuthorizedWarrantyAction("createClaim", () => setShowCreateClaim(true))}
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      {text("مطالبة", "claims")}</Button>}
                    {canVoidWarranty && selectedWarranty.origin !== "maintenance" && <Button
                      variant="destructive"
                      className="h-11 rounded-xl gap-2 text-sm"
                      onClick={() => runAuthorizedWarrantyAction("voidWarranty", () => {
                        setVoidReason("");
                        setShowVoidDialog(true);
                      })}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {text("إلغاء", "Void")}</Button>}
                  </>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showVoidDialog} onOpenChange={setShowVoidDialog}>
        <DialogContent className="max-w-md milon-v8-dialog-body" dir={isRtl ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <XCircle className="h-5 w-5" />
              {text("إبطال الضمان", "Void warranty")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {text("سيبقى سجل الضمان محفوظاً للتدقيق، ولن يمكن فتح مطالبة جديدة عليه بعد الإبطال.", "The warranty record remains available for audit. No new claim can be opened after it is voided.")}</p>
            <div className="space-y-2">
              <label htmlFor="warranty-void-reason" className="text-sm font-medium">{text("سبب الإبطال", "Voiding reason")}</label>
              <Textarea
                id="warranty-void-reason"
                name="warrantyVoidReason"
                value={voidReason}
                onChange={(event) => setVoidReason(event.target.value)}
                placeholder={text("اكتب سبباً واضحاً لا يقل عن 5 أحرف", "Enter a clear reason of at least 5 characters")}
                className="min-h-24"
              />
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setShowVoidDialog(false)}>{text("تراجع", "Cancel")}</Button>
              <Button
                variant="destructive"
                disabled={!selectedWarranty || voidReason.trim().length < 5 || voidWarrantyMutation.isPending}
                onClick={() => runAuthorizedWarrantyAction("voidWarranty", () => {
                  if (selectedWarranty) voidWarrantyMutation.mutate({ id: selectedWarranty.id, reason: voidReason.trim() });
                })}
              >
                {voidWarrantyMutation.isPending ? text("جارٍ الإبطال...", "Voiding...") : text("تأكيد الإبطال", "Confirm voiding")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ==================== CREATE CLAIM DIALOG ==================== */}
      <Dialog open={showCreateClaim} onOpenChange={(open) => { if (!createClaimMutation.isPending) setShowCreateClaim(open); }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-md milon-v8-dialog-body">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wrench className="w-5 h-5 text-primary" />
              {text("تسجيل مطالبة ضمان", "Register warranty claim")}</DialogTitle>
          </DialogHeader>
          <CreateClaimForm
            warrantyId={selectedWarranty?.id}
            onSubmit={(data) => runAuthorizedWarrantyAction("createClaim", () => createClaimMutation.mutate(data))}
            isLoading={createClaimMutation.isPending}
            errorMessage={createClaimMutation.error?.message}
          />
        </DialogContent>
      </Dialog>

      {/* ==================== CREATE WARRANTY DIALOG ==================== */}
      <Dialog open={showCreateWarranty} onOpenChange={(open) => { if (!createWarrantyMutation.isPending) setShowCreateWarranty(open); }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-lg max-h-[85dvh] overflow-y-auto milon-v8-dialog-body">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              {text("إنشاء ضمان جديد", "Create warranty")}</DialogTitle>
          </DialogHeader>
          <CreateWarrantyForm
            onSubmit={(data) => runAuthorizedWarrantyAction("createWarranty", () => createWarrantyMutation.mutate(data))}
            isLoading={createWarrantyMutation.isPending}
            errorMessage={createWarrantyMutation.error?.message}
          />
        </DialogContent>
      </Dialog>
  </>;
}
