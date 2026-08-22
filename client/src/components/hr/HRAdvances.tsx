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

const statusLabels: Record<string, string> = {
  pending: "معلق", approved: "مقبول", rejected: "مرفوض", deducted: "تم الخصم",
};
const statusColors: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  approved: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  rejected: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
  deducted: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
};

export function HRAdvances() {
  const [statusFilter, setStatusFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [form, setForm] = useState({
    employeeId: "",
    amount: 0,
    currency: "IQD" as "IQD" | "USD",
    requestDate: new Date().toISOString().split("T")[0],
    reason: "",
    numberOfInstallments: 1,
  });

  const utils = trpc.useUtils();
  const { data: advances = [], isLoading } = trpc.hr.advances.list.useQuery({ status: statusFilter as any });
  const { data: employees = [] } = trpc.hr.employees.list.useQuery({ status: "active" });

  const createMutation = trpc.hr.advances.create.useMutation({
    onSuccess: () => { utils.hr.advances.invalidate(); utils.hr.employees.stats.invalidate(); setShowForm(false); toast.success("تم تسجيل السلفة"); },
    onError: (e: any) => toast.error(e.message),
  });
  const approveMutation = trpc.hr.advances.approve.useMutation({
    onSuccess: () => { utils.hr.advances.invalidate(); utils.hr.employees.stats.invalidate(); toast.success("تم قبول السلفة"); },
    onError: (e: any) => toast.error(e.message),
  });
  const rejectMutation = trpc.hr.advances.reject.useMutation({
    onSuccess: () => { utils.hr.advances.invalidate(); utils.hr.employees.stats.invalidate(); toast.success("تم رفض السلفة"); },
    onError: (e: any) => toast.error(e.message),
  });

  const payInstallmentMutation = trpc.hr.installments.markPaid.useMutation({
    onSuccess: () => { utils.hr.advances.invalidate(); utils.hr.installments.invalidate(); toast.success("تم تسجيل دفع القسط"); },
    onError: (e: any) => toast.error(e.message),
  });

  const getEmployeeName = (id: string) => (employees as any[]).find((e: any) => e.id === id)?.name || "غير معروف";

  const handleSubmit = () => {
    if (!form.employeeId || form.amount <= 0) {
      toast.error("يرجى ملء جميع الحقول المطلوبة");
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
      <div className="flex items-center justify-between">
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
          className="rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-[#252547] px-3 py-2 text-sm">
          <option value="all">الكل</option>
          <option value="pending">المعلقة</option>
          <option value="approved">المقبولة</option>
          <option value="deducted">المخصومة</option>
          <option value="rejected">المرفوضة</option>
        </select>
        <Button onClick={() => { setForm({ employeeId: "", amount: 0, currency: "IQD", requestDate: new Date().toISOString().split("T")[0], reason: "", numberOfInstallments: 1 }); setShowForm(true); }}
          className="bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white rounded-xl shadow-md">
          <Plus className="w-4 h-4 ml-1.5" />
          تسجيل سلفة
        </Button>
      </div>

      {/* Advances List */}
      {isLoading ? (
        <div className="space-y-3">
          {[1,2,3].map(i => <div key={i} className="bg-white dark:bg-[#252547] rounded-2xl p-5 animate-pulse h-20" />)}
        </div>
      ) : (advances as any[]).length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-[#252547] rounded-2xl border border-gray-100 dark:border-white/5">
          <HandCoins className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" />
          <p className="text-gray-500 dark:text-gray-400">لا يوجد سلف مسجلة</p>
        </div>
      ) : (
        <div className="space-y-3">
          {(advances as any[]).map((adv: any, i: number) => (
            <motion.div
              key={adv.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.03 }}
              className="bg-white dark:bg-[#252547] rounded-2xl border border-gray-100 dark:border-white/5 overflow-hidden"
            >
              <div className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-gradient-to-br from-red-400 to-orange-500 flex items-center justify-center text-white text-xs font-bold">
                      {getEmployeeName(adv.employeeId).charAt(0)}
                    </div>
                    <div>
                      <p className="font-medium text-gray-900 dark:text-white text-sm">{getEmployeeName(adv.employeeId)}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {Number(adv.amount).toLocaleString()} {adv.currency === "IQD" ? "د.ع" : "$"} &middot; {adv.requestDate}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {adv.numberOfInstallments > 1 && (
                      <span className="text-xs text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/30 px-2 py-0.5 rounded-full">
                        {adv.numberOfInstallments} أقساط
                      </span>
                    )}
                    <Badge className={`text-[10px] ${statusColors[adv.status]}`}>
                      {statusLabels[adv.status]}
                    </Badge>
                    {adv.status === "pending" && (
                      <div className="flex gap-1">
                        <Button size="icon" variant="ghost" className="h-7 w-7 text-green-600 hover:bg-green-50" onClick={() => approveMutation.mutate({ id: adv.id })}>
                          <Check className="w-4 h-4" />
                        </Button>
                        <Button size="icon" variant="ghost" className="h-7 w-7 text-red-600 hover:bg-red-50" onClick={() => rejectMutation.mutate({ id: adv.id })}>
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                    )}
                    {adv.numberOfInstallments > 1 && adv.status === "approved" && (
                      <Button size="icon" variant="ghost" className="h-7 w-7"
                        onClick={() => setExpandedId(expandedId === adv.id ? null : adv.id)}>
                        {expandedId === adv.id ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </Button>
                    )}
                  </div>
                </div>
                {adv.reason && (
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 pr-[52px]">السبب: {adv.reason}</p>
                )}
                {adv.numberOfInstallments > 1 && (
                  <div className="mt-2 pr-[52px]">
                    <div className="flex items-center gap-2 text-xs">
                      <CreditCard className="w-3.5 h-3.5 text-gray-400" />
                      <span className="text-gray-500">القسط الشهري: {Number(adv.monthlyInstallment || Math.ceil(adv.amount / adv.numberOfInstallments)).toLocaleString()} {adv.currency === "IQD" ? "د.ع" : "$"}</span>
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
            <DialogTitle>تسجيل سلفة جديدة</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <Label>الموظف *</Label>
              <select value={form.employeeId} onChange={e => setForm(f => ({ ...f, employeeId: e.target.value }))}
                className="w-full mt-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#1e1e3a] p-2 text-sm">
                <option value="">اختر الموظف</option>
                {(employees as any[]).map((e: any) => (
                  <option key={e.id} value={e.id}>{e.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>المبلغ *</Label>
                <Input type="number" min={1} value={form.amount || ""} onChange={(e) => setForm(f => ({ ...f, amount: Number(e.target.value) }))} />
              </div>
              <div>
                <Label>العملة</Label>
                <select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value as any }))}
                  className="w-full mt-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#1e1e3a] p-2 text-sm">
                  <option value="IQD">دينار عراقي</option>
                  <option value="USD">دولار أمريكي</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>عدد الأقساط</Label>
                <Input type="number" min={1} max={24} value={form.numberOfInstallments}
                  onChange={(e) => setForm(f => ({ ...f, numberOfInstallments: Math.max(1, Number(e.target.value)) }))} />
              </div>
              <div>
                <Label>القسط الشهري</Label>
                <div className="mt-1 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 p-2 text-sm text-gray-700 dark:text-gray-300">
                  {monthlyInstallment.toLocaleString()} {form.currency === "IQD" ? "د.ع" : "$"}
                </div>
              </div>
            </div>
            <div>
              <Label>تاريخ الطلب</Label>
              <Input type="date" value={form.requestDate} onChange={(e) => setForm(f => ({ ...f, requestDate: e.target.value }))} />
            </div>
            <div>
              <Label>السبب</Label>
              <Textarea value={form.reason} onChange={(e) => setForm(f => ({ ...f, reason: e.target.value }))} rows={2} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowForm(false)}>إلغاء</Button>
            <Button onClick={handleSubmit} disabled={createMutation.isPending}>
              {createMutation.isPending ? "جاري الحفظ..." : "تسجيل السلفة"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function InstallmentsDetail({ advanceId, onPay }: { advanceId: string; onPay: (id: string) => void }) {
  const { data: installments = [], isLoading } = trpc.hr.installments.listByAdvance.useQuery({ advanceId });

  if (isLoading) return <div className="px-4 pb-4"><div className="animate-pulse h-8 bg-gray-100 dark:bg-white/5 rounded" /></div>;

  if ((installments as any[]).length === 0) {
    return <div className="px-4 pb-4 text-xs text-gray-400">لا توجد أقساط مسجلة بعد</div>;
  }

  return (
    <div className="border-t border-gray-100 dark:border-white/5 px-4 pb-4 pt-3">
      <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">تفاصيل الأقساط:</p>
      <div className="space-y-2">
        {(installments as any[]).map((inst: any, idx: number) => (
          <div key={inst.id} className="flex items-center justify-between text-xs bg-gray-50 dark:bg-white/5 rounded-lg px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-gray-500">قسط {idx + 1}</span>
              <span className="font-medium text-gray-700 dark:text-gray-300">{Number(inst.amount).toLocaleString()}</span>
              <span className="text-gray-400">{formatDate(inst.dueDate)}</span>
            </div>
            <div className="flex items-center gap-2">
              {inst.isPaid ? (
                <Badge className="bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 text-[10px]">
                  مدفوع {inst.paidAt ? `(${inst.paidAt.split("T")[0]})` : ""}
                </Badge>
              ) : (
                <Button size="sm" variant="outline" className="h-6 text-[10px] px-2 rounded-md"
                  onClick={() => onPay(inst.id)}>
                  تسجيل دفع
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
