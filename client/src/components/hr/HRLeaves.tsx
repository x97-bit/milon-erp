import { useState } from "react";
import { motion } from "framer-motion";
import { Plus, Check, X, CalendarOff, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

const statusLabels: Record<string, string> = {
  pending: "معلق", approved: "مقبول", rejected: "مرفوض", cancelled: "ملغي",
};
const statusColors: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  approved: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  rejected: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
  cancelled: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400",
};

export function HRLeaves() {
  const [statusFilter, setStatusFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ employeeId: "", leaveTypeId: "", startDate: "", endDate: "", totalDays: 1, reason: "" });

  const utils = trpc.useUtils();
  const { data: leaves = [], isLoading } = trpc.hr.leaves.list.useQuery({ status: statusFilter as any });
  const { data: employees = [] } = trpc.hr.employees.list.useQuery({ status: "active" });
  const { data: leaveTypes = [] } = trpc.hr.leaveTypes.list.useQuery();

  const createMutation = trpc.hr.leaves.create.useMutation({
    onSuccess: () => { utils.hr.leaves.invalidate(); utils.hr.employees.stats.invalidate(); setShowForm(false); toast.success("تم تقديم طلب الإجازة"); },
    onError: (e) => toast.error(e.message),
  });
  const approveMutation = trpc.hr.leaves.approve.useMutation({
    onSuccess: () => { utils.hr.leaves.invalidate(); utils.hr.employees.stats.invalidate(); toast.success("تم قبول الطلب"); },
    onError: (e) => toast.error(e.message),
  });
  const rejectMutation = trpc.hr.leaves.reject.useMutation({
    onSuccess: () => { utils.hr.leaves.invalidate(); utils.hr.employees.stats.invalidate(); toast.success("تم رفض الطلب"); },
    onError: (e) => toast.error(e.message),
  });

  const handleSubmit = () => {
    if (!form.employeeId || !form.leaveTypeId || !form.startDate || !form.endDate) {
      toast.error("يرجى ملء جميع الحقول المطلوبة");
      return;
    }
    createMutation.mutate({
      employeeId: form.employeeId,
      leaveTypeId: form.leaveTypeId,
      startDate: form.startDate,
      endDate: form.endDate,
      totalDays: form.totalDays,
      reason: form.reason || undefined,
    });
  };

  // Auto-calculate days
  const calcDays = (start: string, end: string) => {
    if (!start || !end) return 1;
    const diff = (new Date(end).getTime() - new Date(start).getTime()) / (1000 * 60 * 60 * 24);
    return Math.max(1, Math.round(diff) + 1);
  };

  const getEmployeeName = (id: string) => (employees as any[]).find((e: any) => e.id === id)?.name || "غير معروف";
  const getLeaveTypeName = (id: string) => (leaveTypes as any[]).find((t: any) => t.id === id)?.name || "غير محدد";

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex items-center justify-between">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[130px] bg-white dark:bg-[#252547] border-gray-200 dark:border-white/10 rounded-xl">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">الكل</SelectItem>
            <SelectItem value="pending">المعلقة</SelectItem>
            <SelectItem value="approved">المقبولة</SelectItem>
            <SelectItem value="rejected">المرفوضة</SelectItem>
          </SelectContent>
        </Select>
        <Button onClick={() => { setForm({ employeeId: "", leaveTypeId: "", startDate: "", endDate: "", totalDays: 1, reason: "" }); setShowForm(true); }} className="bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white rounded-xl shadow-md">
          <Plus className="w-4 h-4 ml-1.5" />
          طلب إجازة
        </Button>
      </div>

      {/* Leave List */}
      {isLoading ? (
        <div className="space-y-3">
          {[1,2,3].map(i => <div key={i} className="bg-white dark:bg-[#252547] rounded-2xl p-5 animate-pulse h-24" />)}
        </div>
      ) : (leaves as any[]).length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-[#252547] rounded-2xl border border-gray-100 dark:border-white/5">
          <CalendarOff className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" />
          <p className="text-gray-500 dark:text-gray-400">لا يوجد طلبات إجازة</p>
        </div>
      ) : (
        <div className="space-y-3">
          {(leaves as any[]).map((leave: any, i: number) => (
            <motion.div
              key={leave.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.03 }}
              className="bg-white dark:bg-[#252547] rounded-2xl p-4 border border-gray-100 dark:border-white/5"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-orange-400 to-pink-500 flex items-center justify-center text-white text-xs font-bold">
                    {getEmployeeName(leave.employeeId).charAt(0)}
                  </div>
                  <div>
                    <p className="font-medium text-gray-900 dark:text-white text-sm">{getEmployeeName(leave.employeeId)}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {getLeaveTypeName(leave.leaveTypeId)} &middot; {leave.totalDays} يوم
                    </p>
                    <p className="text-[10px] text-gray-400 dark:text-gray-500 mt-0.5">
                      {leave.startDate} → {leave.endDate}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge className={`text-[10px] ${statusColors[leave.status]}`}>
                    {statusLabels[leave.status]}
                  </Badge>
                  {leave.status === "pending" && (
                    <div className="flex gap-1">
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-green-600 hover:bg-green-50" onClick={() => approveMutation.mutate({ id: leave.id })}>
                        <Check className="w-4 h-4" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-red-600 hover:bg-red-50" onClick={() => rejectMutation.mutate({ id: leave.id })}>
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
              {leave.reason && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 pr-[52px]">السبب: {leave.reason}</p>
              )}
            </motion.div>
          ))}
        </div>
      )}

      {/* Create Leave Dialog */}
      <Dialog open={showForm} onOpenChange={(open) => { if (!open) setShowForm(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>طلب إجازة جديد</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <Label>الموظف *</Label>
              <Select value={form.employeeId} onValueChange={(v) => setForm(f => ({ ...f, employeeId: v }))}>
                <SelectTrigger><SelectValue placeholder="اختر الموظف" /></SelectTrigger>
                <SelectContent>
                  {(employees as any[]).map((e: any) => (
                    <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>نوع الإجازة *</Label>
              <Select value={form.leaveTypeId} onValueChange={(v) => setForm(f => ({ ...f, leaveTypeId: v }))}>
                <SelectTrigger><SelectValue placeholder="اختر النوع" /></SelectTrigger>
                <SelectContent>
                  {(leaveTypes as any[]).map((t: any) => (
                    <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>من تاريخ *</Label>
                <Input type="date" value={form.startDate} onChange={(e) => {
                  const start = e.target.value;
                  setForm(f => ({ ...f, startDate: start, totalDays: calcDays(start, f.endDate) }));
                }} />
              </div>
              <div>
                <Label>إلى تاريخ *</Label>
                <Input type="date" value={form.endDate} onChange={(e) => {
                  const end = e.target.value;
                  setForm(f => ({ ...f, endDate: end, totalDays: calcDays(f.startDate, end) }));
                }} />
              </div>
            </div>
            <div>
              <Label>عدد الأيام: <strong>{form.totalDays}</strong></Label>
            </div>
            <div>
              <Label>السبب</Label>
              <Textarea value={form.reason} onChange={(e) => setForm(f => ({ ...f, reason: e.target.value }))} rows={2} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowForm(false)}>إلغاء</Button>
            <Button onClick={handleSubmit} disabled={createMutation.isPending}>
              {createMutation.isPending ? "جاري الإرسال..." : "تقديم الطلب"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
