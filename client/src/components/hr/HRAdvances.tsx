import { useDisplayCopy } from "@/lib/displayCopy";
import { formatDate } from "@/lib/formatDate";
import { useState } from "react";
import { motion } from "framer-motion";
import { Plus, Check, X, HandCoins, CreditCard, ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { businessDate } from "@shared/businessDate";
import { usePermissions } from "@/hooks/usePermissions";

const statusColors: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  approved: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  rejected: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
  deducted: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
};

export function HRAdvances() {
  const uiCopy = useDisplayCopy();
  const { canManage } = usePermissions();
  const canFundAdvance = canManage("hrAdvances") && canManage("accounting");
  const statusLabels: Record<string, string> = {
    pending: uiCopy("معلق"), approved: uiCopy("مقبول"), rejected: uiCopy("مرفوض"), deducted: uiCopy("تم الخصم"),
  };
  const [statusFilter, setStatusFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [fundingTarget, setFundingTarget] = useState<string | null>(null);
  const [fundingKind, setFundingKind] = useState<"cash" | "bank_transfer" | "opening">("cash");
  const [fundingReference, setFundingReference] = useState("");
  const [reversalTarget, setReversalTarget] = useState<string | null>(null);
  const [fundingDate, setFundingDate] = useState(businessDate());
  const [form, setForm] = useState({
    employeeId: "",
    amount: 0,
    currency: "IQD" as "IQD" | "USD",
    requestDate: businessDate(),
    reason: "",
    numberOfInstallments: 1,
  });

  const utils = trpc.useUtils();
  const { data: advances = [], isLoading } = trpc.hr.advances.list.useQuery({ status: statusFilter as any });
  const { data: employees = [] } = trpc.hr.employees.list.useQuery({ status: "active" });

  const createMutation = trpc.hr.advances.create.useMutation({
    onSuccess: () => { utils.hr.advances.invalidate(); utils.hr.employees.stats.invalidate(); setShowForm(false); toast.success(uiCopy("تم تسجيل السلفة")); },
    onError: (e: any) => toast.error(e.message),
  });
  const approveMutation = trpc.hr.advances.approve.useMutation({
    onSuccess: () => { utils.hr.advances.invalidate(); utils.hr.employees.stats.invalidate(); toast.success(uiCopy("تم قبول السلفة")); },
    onError: (e: any) => toast.error(e.message),
  });
  const rejectMutation = trpc.hr.advances.reject.useMutation({
    onSuccess: () => { utils.hr.advances.invalidate(); utils.hr.employees.stats.invalidate(); toast.success(uiCopy("تم رفض السلفة")); },
    onError: (e: any) => toast.error(e.message),
  });
  const fundingSaved = () => {
    utils.hr.advances.invalidate(); utils.hr.employees.stats.invalidate();
    utils.hr.payroll.invalidate(); utils.hr.installments.invalidate();
    setFundingTarget(null); toast.success(uiCopy("تم توثيق صرف السلفة"));
  };
  const disburseMutation = trpc.hr.advances.disburse.useMutation({ onSuccess: fundingSaved, onError: e => toast.error(e.message) });
  const openingMutation = trpc.hr.advances.documentOpening.useMutation({ onSuccess: fundingSaved, onError: e => toast.error(e.message) });
  const reverseFundingMutation = trpc.hr.advances.voidDisbursement.useMutation({
    onSuccess: () => { setReversalTarget(null); fundingSaved(); }, onError: e => toast.error(e.message),
  });
  const fundingPending = disburseMutation.isPending || openingMutation.isPending;

  const payInstallmentMutation = trpc.hr.installments.markPaid.useMutation({
    onSuccess: () => { utils.hr.advances.invalidate(); utils.hr.installments.invalidate(); toast.success(uiCopy("تم تسجيل دفع القسط")); },
    onError: (e: any) => toast.error(e.message),
  });

  const getEmployeeName = (id: string) => (employees as any[]).find((e: any) => e.id === id)?.name || "غير معروف";

  const handleSubmit = () => {
    if (!form.employeeId || form.amount <= 0) {
      toast.error(uiCopy("يرجى ملء جميع الحقول المطلوبة"));
      return;
    }
    createMutation.mutate({
      employeeId: form.employeeId,
      amount: form.amount,
      currency: form.currency,
      requestDate: form.requestDate,
      reason: form.reason || undefined,
      numberOfInstallments: form.numberOfInstallments,
    });
  };

  const monthlyInstallment = form.amount > 0 && form.numberOfInstallments > 0
    ? Math.ceil(form.amount / form.numberOfInstallments)
    : 0;

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="counter-toolbar justify-between">
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
          className="h-11 rounded-[3px] border border-[var(--counter-line)] bg-[var(--counter-panel)] px-3 text-sm">
          <option value="all">{uiCopy("الكل")}</option>
          <option value="pending">{uiCopy("المعلقة")}</option>
          <option value="approved">{uiCopy("المقبولة")}</option>
          <option value="deducted">{uiCopy("المخصومة")}</option>
          <option value="rejected">{uiCopy("المرفوضة")}</option>
        </select>
        <Button onClick={() => { setForm({ employeeId: "", amount: 0, currency: "IQD", requestDate: businessDate(), reason: "", numberOfInstallments: 1 }); setShowForm(true); }}
          className="counter-action-primary">
          <Plus className="w-4 h-4 ml-1.5" />{uiCopy("تسجيل سلفة")}</Button>
      </div>

      {/* Advances List */}
      {isLoading ? (
        <div className="space-y-3">
          {[1,2,3].map(i => <div key={i} className="counter-panel h-20 animate-pulse rounded-[3px] p-5" />)}
        </div>
      ) : (advances as any[]).length === 0 ? (
        <div className="counter-panel py-16 text-center">
          <HandCoins className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" />
          <p className="text-gray-500 dark:text-gray-400">{uiCopy("لا يوجد سلف مسجلة")}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {(advances as any[]).map((adv: any, i: number) => (
            <motion.div
              key={adv.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.03 }}
              className="counter-panel overflow-hidden rounded-[3px]"
            >
              <div className="p-4">
                <div className="counter-toolbar justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-[3px] bg-[#f6ecea] text-xs font-bold text-[#c2362b]">
                      {getEmployeeName(adv.employeeId).charAt(0)}
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">{getEmployeeName(adv.employeeId)}</p>
                      <p className="counter-num text-xs text-muted-foreground">
                        {Number(adv.amount).toLocaleString("en-US")} {adv.currency === "IQD" ? uiCopy("د.ع") : "$"} &middot; {adv.requestDate}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {adv.numberOfInstallments > 1 && (
                      <span className="counter-status border border-[#c9c3b8] bg-[#e3e9f1] text-[#112b4f]">
                        {adv.numberOfInstallments}{uiCopy(" أقساط")}</span>
                    )}
                    <Badge className={`text-[0.75rem] ${statusColors[adv.status]}`}>
                      {statusLabels[adv.status]}
                    </Badge>
                    {canFundAdvance && adv.status === "approved" && !adv.funding && (
                      <Button size="sm" variant="outline" onClick={() => {
                        setFundingTarget(adv.id); setFundingReference(""); setFundingKind("cash"); setFundingDate(businessDate());
                      }}>{uiCopy("توثيق الصرف")}</Button>
                    )}
                    {adv.funding && <Badge variant="outline">{adv.funding.reversedAt ? uiCopy("عُكس دليل الصرف") : adv.funding.kind === "opening" ? uiCopy("رصيد سابق موثق") : uiCopy("مصروفة")}</Badge>}
                    {canFundAdvance && adv.funding && !adv.funding.reversedAt && Number(adv.totalPaid) === 0 && <Button size="sm" variant="outline" onClick={() => { setReversalTarget(adv.id); setFundingReference(""); }}>{uiCopy("عكس الصرف")}</Button>}
                    {adv.status === "pending" && (
                      <div className="flex gap-1">
                        <Button size="icon" variant="ghost" className="h-8 w-8 text-[#2b7a4b] hover:bg-[#eef5f3]" aria-label={uiCopy("قبول السلفة")} onClick={() => approveMutation.mutate({ id: adv.id })}>
                          <Check className="w-4 h-4" />
                        </Button>
                        <Button size="icon" variant="ghost" className="h-8 w-8 text-[#c2362b] hover:bg-[#f6ecea]" aria-label={uiCopy("رفض السلفة")} onClick={() => rejectMutation.mutate({ id: adv.id })}>
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                    )}
                    {adv.numberOfInstallments > 1 && adv.status === "approved" && (
                      <Button size="icon" variant="ghost" className="h-8 w-8"
                        aria-label={expandedId === adv.id ? uiCopy("إخفاء تفاصيل الأقساط") : uiCopy("عرض تفاصيل الأقساط")}
                        onClick={() => setExpandedId(expandedId === adv.id ? null : adv.id)}>
                        {expandedId === adv.id ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </Button>
                    )}
                  </div>
                </div>
                {adv.reason && (
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 pr-[52px]">{uiCopy("السبب: ")}{adv.reason}</p>
                )}
                {adv.status === "approved" && !adv.funding && <p className="text-xs text-amber-700 mt-2">{uiCopy("الاعتماد لا يعني التسليم؛ لن تسترد السلفة قبل توثيق صرفها أو رصيدها السابق.")}</p>}
                {adv.funding && <p className="text-xs text-muted-foreground mt-2">{formatDate(adv.funding.effectiveDate)} · {adv.funding.reference}</p>}
                {adv.numberOfInstallments > 1 && (
                  <div className="mt-2 pr-[52px]">
                    <div className="flex items-center gap-2 text-xs">
                      <CreditCard className="w-3.5 h-3.5 text-gray-400" />
                      <span className="text-gray-500">{uiCopy("القسط الشهري: ")}{Number(adv.monthlyInstallment || Math.ceil(adv.amount / adv.numberOfInstallments)).toLocaleString("en-US")} {adv.currency === "IQD" ? uiCopy("د.ع") : "$"}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Installments Detail */}
              {expandedId === adv.id && adv.numberOfInstallments > 1 && (
                <InstallmentsDetail advanceId={adv.id} onPay={(id) => payInstallmentMutation.mutate({ installmentId: id })} />
              )}
            </motion.div>
          ))}
        </div>
      )}

      {/* Create Advance Dialog */}
      <Dialog open={showForm} onOpenChange={(open) => { if (!open) setShowForm(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{uiCopy("تسجيل سلفة جديدة")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <Label>{uiCopy("الموظف *")}</Label>
              <select value={form.employeeId} onChange={e => setForm(f => ({ ...f, employeeId: e.target.value }))}
                className="mt-1 h-11 w-full rounded-[3px] border border-input bg-background px-3 text-sm">
                <option value="">{uiCopy("اختر الموظف")}</option>
                {(employees as any[]).map((e: any) => (
                  <option key={e.id} value={e.id}>{e.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{uiCopy("المبلغ *")}</Label>
                <Input type="number" min={1} value={form.amount || ""} onChange={(e) => setForm(f => ({ ...f, amount: Number(e.target.value) }))} />
              </div>
              <div>
                <Label>{uiCopy("العملة")}</Label>
                <select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value as any }))}
                  className="mt-1 h-11 w-full rounded-[3px] border border-input bg-background px-3 text-sm">
                  <option value="IQD">{uiCopy("دينار عراقي")}</option>
                  <option value="USD">{uiCopy("دولار أمريكي")}</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{uiCopy("عدد الأقساط")}</Label>
                <Input type="number" min={1} max={24} value={form.numberOfInstallments}
                  onChange={(e) => setForm(f => ({ ...f, numberOfInstallments: Math.max(1, Number(e.target.value)) }))} />
              </div>
              <div>
                <Label>{uiCopy("القسط الشهري")}</Label>
                <div className="counter-num mt-1 rounded-[3px] border border-[var(--counter-line)] bg-[var(--counter-bar)] p-2 text-sm text-foreground">
                  {monthlyInstallment.toLocaleString("en-US")} {form.currency === "IQD" ? uiCopy("د.ع") : "$"}
                </div>
              </div>
            </div>
            <div>
              <Label>{uiCopy("تاريخ الطلب")}</Label>
              <Input type="date" value={form.requestDate} onChange={(e) => setForm(f => ({ ...f, requestDate: e.target.value }))} />
            </div>
            <div>
              <Label>{uiCopy("السبب")}</Label>
              <Textarea value={form.reason} onChange={(e) => setForm(f => ({ ...f, reason: e.target.value }))} rows={2} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowForm(false)}>{uiCopy("إلغاء")}</Button>
            <Button onClick={handleSubmit} disabled={createMutation.isPending}>
              {createMutation.isPending ? uiCopy("جاري الحفظ...") : uiCopy("تسجيل السلفة")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={fundingTarget !== null} onOpenChange={open => { if (!open && !fundingPending) setFundingTarget(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{uiCopy("توثيق صرف السلفة")}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">{uiCopy("الصرف الجديد يخرج أصل السلفة مرة واحدة. إذا سبق تسليمها فلا تصرفها ثانية؛ اختر رصيداً سابقاً موثقاً وأدخل مرجع السند السابق.")}</p>
          <Label htmlFor="hr-funding-kind">{uiCopy("طريقة التوثيق")}</Label>
          <select id="hr-funding-kind" className="h-11 border rounded px-3" value={fundingKind} disabled={fundingPending} onChange={e => setFundingKind(e.target.value as typeof fundingKind)}>
            <option value="cash">{uiCopy("نقدي من قاصة اليوم")}</option>
            <option value="bank_transfer">{uiCopy("تحويل بنكي")}</option>
            <option value="opening">{uiCopy("رصيد سابق موثق — بلا صرف جديد")}</option>
          </select>
          <Label htmlFor="hr-funding-reference">{uiCopy("مرجع السند أو التحويل وسبب التوثيق")}</Label>
          <Textarea id="hr-funding-reference" maxLength={500} disabled={fundingPending} value={fundingReference} onChange={e => setFundingReference(e.target.value)} />
          {fundingKind === "opening" && <>
            <Label htmlFor="hr-funding-date">{uiCopy("تاريخ التسليم السابق")}</Label>
            <Input id="hr-funding-date" type="date" max={businessDate()} disabled={fundingPending} value={fundingDate} onChange={e => setFundingDate(e.target.value)} />
          </>}
          <DialogFooter>
            <Button variant="outline" disabled={fundingPending} onClick={() => setFundingTarget(null)}>{uiCopy("إلغاء")}</Button>
            <Button disabled={fundingPending || fundingReference.trim().length < (fundingKind === "opening" ? 10 : 3)} onClick={() => {
              if (!fundingTarget || fundingPending) return;
              if (fundingKind === "opening") openingMutation.mutate({ id: fundingTarget, reference: fundingReference, effectiveDate: fundingDate });
              else disburseMutation.mutate({ id: fundingTarget, paymentMethod: fundingKind, reference: fundingReference });
            }}>{fundingPending ? uiCopy("جاري الحفظ...") : uiCopy("تأكيد التوثيق")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={reversalTarget !== null} onOpenChange={open => { if (!open && !reverseFundingMutation.isPending) setReversalTarget(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{uiCopy("عكس صرف السلفة")}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">{uiCopy("يسجل العكس بتاريخ اليوم ويحفظ دليل الصرف الأصلي. لا يمكن عكس سلفة لها استردادات قائمة، ولا يعاد صرف نفس الطلب بعد عكسه. عكس رصيد سابق يلغـي توثيقه فقط ولا يولد نقداً.")}</p>
          <Label htmlFor="hr-funding-reversal-reason">{uiCopy("سبب العكس")}</Label>
          <Textarea id="hr-funding-reversal-reason" maxLength={500} disabled={reverseFundingMutation.isPending} value={fundingReference} onChange={e => setFundingReference(e.target.value)} />
          <DialogFooter>
            <Button variant="outline" disabled={reverseFundingMutation.isPending} onClick={() => setReversalTarget(null)}>{uiCopy("إلغاء")}</Button>
            <Button disabled={reverseFundingMutation.isPending || fundingReference.trim().length < 3} onClick={() => { if (reversalTarget) reverseFundingMutation.mutate({ id: reversalTarget, reason: fundingReference }); }}>{uiCopy("تأكيد العكس")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function InstallmentsDetail({ advanceId, onPay }: { advanceId: string; onPay: (id: string) => void }) {
  const uiCopy = useDisplayCopy();
  const { data: installments = [], isLoading } = trpc.hr.installments.listByAdvance.useQuery({ advanceId });

  if (isLoading) return <div className="px-4 pb-4"><div className="animate-pulse h-8 bg-gray-100 dark:bg-white/5 rounded" /></div>;

  if ((installments as any[]).length === 0) {
    return <div className="px-4 pb-4 text-xs text-gray-400">{uiCopy("لا توجد أقساط مسجلة بعد")}</div>;
  }

  return (
    <div className="border-t border-[var(--counter-grid)] px-4 pb-4 pt-3">
      <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">{uiCopy("تفاصيل الأقساط:")}</p>
      <div className="space-y-2">
        {(installments as any[]).map((inst: any, idx: number) => (
          <div key={inst.id} className="flex items-center justify-between rounded-[3px] bg-[var(--counter-bar)] px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-gray-500">{uiCopy("قسط ")}{idx + 1}</span>
              <span className="font-medium text-gray-700 dark:text-gray-300">{Number(inst.amount).toLocaleString("en-US")}</span>
              <span className="text-gray-400">{formatDate(inst.dueDate)}</span>
            </div>
            <div className="flex items-center gap-2">
              {inst.isPaid ? (
                <Badge className="bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 text-[0.75rem]">{uiCopy("مدفوع ")}{inst.paidAt ? `(${inst.paidAt.split("T")[0]})` : ""}
                </Badge>
              ) : (
                <Button size="sm" variant="outline" className="h-6 text-[0.75rem] px-2 rounded-md"
                  onClick={() => onPay(inst.id)}>{uiCopy("تسجيل دفع")}</Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
