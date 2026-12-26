import { MaintenanceFinancialPanel } from "./MaintenanceFinancialPanel";
import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, ClipboardCheck, FileCheck2, FileText, PackageCheck, PackagePlus, Printer, ShieldCheck, WalletCards, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { BusinessSettings } from "@/hooks/useBusinessSettings";
import { generateMaintenanceEstimateDocument, generateMaintenanceLifecycleDocument, generateMaintenanceQaDocument, generateWarrantyResolutionDocument } from "@/utils/maintenanceInvoiceTemplates";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";
import { useRef } from "react";
import { usePermissions } from "@/hooks/usePermissions";

type QaValue = "pass" | "fail" | "not_applicable";
type QaChecklist = {
  repairedIssue: QaValue;
  powerAndBoot: QaValue;
  displayAndTouch: QaValue;
  chargingAndBattery: QaValue;
  audio: QaValue;
  cameras: QaValue;
  connectivity: QaValue;
  biometrics: QaValue;
  privacyAndCustomerData: QaValue;
};

const qaFields: Array<{ key: keyof QaChecklist; label: string }> = [
  { key: "repairedIssue", label: "العطل المبلّغ عنه" },
  { key: "powerAndBoot", label: "التشغيل والإقلاع" },
  { key: "displayAndTouch", label: "الشاشة واللمس" },
  { key: "chargingAndBattery", label: "الشحن والبطارية" },
  { key: "audio", label: "الصوت والمايكروفون" },
  { key: "cameras", label: "الكاميرات" },
  { key: "connectivity", label: "الشبكة والاتصال" },
  { key: "biometrics", label: "البصمة أو Face ID" },
  { key: "privacyAndCustomerData", label: "خصوصية بيانات الزبون" },
];

const defaultChecklist = Object.fromEntries(qaFields.map(({ key }) => [key, "pass"])) as QaChecklist;

const requestStatusTone: Record<string, string> = {
  requested: "bg-amber-50 text-amber-800 border-amber-200", reserved: "bg-sky-50 text-sky-800 border-sky-200",
  ordered: "bg-violet-50 text-violet-800 border-violet-200", received: "bg-emerald-50 text-emerald-800 border-emerald-200",
  issued: "bg-teal-50 text-teal-800 border-teal-200", cancelled: "bg-red-50 text-red-700 border-red-200",
  returned: "bg-slate-100 text-slate-700 border-slate-200",
};

