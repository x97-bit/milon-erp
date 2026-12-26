import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import React, { useRef, useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { businessDate } from "@shared/businessDate";
import { toast } from "sonner";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { generateMaintenancePaymentReceipt } from "@/utils/maintenanceInvoiceTemplates";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";

/** Uses existing repair identity; all amounts, permissions and periods are rechecked by the server. */
export function MaintenanceFinancialPanel({ id, status, onChanged, record, bankSelectionEnabled: bankSelectionOverride }: { id: string; status: string; onChanged?: () => void; record?: { customerName: string; deviceModel: string }; bankSelectionEnabled?: boolean }) {
  const { text } = useWorkspaceLanguage();
  const bankCapability = useV5BankEnabled();
  const bankSelectionEnabled = bankSelectionOverride ?? bankCapability;
  const { settings } = useBusinessSettings();
  const { permissions } = usePermissions();
  const history = trpc.externalMaintenance.financialHistory.useQuery({ id }, { enabled: permissions.maintenancePrice });
  const customerHistory = trpc.externalMaintenance.customerPaymentHistory.useQuery({ id }, { enabled: permissions.maintenanceFinancialDelivery });
  const payment = trpc.externalMaintenance.servicePayment.useMutation();
  const obligation = trpc.externalMaintenance.recordTechnicianObligation.useMutation();
  const settle = trpc.externalMaintenance.settleTechnician.useMutation();
  const reverse = trpc.externalMaintenance.reverseTechnicianPayment.useMutation();
  const release = trpc.externalMaintenance.returnUnrepairedDevice.useMutation();
  const [action, setAction] = useState(permissions.maintenanceFinancialDelivery ? "deposit" : "obligation");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"cash" | "card">("cash");
  const [reference, setReference] = useState("");
  const [name, setName] = useState("");
  const [beneficiaryId, setBeneficiaryId] = useState("");
  const [kind, setKind] = useState<"internal" | "external">("external");
  const [treatment, setTreatment] = useState<"independent" | "included_in_payroll">("independent");
  const [reason, setReason] = useState("");
  const [outcome, setOutcome] = useState<"unrepairable" | "declined" | "cancelled">("unrepairable");
  const [date, setDate] = useState(businessDate());
  const [bank, setBank] = useState<BankDocumentSelection>();
  const bankPayment = ["deposit", "refund", "technician"].includes(action);
  const key = useRef({ fingerprint: "", requestId: "" });
  const lock = useRef(false);
  const busy = payment.isPending || obligation.isPending || settle.isPending || reverse.isPending || release.isPending;
  const accounting = permissions.maintenancePrice && permissions.accountingManage;
  const custodyHistory = customerHistory.data || history.data;
  const releaseReady = status === "cancelled" && Boolean(custodyHistory && custodyHistory.custody === "held" && custodyHistory.netServiceDepositIqd === 0) && !customerHistory.isFetching && !customerHistory.isError;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || lock.current) return;
    if (action === "release" && !releaseReady) { toast.error(text("راجع الودائع وإثبات العهدة قبل الرد؛ لا تفترض نجاحاً أو فشلاً سابقاً.", "Review deposits and custody evidence before release; do not assume a previous result.")); return; }
    if (bankSelectionEnabled && bankPayment) { const problem = bankSelectionProblem(method, "IQD", bank, method === "card"); if (problem) { toast.error(problem); return; } }
    const base = { id, effectiveDate: date, ...(bankSelectionEnabled && bankPayment && method === "card" && bank ? { bank } : {}) };
    const payload = { action, amount, method, reference, name, beneficiaryId, kind, treatment, reason, outcome, ...base };
    const fingerprint = JSON.stringify(payload);
    if (key.current.fingerprint !== fingerprint) key.current = { fingerprint, requestId: crypto.randomUUID() };
    const requestId = key.current.requestId;
    lock.current = true;
    try {
      if (action === "deposit" || action === "refund") await payment.mutateAsync({ ...base, requestId, action, amountIqd: Number(amount), paymentMethod: method, ...(reference ? { paymentReference: reference } : {}), ...(reason ? { reason } : {}) });
      else if (action === "obligation") await obligation.mutateAsync({ ...base, requestId, technicianKind: kind, beneficiaryId, beneficiaryName: name, costTreatment: treatment });
      else if (action === "technician") await settle.mutateAsync({ ...base, requestId, amountIqd: Number(amount), paymentMethod: method, ...(reference ? { paymentReference: reference } : {}) });
      else if (action === "reverse") await reverse.mutateAsync({ ...base, requestId, paymentEventId: beneficiaryId, reason, ...(reference ? { paymentReference: reference } : {}) });
      else await release.mutateAsync({ ...base, requestId, recipientName: name, confirmationReference: reference, outcome });
      toast.success(text("حُفظ الأثر الموثق؛ لم تتكرر كلفة الخدمة.", "The documented event was saved without recognizing cost again."));
      key.current = { fingerprint: "", requestId: "" };
      setBank(undefined);
      if (permissions.maintenancePrice) await history.refetch();
      if (permissions.maintenanceFinancialDelivery) await customerHistory.refetch();
      onChanged?.();
    } catch (error: any) { toast.error(error?.message || text("لم تتأكد العملية؛ راجع سجلها قبل إعادة المحاولة.", "Operation unconfirmed; check history before retrying.")); }
    finally { lock.current = false; }
  };
  const printEvent = (event: any) => {
    try {
      const frame = document.createElement("iframe"); frame.title = text("إيصال أثر الصيانة", "Maintenance event receipt"); frame.style.position = "fixed"; frame.style.left = "-9999px";
      frame.onload = () => setTimeout(() => { frame.contentWindow?.print(); setTimeout(() => frame.remove(), 60000); }, 350);
      frame.srcdoc = generateMaintenancePaymentReceipt({ id, customerName: record?.customerName || "", deviceModel: record?.deviceModel || "" }, event, settings);
      document.body.appendChild(frame);
    } catch (error: any) { toast.error(error.message); }
  };
  if (!permissions.maintenanceFinancialDelivery && !accounting) return null;
  return <details className="rounded-xl border border-border p-3">
    <summary className="cursor-pointer font-semibold">{text("العربون وأجر الفني وعهدة الجهاز", "Deposits, technician settlement and device custody")}</summary>
    <p className="my-2 text-sm text-muted-foreground">{text("كلفة الفني ليست إثبات دفع. التسوية هنا لا تنشئ مصروفاً جديداً؛ لا تسجلها مجدداً في المصاريف أو الرواتب.", "Labor cost is not proof of payment. This settlement creates no new expense; do not record it again in expenses or payroll.")}</p>
    {history.data && <p role="status" className="text-sm">{text("عربون الخدمة المتبقي", "Net service deposit")}: {history.data.netServiceDepositIqd.toLocaleString("en-US")} IQD · {text("مستحق الفني", "Technician outstanding")}: {history.data.technician.outstandingIqd.toLocaleString("en-US")} IQD · {history.data.custody === "released" ? text("العهدة مردودة", "Custody released") : text("الجهاز بعهدة المتجر", "Device held by store")}</p>}
    {history.isError && <p role="alert">{text("تعذر تحميل السجل المالي؛ لا تفترض عدم تنفيذ عملية سابقة.", "Financial history could not load; do not assume a previous operation failed.")}</p>}
    {customerHistory.isError && <p role="alert">{text("تعذر التحقق من عهدة الجهاز والودائع؛ رد العهدة غير متاح.", "Custody and deposits could not be verified; release is unavailable.")}</p>}
    {action === "release" && <p className="my-2 text-sm">{text("رد العهدة لا يضيف أجور إصلاح أو تشخيص ولا يمحو ديون العميل. يجب توثيق استرجاع القطع وتسوية الودائع بالقناة الأصلية؛ الرسوم الاختيارية تحتاج سياسة أعمال صريحة ومساراً مستقلاً معتمداً.", "Custody release adds no repair or diagnosis fees and never erases customer debts. Confirm physical part returns and original-channel deposit refunds first; optional charges require an explicit business policy and a separately approved workflow.")}</p>}
    <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2">
      <div><Label htmlFor={`repair-financial-action-${id}`}>{text("العملية", "Operation")}</Label><select id={`repair-financial-action-${id}`} value={action} onChange={e => setAction(e.target.value)} className="h-10 w-full rounded-md border bg-background px-2">
        {permissions.maintenanceFinancialDelivery && <><option value="deposit">{text("قبض عربون خدمة", "Receive service advance")}</option><option value="refund">{text("رد عربون الخدمة", "Refund service advance")}</option><option value="release">{text("رد جهاز غير مصلح بعد الإلغاء", "Release unrepaired cancelled device")}</option></>}
        {accounting && <><option value="obligation">{text("تثبيت مستحق الفني من الكلفة", "Record technician obligation from cost")}</option><option value="technician">{text("دفع مستحق الفني", "Pay technician obligation")}</option><option value="reverse">{text("عكس دفعة فني موثقة", "Reverse documented technician payment")}</option></>}
      </select></div>
      <div><Label htmlFor={`repair-financial-date-${id}`}>{text("تاريخ الأثر", "Effective date")}</Label><Input id={`repair-financial-date-${id}`} type="date" required value={date} onChange={e => setDate(e.target.value)} /></div>
      {["deposit", "refund", "technician"].includes(action) && <><div><Label htmlFor={`repair-financial-amount-${id}`}>{text("المبلغ IQD", "Amount IQD")}</Label><Input id={`repair-financial-amount-${id}`} type="number" min="1" step="1" max="2147483647" required value={amount} onChange={e => setAmount(e.target.value)} /></div><div><Label htmlFor={`repair-financial-method-${id}`}>{text("قناة الدفع", "Payment channel")}</Label><select id={`repair-financial-method-${id}`} value={method} onChange={e => setMethod(e.target.value as "cash" | "card")} className="h-10 w-full rounded-md border bg-background px-2"><option value="cash">{text("نقدي", "Cash")}</option><option value="card">{text("إلكتروني / بطاقة", "Electronic / card")}</option></select></div></>}
      {["obligation", "reverse"].includes(action) && <div><Label htmlFor={`repair-beneficiary-${id}`}>{action === "reverse" ? text("معرف حدث دفعة الفني", "Technician payment event ID") : text("معرف المستفيد / الموظف", "Beneficiary / employee ID")}</Label><Input id={`repair-beneficiary-${id}`} required value={beneficiaryId} onChange={e => setBeneficiaryId(e.target.value)} /></div>}
      {["obligation", "release"].includes(action) && <div><Label htmlFor={`repair-recipient-${id}`}>{action === "release" ? text("اسم مستلم الجهاز", "Device recipient name") : text("اسم المستفيد", "Beneficiary name")}</Label><Input id={`repair-recipient-${id}`} required value={name} onChange={e => setName(e.target.value)} /></div>}
      {action === "obligation" && <><select aria-label={text("نوع الفني", "Technician kind")} value={kind} onChange={e => setKind(e.target.value as typeof kind)} className="h-10 rounded-md border bg-background"><option value="external">{text("فني خارجي", "External technician")}</option><option value="internal">{text("موظف داخلي", "Internal employee")}</option></select><select aria-label={text("معالجة الأجر", "Cost treatment")} value={treatment} onChange={e => setTreatment(e.target.value as typeof treatment)} className="h-10 rounded-md border bg-background"><option value="independent">{text("استحقاق مستقل", "Independent obligation")}</option><option value="included_in_payroll">{text("مشمول بالراتب؛ لا يُدفع هنا", "Included in payroll; do not pay here")}</option></select></>}
      {action === "release" && <select aria-label={text("نتيجة الفحص", "Diagnosis outcome")} value={outcome} onChange={e => setOutcome(e.target.value as typeof outcome)} className="h-10 rounded-md border bg-background"><option value="unrepairable">{text("تعذر الإصلاح", "Unrepairable")}</option><option value="declined">{text("رفض الزبون", "Customer declined")}</option><option value="cancelled">{text("إلغاء الخدمة", "Cancelled service")}</option></select>}
      <div><Label htmlFor={`repair-payment-ref-${id}`}>{action === "release" ? text("مرجع إقرار الاستلام / التوقيع", "Receipt confirmation / signature reference") : text("مرجع الدفع الإلكتروني", "Electronic payment reference")}</Label><Input id={`repair-payment-ref-${id}`} required={method === "card" || action === "release"} value={reference} onChange={e => setReference(e.target.value)} /></div>
      {["refund", "reverse"].includes(action) && <div><Label htmlFor={`repair-payment-reason-${id}`}>{text("سبب الرد أو العكس", "Refund / reversal reason")}</Label><Input id={`repair-payment-reason-${id}`} minLength={5} required value={reason} onChange={e => setReason(e.target.value)} /></div>}
      {bankSelectionEnabled && bankPayment && <BankDocumentControl enabled={permissions.accountingManage} disabled={busy} currency="IQD" paymentMethod={method} value={bank} onChange={setBank} required />}
      {bankSelectionEnabled && action === "reverse" && <p role="note">عكس دفعة الفني يعيد الحساب الأصلي فقط؛ لا تختَر حساباً جديداً.</p>}
      <Button type="submit" disabled={busy || (action === "release" && !releaseReady)}>{busy ? text("جارٍ الحفظ…", "Saving…") : text("حفظ الأثر المالي / العهدة", "Save financial / custody event")}</Button>
    </form>
    {!history.data && customerHistory.data && <p role="status" className="text-sm">{text("عربون الخدمة المتبقي", "Net service deposit")}: {customerHistory.data.netServiceDepositIqd.toLocaleString("en-US")} IQD · {customerHistory.data.custody === "released" ? text("العهدة مردودة", "Custody released") : text("الجهاز بعهدة المتجر", "Device held by store")}</p>}
    {(history.data?.events || customerHistory.data?.events)?.map((event: any) => <p className="mt-2 break-all text-xs text-muted-foreground" key={event.id}><bdi>{event.id}</bdi> · {event.eventType} · {event.amountIqd != null ? `${event.amountIqd.toLocaleString("en-US")} IQD` : event.recipientName || ""}{["service_deposit", "service_deposit_refund", "delivered", "custody_released"].includes(event.eventType) && <Button type="button" variant="outline" size="sm" onClick={() => printEvent(event)}>{text("طباعة الأثر الموثق", "Print documented event")}</Button>}</p>)}
  </details>;
}