export function MaintenancePartsQaPanel({
  target,
  canManageParts,
  canQa,
  canFinancial,
  canViewSuppliers,
  businessSettings,
  printDocument,
  onClose,
  onChanged,
}: {
  target: { id: string; deviceModel: string; status: string; qaStatus?: string | null } | null;
  canManageParts: boolean;
  canQa: boolean;
  canFinancial: boolean;
  canViewSuppliers: boolean;
  businessSettings: BusinessSettings;
  printDocument: (html: string) => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const requestStatusLabel: Record<string, string> = {
    requested: uiCopy("مطلوبة"), reserved: uiCopy("محجوزة"), ordered: uiCopy("تم طلبها"), received: uiCopy("مستلمة ومحجوزة"),
    issued: uiCopy("صُرفت للفني"), cancelled: uiCopy("ملغاة"), returned: uiCopy("مُعادة للمخزون"),
  };
  const { text, isRtl } = useWorkspaceLanguage();
  const utils = trpc.useUtils();
  const repairId = target?.id || "";
  const [requestForm, setRequestForm] = useState({ description: "", quantity: 1, supplierId: "", supplierReference: "", expectedDate: "" });
  const [requestDrafts, setRequestDrafts] = useState<Record<string, { supplierId?: string; supplierReference?: string; expectedDate?: string; actualUnitCost?: number; inventoryId?: string; reason?: string }>>({});
  const [depositRequestId, setDepositRequestId] = useState<string | null>(null);
  const [depositForm, setDepositForm] = useState({ amount: 0, paymentMethod: "cash" as "cash" | "electronic", reference: "" });
  const [refundRequestId, setRefundRequestId] = useState<string | null>(null);
  const [refundForm, setRefundForm] = useState({ paymentMethod: "cash" as "cash" | "electronic", reference: "" });
  const bankEnabled = useV5BankEnabled();
  const {permissions}=usePermissions();
  const [depositBank,setDepositBank] = useState<BankDocumentSelection>();
  const [refundBank,setRefundBank] = useState<BankDocumentSelection>();
  const financialIntent=useRef({fingerprint:"",operationId:""});
  const submitDeposit = (requestId:string,refund:boolean) => {
    const form=refund?refundForm:depositForm, bank=refund?refundBank:depositBank;
    if(bankEnabled) { const problem=bankSelectionProblem(form.paymentMethod,"IQD",form.paymentMethod === "electronic" ? bank : undefined,form.paymentMethod === "electronic"); if(problem) { toast.error(problem); return; } }
    const payload={id:repairId,requestId,...form,...(bankEnabled && form.paymentMethod === "electronic" && bank ? {bank} : {})};
    const fingerprint=JSON.stringify({refund,payload});
    if(financialIntent.current.fingerprint!==fingerprint) financialIntent.current={fingerprint,operationId:crypto.randomUUID()};
    if (refund) refundDeposit.mutate({
      id: repairId, requestId, paymentMethod: refundForm.paymentMethod, reference: refundForm.reference || undefined,
      ...(bankEnabled && refundForm.paymentMethod === "electronic" && refundBank ? {bank:refundBank} : {}),
      operationId: financialIntent.current.operationId,
    });
    else recordDeposit.mutate({
      id: repairId, requestId, amount: depositForm.amount, paymentMethod: depositForm.paymentMethod, reference: depositForm.reference || undefined,
      ...(bankEnabled && depositForm.paymentMethod === "electronic" && depositBank ? {bank:depositBank} : {}),
      operationId: financialIntent.current.operationId,
    });
  };
  const [qaChecklist, setQaChecklist] = useState<QaChecklist>(defaultChecklist);
  const [qaNotes, setQaNotes] = useState("");
  const [qaFailureReason, setQaFailureReason] = useState("");
  const [qaOverrideReason, setQaOverrideReason] = useState("");

  const partRequests = trpc.externalMaintenance.partRequestList.useQuery({ id: repairId }, { enabled: Boolean(target) });
  const qaHistory = trpc.externalMaintenance.qaList.useQuery({ id: repairId }, { enabled: Boolean(target) });
  const documentBundle = trpc.externalMaintenance.documentBundle.useQuery({ id: repairId }, { enabled: Boolean(target) });
  const inventoryOptions = trpc.externalMaintenance.partInventoryOptions.useQuery(undefined, { enabled: Boolean(target && canManageParts) });
  const suppliers = trpc.suppliers.list.useQuery(undefined, { enabled: Boolean(target && canManageParts && canViewSuppliers) });

  const refresh = async () => {
    await Promise.all([
      utils.externalMaintenance.partRequestList.invalidate({ id: repairId }),
      utils.externalMaintenance.qaList.invalidate({ id: repairId }),
      utils.externalMaintenance.list.invalidate(),
      utils.externalMaintenance.partInventoryOptions.invalidate(),
      utils.externalMaintenance.documentBundle.invalidate({id:repairId}),
      ...(bankEnabled ? [utils.v2bank.invalidate()] : []),
    ]);
    financialIntent.current={fingerprint:"",operationId:""}; setDepositBank(undefined); setRefundBank(undefined);
    onChanged();
  };

  const createRequest = trpc.externalMaintenance.createSpecialPartRequest.useMutation({
    onSuccess: async () => { toast.success(uiCopy("تم إنشاء طلب القطعة ونقل الصيانة إلى الانتظار")); setRequestForm({ description: "", quantity: 1, supplierId: "", supplierReference: "", expectedDate: "" }); await refresh(); },
    onError: (error) => toast.error(error.message),
  });
  const updateRequest = trpc.externalMaintenance.updatePartRequest.useMutation({
    onSuccess: async () => { toast.success(uiCopy("تم تحديث طلب القطعة")); await refresh(); },
    onError: (error) => toast.error(error.message),
  });
  const recordDeposit = trpc.externalMaintenance.recordPartDeposit.useMutation({
    onSuccess: async () => { toast.success(uiCopy("تم تسجيل الوديعة وربط أثرها المالي")); setDepositRequestId(null); setDepositForm({ amount: 0, paymentMethod: "cash", reference: "" }); await refresh(); },
    onError: (error) => toast.error(error.message),
  });
  const refundDeposit = trpc.externalMaintenance.refundPartDeposit.useMutation({
    onSuccess: async (result) => { toast.success(uiCopy`تم رد الوديعة ${Number(result.amount).toLocaleString("en-US")} د.ع وتوثيق الأثر المالي`); setRefundRequestId(null); setRefundForm({ paymentMethod: "cash", reference: "" }); await refresh(); },
    onError: (error) => toast.error(error.message),
  });
  const submitQa = trpc.externalMaintenance.submitQa.useMutation({
    onSuccess: async (result) => {
      toast.success(result.qaStatus === "failed" ? uiCopy("فشل الفحص وأعيد الجهاز للفني") : uiCopy("اجتاز الجهاز QA وأصبح جاهزاً للتسليم"));
      setQaChecklist(defaultChecklist); setQaNotes(""); setQaFailureReason(""); setQaOverrideReason(""); await refresh();
    },
    onError: (error) => toast.error(error.message),
  });

  const qaPreview = useMemo(() => Object.values(qaChecklist).some((value) => value === "fail") ? "failed" : "passed", [qaChecklist]);
  const busy = createRequest.isPending || updateRequest.isPending || recordDeposit.isPending || refundDeposit.isPending || submitQa.isPending;

  const updateDraft = (requestId: string, patch: Partial<(typeof requestDrafts)[string]>) => setRequestDrafts((current) => ({ ...current, [requestId]: { ...current[requestId], ...patch } }));
  const submitRequestState = (request: any, status: "ordered" | "received" | "cancelled") => {
    const draft = requestDrafts[request.id] || {};
    updateRequest.mutate({ id: repairId, requestId: request.id, status, supplierId: draft.supplierId || undefined, supplierReference: draft.supplierReference || undefined, expectedDate: draft.expectedDate || undefined, actualUnitCost: draft.actualUnitCost || undefined, inventoryId: draft.inventoryId || undefined, reason: draft.reason || undefined });
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent dir={isRtl ? "rtl" : "ltr"} className="milon-v8-dialog-body max-h-[calc(100dvh-2rem)] w-[calc(100vw-1rem)] sm:max-w-6xl overflow-y-auto rounded-2xl p-0">
        <DialogHeader className="border-b border-[var(--milon-line)] bg-[var(--milon-header)] px-5 py-5 text-start text-[var(--milon-ink)] sm:px-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <DialogTitle className="flex items-center gap-2 text-xl text-[var(--milon-ink)]"><PackageCheck className="h-5 w-5 text-[var(--milon-action)]" />{text("القطع وفحص الجودة", "Parts and quality assurance")}</DialogTitle>
              <DialogDescription className="mt-2 text-[var(--milon-muted)]">{target?.deviceModel} · {text("إدارة الحجز والطلب والوديعة ثم اعتماد QA قبل التسليم", "Manage reservations, orders and deposits, then approve QA before delivery")}</DialogDescription>
            </div>
            <Button aria-label={text("إغلاق", "Close")} variant="ghost" size="icon" className="text-[var(--milon-ink)] hover:bg-[var(--milon-hover)]" onClick={onClose} disabled={busy}><X className="h-5 w-5" /></Button>
          </div>
        </DialogHeader>

        <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[1.15fr_0.85fr]">
          {target && <div className="lg:col-span-2"><MaintenanceFinancialPanel id={target.id} status={target.status} record={documentBundle.data?.record} onChanged={onChanged} /></div>}
          <div className="border border-[var(--counter-line)] bg-[var(--counter-bar)] p-4 lg:col-span-2">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div><h3 className="flex items-center gap-2 font-bold text-foreground"><FileCheck2 className="h-5 w-5 text-slate-700" />{uiCopy("مستندات دورة الصيانة")}</h3><p className="mt-1 text-sm text-muted-foreground">{uiCopy("تُنشأ من السجلات الفعلية للتشخيص والعرض والقطع وQA والضمان.")}</p></div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" className="counter-action-secondary" disabled={!documentBundle.data?.estimates?.length} onClick={() => { try { printDocument(generateMaintenanceEstimateDocument(documentBundle.data, businessSettings)); } catch (error) { toast.error(error instanceof Error ? error.message : uiCopy("تعذر إنشاء العرض")); } }}><FileText className="ml-1.5 h-4 w-4" />{uiCopy("عرض السعر")}</Button>
                <Button size="sm" variant="outline" className="counter-action-secondary" disabled={!documentBundle.data?.qaInspections?.length} onClick={() => { try { printDocument(generateMaintenanceQaDocument(documentBundle.data, businessSettings)); } catch (error) { toast.error(error instanceof Error ? error.message : uiCopy("تعذر إنشاء QA")); } }}><ClipboardCheck className="ml-1.5 h-4 w-4" />{uiCopy("محضر QA")}</Button>
                <Button size="sm" variant="outline" className="counter-action-secondary" disabled={!documentBundle.data} onClick={() => documentBundle.data && printDocument(generateMaintenanceLifecycleDocument(documentBundle.data, businessSettings))}><Printer className="ml-1.5 h-4 w-4" />{uiCopy("ملف التسليم")}</Button>
                <Button size="sm" variant="outline" className="counter-action-secondary" disabled={!documentBundle.data?.claim} onClick={() => { try { printDocument(generateWarrantyResolutionDocument(documentBundle.data, businessSettings)); } catch (error) { toast.error(error instanceof Error ? error.message : uiCopy("تعذر إنشاء محضر الضمان")); } }}><ShieldCheck className="ml-1.5 h-4 w-4" />{uiCopy("محضر الضمان")}</Button>
              </div>
            </div>
            {documentBundle.isError && <p className="mt-2 text-sm text-red-600">{documentBundle.error.message}</p>}
          </div>
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3"><div><h3 className="font-bold text-foreground">{uiCopy("طلبات وحجوزات القطع")}</h3><p className="text-sm text-muted-foreground">{uiCopy("القطعة المرتبطة بعرض معتمد تُحجز آلياً، والقطعة الخاصة تمر بطلب واستلام موثقين.")}</p></div><PackagePlus className="h-5 w-5 text-primary" /></div>

            {partRequests.isLoading ? <div className="flex min-h-28 items-center justify-center rounded-2xl border"><Spinner className="h-5 w-5" /></div> : partRequests.isError ? <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"><AlertCircle className="ml-2 inline h-4 w-4" />{partRequests.error.message}</div> : (partRequests.data || []).length === 0 ? <div className="rounded-2xl border border-dashed bg-muted/20 p-6 text-center text-sm text-muted-foreground">{uiCopy("لا توجد طلبات قطع. تعتمد الصيانة بلا قطع، أو لم يُعتمد العرض بعد.")}</div> : (
              <div className="space-y-3">
                {(partRequests.data || []).map((request: any) => {
                  const draft = requestDrafts[request.id] || {};
                  const depositAmount = Number(request.depositAmount || 0);
                  const refundedDeposit = Number(request.depositRefundAmount || 0);
                  const netDeposit = depositAmount - refundedDeposit;
                  return <div key={request.id} className="border border-[var(--counter-line)] bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div><p className="font-semibold text-foreground">{request.inventoryName || request.description}</p><p className="mt-1 text-xs text-muted-foreground">{request.requestType === "inventory" ? uiCopy("حجز من المخزون") : uiCopy("طلب قطعة خاصة")}{uiCopy(" · الكمية ")}{request.quantity}</p></div>
                      <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${requestStatusTone[request.status] || "bg-muted"}`}>{requestStatusLabel[request.status] || request.status}</span>
                    </div>
                    {(request.supplierName || request.supplierReference || request.expectedDate) && <div className="mt-3 grid gap-2 rounded-xl bg-muted/30 p-3 text-xs text-muted-foreground sm:grid-cols-3"><span>{uiCopy("المورد: ")}{request.supplierName || uiCopy("غير محدد")}</span><span>{uiCopy("المرجع: ")}{request.supplierReference || "—"}</span><span>{uiCopy("الموعد: ")}{request.expectedDate || "—"}</span></div>}
                    {depositAmount > 0 && <div className={`mt-3 rounded-xl border px-3 py-2 text-sm ${netDeposit > 0 ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-slate-50 text-slate-700"}`}><div className="flex items-center justify-between gap-3"><span className="flex items-center gap-2"><WalletCards className="h-4 w-4" />{netDeposit > 0 ? uiCopy("وديعة مرتبطة محاسبياً") : uiCopy("وديعة مردودة بالكامل")}</span><strong>{netDeposit.toLocaleString("en-US")}{uiCopy(" د.ع صافي")}</strong></div>{refundedDeposit > 0 && <p className="mt-1 text-xs">{uiCopy("المحصّل ")}{depositAmount.toLocaleString("en-US")}{uiCopy(" · المردود ")}{refundedDeposit.toLocaleString("en-US")}{uiCopy(" د.ع")}</p>}</div>}

                    {canManageParts && request.requestType === "special_order" && ["requested", "ordered"].includes(request.status) && <div className="mt-4 grid gap-3 rounded-xl border border-dashed p-3 sm:grid-cols-2">
                      {canViewSuppliers && <Select value={draft.supplierId || request.supplierId || "none"} onValueChange={(value) => updateDraft(request.id, { supplierId: value === "none" ? undefined : value })}><SelectTrigger><SelectValue placeholder={uiCopy("المورد")} /></SelectTrigger><SelectContent><SelectItem value="none">{uiCopy("بدون مورد")}</SelectItem>{(suppliers.data || []).map((supplier: any) => <SelectItem key={supplier.id} value={supplier.id}>{supplier.name}</SelectItem>)}</SelectContent></Select>}
                      <Input aria-label={uiCopy("مرجع المورد")} placeholder={uiCopy("مرجع المورد")} value={draft.supplierReference ?? request.supplierReference ?? ""} onChange={(event) => updateDraft(request.id, { supplierReference: event.target.value })} />
                      <Input aria-label={uiCopy("موعد وصول القطعة")} type="date" value={draft.expectedDate ?? request.expectedDate ?? ""} onChange={(event) => updateDraft(request.id, { expectedDate: event.target.value })} />
                      {request.status === "ordered" && <Select value={draft.inventoryId || "none"} onValueChange={(value) => updateDraft(request.id, { inventoryId: value === "none" ? undefined : value })}><SelectTrigger><SelectValue placeholder={uiCopy("صنف المخزون المستلم")} /></SelectTrigger><SelectContent><SelectItem value="none">{uiCopy("اختر صنف المخزون")}</SelectItem>{(inventoryOptions.data || []).map((item: any) => <SelectItem key={item.id} value={item.id}>{item.name}{uiCopy(" · متاح ")}{Number(item.availableQuantity || 0)}</SelectItem>)}</SelectContent></Select>}
                      {request.status === "ordered" && <Input aria-label={uiCopy("الكلفة الفعلية للوحدة")} type="number" min={0} placeholder={uiCopy("كلفة الوحدة الفعلية")} value={draft.actualUnitCost || ""} onChange={(event) => updateDraft(request.id, { actualUnitCost: Number(event.target.value) || 0 })} />}
                      <Input aria-label={uiCopy("سبب إلغاء طلب القطعة")} className="sm:col-span-2" placeholder={uiCopy("سبب الإلغاء عند الحاجة")} value={draft.reason || ""} onChange={(event) => updateDraft(request.id, { reason: event.target.value })} />
                      <div className="flex flex-wrap gap-2 sm:col-span-2">{request.status === "requested" && <Button size="sm" onClick={() => submitRequestState(request, "ordered")} disabled={busy}>{uiCopy("تأكيد الطلب من المورد")}</Button>}{request.status === "ordered" && <Button size="sm" onClick={() => submitRequestState(request, "received")} disabled={busy || !draft.inventoryId}>{uiCopy("تسجيل الاستلام والحجز")}</Button>}<Button size="sm" variant="outline" className="text-red-600" onClick={() => submitRequestState(request, "cancelled")} disabled={busy || !draft.reason}>{uiCopy("إلغاء الطلب")}</Button></div>
                    </div>}

                    {canFinancial && request.requestType === "special_order" && ["requested", "ordered", "received"].includes(request.status) && depositAmount === 0 && <div className="mt-3">{depositRequestId !== request.id ? <Button size="sm" variant="outline" onClick={() => setDepositRequestId(request.id)}><WalletCards className="ml-2 h-4 w-4" />{uiCopy("تسجيل وديعة")}</Button> : <div className="grid gap-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 sm:grid-cols-2"><Input aria-label={uiCopy("قيمة الوديعة")} type="number" min={1} value={depositForm.amount || ""} onChange={(event) => setDepositForm((current) => ({ ...current, amount: Number(event.target.value) || 0 }))} placeholder={uiCopy("قيمة الوديعة")} /><Select value={depositForm.paymentMethod} onValueChange={(value: "cash" | "electronic") => setDepositForm((current) => ({ ...current, paymentMethod: value }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="cash">{uiCopy("نقدي")}</SelectItem><SelectItem value="electronic">{uiCopy("إلكتروني")}</SelectItem></SelectContent></Select><Input aria-label={uiCopy("مرجع الوديعة")} className="sm:col-span-2" value={depositForm.reference} onChange={(event) => setDepositForm((current) => ({ ...current, reference: event.target.value }))} placeholder={depositForm.paymentMethod === "electronic" ? uiCopy("المرجع الإلكتروني مطلوب") : uiCopy("مرجع اختياري")} />{bankEnabled && depositForm.paymentMethod === "electronic" && <BankDocumentControl enabled={canFinancial && permissions.accountingManage} disabled={busy} currency="IQD" paymentMethod="electronic" value={depositBank} onChange={setDepositBank} required />}<div className="flex gap-2 sm:col-span-2"><Button size="sm" onClick={() => submitDeposit(request.id,false)} disabled={busy || depositForm.amount < 1 || (depositForm.paymentMethod === "electronic" && depositForm.reference.length < 3)}>{uiCopy("تأكيد الوديعة")}</Button><Button size="sm" variant="ghost" onClick={() => setDepositRequestId(null)}>{uiCopy("رجوع")}</Button></div></div>}</div>}
                    {canFinancial && request.requestType === "special_order" && ["requested", "ordered", "received", "issued", "returned", "cancelled"].includes(request.status) && netDeposit > 0 && <div className="mt-3">{refundRequestId !== request.id ? <Button size="sm" variant="outline" className="border-red-200 text-red-700 hover:bg-red-50" onClick={() => setRefundRequestId(request.id)}>{uiCopy("رد الوديعة كاملة")}</Button> : <div className="grid gap-2 rounded-xl border border-red-200 bg-red-50/60 p-3 sm:grid-cols-2"><div className="rounded-lg bg-white/70 px-3 py-2 text-sm font-semibold text-red-800">{uiCopy("سيُرد ")}{netDeposit.toLocaleString("en-US")}{uiCopy(" د.ع بالكامل")}</div><Select value={refundForm.paymentMethod} onValueChange={(value: "cash" | "electronic") => setRefundForm((current) => ({ ...current, paymentMethod: value }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="cash">{uiCopy("رد نقدي")}</SelectItem><SelectItem value="electronic">{uiCopy("رد إلكتروني")}</SelectItem></SelectContent></Select><Input aria-label={uiCopy("مرجع رد الوديعة")} className="sm:col-span-2" value={refundForm.reference} onChange={(event) => setRefundForm((current) => ({ ...current, reference: event.target.value }))} placeholder={refundForm.paymentMethod === "electronic" ? uiCopy("مرجع الاسترداد الإلكتروني مطلوب") : uiCopy("مرجع اختياري")} />{bankEnabled && refundForm.paymentMethod === "electronic" && <div><p>رد الوديعة يعيد حساب القبض الأصلي فقط؛ الأصل غير الموثق يحتاج مراجعة.</p><BankDocumentControl enabled={canFinancial && permissions.accountingManage} disabled={busy} currency="IQD" paymentMethod="electronic" value={refundBank} onChange={setRefundBank} required /></div>}<div className="flex gap-2 sm:col-span-2"><Button size="sm" variant="destructive" onClick={() => submitDeposit(request.id,true)} disabled={busy || (refundForm.paymentMethod === "electronic" && refundForm.reference.length < 3)}>{refundDeposit.isPending ? <Spinner className="ml-2 h-4 w-4" /> : null}{uiCopy("تأكيد رد الوديعة")}</Button><Button size="sm" variant="ghost" onClick={() => setRefundRequestId(null)} disabled={busy}>{uiCopy("رجوع")}</Button></div></div>}</div>}
                  </div>;
                })}
              </div>
            )}

            {canManageParts && target && ["in_progress", "waiting_for_parts"].includes(target.status) && <div className="border border-[var(--counter-line)] bg-[var(--counter-bar)] p-4"><h4 className="font-semibold text-foreground">{uiCopy("طلب قطعة خاصة إضافية")}</h4><div className="mt-3 grid gap-3 sm:grid-cols-2"><Input aria-label={uiCopy("وصف القطعة الخاصة")} value={requestForm.description} onChange={(event) => setRequestForm((current) => ({ ...current, description: event.target.value }))} placeholder={uiCopy("اسم ووصف القطعة")} /><Input aria-label={uiCopy("كمية القطعة الخاصة")} type="number" min={1} value={requestForm.quantity} onChange={(event) => setRequestForm((current) => ({ ...current, quantity: Math.max(1, Number(event.target.value) || 1) }))} />{canViewSuppliers && <Select value={requestForm.supplierId || "none"} onValueChange={(value) => setRequestForm((current) => ({ ...current, supplierId: value === "none" ? "" : value }))}><SelectTrigger><SelectValue placeholder={uiCopy("المورد")} /></SelectTrigger><SelectContent><SelectItem value="none">{uiCopy("بدون مورد")}</SelectItem>{(suppliers.data || []).map((supplier: any) => <SelectItem key={supplier.id} value={supplier.id}>{supplier.name}</SelectItem>)}</SelectContent></Select>}<Input aria-label={uiCopy("مرجع طلب المورد")} value={requestForm.supplierReference} onChange={(event) => setRequestForm((current) => ({ ...current, supplierReference: event.target.value }))} placeholder={uiCopy("مرجع طلب المورد")} /><Input aria-label={uiCopy("التاريخ المتوقع لوصول القطعة")} type="date" value={requestForm.expectedDate} onChange={(event) => setRequestForm((current) => ({ ...current, expectedDate: event.target.value }))} /><Button className="counter-action-primary sm:col-span-2" onClick={() => createRequest.mutate({ id: repairId, description: requestForm.description, quantity: requestForm.quantity, supplierId: requestForm.supplierId || undefined, supplierReference: requestForm.supplierReference || undefined, expectedDate: requestForm.expectedDate || undefined })} disabled={busy || requestForm.description.trim().length < 2}>{uiCopy("إنشاء طلب القطعة")}</Button></div></div>}
          </section>

          <section className="space-y-4">
            <div><h3 className="flex items-center gap-2 font-bold text-foreground"><ClipboardCheck className="h-5 w-5 text-primary" />{uiCopy("QA النهائي")}</h3><p className="mt-1 text-sm text-muted-foreground">{uiCopy("الفاحص مستقل عن الفني. يحسب الخادم النتيجة من الفحوص ويحظر التسليم قبل الاجتياز.")}</p></div>
            <div className={`rounded-2xl border p-4 ${target?.status === "qa_pending" ? "border-amber-200 bg-amber-50/60" : target?.status === "completed" || target?.status === "delivered" ? "border-emerald-200 bg-emerald-50/60" : "bg-muted/20"}`}><div className="flex items-center gap-3">{target?.status === "completed" || target?.status === "delivered" ? <ShieldCheck className="h-6 w-6 text-emerald-600" /> : <ClipboardCheck className="h-6 w-6 text-amber-600" />}<div><p className="font-semibold">{target?.status === "qa_pending" ? uiCopy("بانتظار فحص الجودة") : target?.status === "completed" || target?.status === "delivered" ? uiCopy("QA مقبول") : uiCopy("لم يصل إلى QA بعد")}</p><p className="text-xs text-muted-foreground">{uiCopy("الحالة المسجلة: ")}{target?.qaStatus || "not_started"}</p></div></div></div>

            {canQa && target?.status === "qa_pending" && <div className="space-y-4 border border-[var(--counter-line)] bg-white p-4"><div className="grid gap-3 sm:grid-cols-2">{qaFields.map(({ key, label }) => <div key={key}><Label htmlFor={`qa-${key}`}>{uiCopy(label)}</Label><Select value={qaChecklist[key]} onValueChange={(value: QaValue) => setQaChecklist((current) => ({ ...current, [key]: value }))}><SelectTrigger id={`qa-${key}`} className="mt-1"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="pass">{uiCopy("ناجح")}</SelectItem><SelectItem value="fail">{uiCopy("فاشل")}</SelectItem><SelectItem value="not_applicable">{uiCopy("لا ينطبق")}</SelectItem></SelectContent></Select></div>)}</div><Textarea aria-label={uiCopy("ملاحظات QA")} value={qaNotes} onChange={(event) => setQaNotes(event.target.value)} placeholder={uiCopy("ملاحظات الفاحص")} /><Textarea aria-label={uiCopy("سبب فشل QA")} value={qaFailureReason} onChange={(event) => setQaFailureReason(event.target.value)} placeholder={qaPreview === "failed" ? uiCopy("سبب الفشل مطلوب") : uiCopy("سبب الفشل عند وجود فحص فاشل")} /><Textarea aria-label={uiCopy("سبب تجاوز فصل الواجبات أو الفشل")} value={qaOverrideReason} onChange={(event) => setQaOverrideReason(event.target.value)} placeholder={uiCopy("سبب تجاوز يملؤه مالك المتجر فقط عند الضرورة")} /><div className={`border px-3 py-2 text-sm font-semibold ${qaPreview === "passed" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-700"}`}>{uiCopy("النتيجة المحسوبة: ")}{qaPreview === "passed" ? uiCopy("اجتياز") : uiCopy("فشل")}</div><Button className="counter-action-primary w-full" onClick={() => submitQa.mutate({ id: repairId, checklist: qaChecklist, notes: qaNotes || undefined, failureReason: qaFailureReason || undefined, overrideReason: qaOverrideReason || undefined })} disabled={busy || (qaPreview === "failed" && !qaFailureReason.trim())}>{submitQa.isPending ? <Spinner className="ml-2 h-4 w-4" /> : <CheckCircle2 className="ml-2 h-4 w-4" />}{uiCopy("اعتماد نتيجة QA")}</Button></div>}

            {qaHistory.isLoading ? <div className="flex min-h-24 items-center justify-center"><Spinner className="h-5 w-5" /></div> : qaHistory.isError ? <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{qaHistory.error.message}</div> : (qaHistory.data || []).length === 0 ? <div className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{uiCopy("لا توجد محاولة QA مسجلة.")}</div> : <div className="space-y-2"><h4 className="font-semibold text-foreground">{uiCopy("سجل المحاولات غير القابل للاستبدال")}</h4>{(qaHistory.data || []).map((inspection: any) => <div key={inspection.id} className="rounded-xl border p-3"><div className="flex items-center justify-between gap-3"><span className={`font-semibold ${inspection.result === "failed" ? "text-red-600" : "text-emerald-700"}`}>{inspection.result === "failed" ? uiCopy("فشل") : inspection.result === "overridden" ? uiCopy("اجتياز بتجاوز مالك") : uiCopy("اجتياز")}</span><span className="text-xs text-muted-foreground">{new Date(inspection.createdAt).toLocaleString("ar-IQ-u-nu-latn")}</span></div>{inspection.failureReason && <p className="mt-2 text-sm text-red-700">{uiCopy("سبب الفشل: ")}{inspection.failureReason}</p>}{inspection.overrideReason && <p className="mt-2 text-sm text-amber-700">{uiCopy("سبب التجاوز: ")}{inspection.overrideReason}</p>}{inspection.notes && <p className="mt-2 text-sm text-muted-foreground">{inspection.notes}</p>}</div>)}</div>}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
