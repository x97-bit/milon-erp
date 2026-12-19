import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { formatDate } from "@/lib/formatDate";
import { useState, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Plus, Edit2, Trash2, Award, AlertTriangle, TrendingUp, TrendingDown } from "lucide-react";
import { toast } from "sonner";
import { businessDate } from "@shared/businessDate";

export function HRRewardsPenalties() {
  const uiCopy = useDisplayCopy();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<"all" | "reward" | "penalty">("all");
  const [form, setForm] = useState({
    employeeId: "",
    type: "reward" as "reward" | "penalty",
    amount: 0,
    reason: "",
    date: businessDate(),
  });

  const utils = trpc.useUtils();
  const { data: items, isLoading } = trpc.hr.rewardsPenalties.list.useQuery({ type: filterType });
  const { data: employees } = trpc.hr.employees.list.useQuery({ status: "active" });

  const createMutation = trpc.hr.rewardsPenalties.create.useMutation({
    onSuccess: () => {
      utils.hr.rewardsPenalties.list.invalidate();
      setShowForm(false);
      resetForm();
      toast.success(uiCopy("تمت الإضافة بنجاح"));
    },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.hr.rewardsPenalties.update.useMutation({
    onSuccess: () => {
      utils.hr.rewardsPenalties.list.invalidate();
      setShowForm(false);
      setEditingId(null);
      resetForm();
      toast.success(uiCopy("تم التحديث بنجاح"));
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.hr.rewardsPenalties.delete.useMutation({
    onSuccess: () => {
      utils.hr.rewardsPenalties.list.invalidate();
      toast.success(uiCopy("تم الحذف"));
    },
    onError: (err) => toast.error(err.message),
  });

  const resetForm = () => {
    setForm({ employeeId: "", type: "reward", amount: 0, reason: "", date: businessDate() });
  };

  const handleSubmit = () => {
    if (!form.employeeId) { toast.error(uiCopy("يرجى اختيار الموظف")); return; }
    if (form.amount <= 0) { toast.error(uiCopy("يرجى إدخال المبلغ")); return; }
    if (editingId) {
      updateMutation.mutate({ id: editingId, type: form.type, amount: form.amount, reason: form.reason, date: form.date });
    } else {
      createMutation.mutate(form);
    }
  };

  // Stats
  const stats = useMemo(() => {
    if (!items) return { rewards: 0, penalties: 0 };
    const rewards = items.filter((i: any) => i.type === "reward").reduce((s: number, i: any) => s + i.amount, 0);
    const penalties = items.filter((i: any) => i.type === "penalty").reduce((s: number, i: any) => s + i.amount, 0);
    return { rewards, penalties };
  }, [items]);

  const getEmployeeName = (id: string) => employees?.find((e: any) => e.id === id)?.name || "غير معروف";

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Spinner size={32} aria-label={uiCopy("جاري التحميل...")} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="counter-toolbar justify-between">
        <div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">{uiCopy("المكافآت والعقوبات")}</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">{uiCopy("إدارة المكافآت والجزاءات المالية")}</p>
        </div>
        <Button onClick={() => { setEditingId(null); resetForm(); setShowForm(true); }}
          className="counter-action-primary gap-1.5">
          <Plus className="w-4 h-4" />{uiCopy("إضافة")}</Button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="counter-panel border-[#b9d6c4] bg-[#eef5f3]">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[3px] bg-white">
              <TrendingUp className="w-5 h-5 text-green-600" />
            </div>
            <div>
              <p className="text-sm text-green-600 dark:text-green-400">{uiCopy("إجمالي المكافآت")}</p>
              <p className="counter-num text-xl font-bold text-green-700 dark:text-green-300">{stats.rewards.toLocaleString("en-US")}</p>
            </div>
          </CardContent>
        </Card>
        <Card className="counter-panel border-[#ecc3bf] bg-[#f6ecea]">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[3px] bg-white">
              <TrendingDown className="w-5 h-5 text-red-600" />
            </div>
            <div>
              <p className="text-sm text-red-600 dark:text-red-400">{uiCopy("إجمالي العقوبات")}</p>
              <p className="counter-num text-xl font-bold text-red-700 dark:text-red-300">{stats.penalties.toLocaleString("en-US")}</p>
            </div>
          </CardContent>
        </Card>
        <Card className="counter-panel border-[#c9d3e0] bg-[#e3e9f1]">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[3px] bg-white">
              <Award className="w-5 h-5 text-blue-600" />
            </div>
            <div>
              <p className="text-sm text-blue-600 dark:text-blue-400">{uiCopy("الصافي")}</p>
              <p className="counter-num text-xl font-bold text-blue-700 dark:text-blue-300">{(stats.rewards - stats.penalties).toLocaleString("en-US")}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter Tabs */}
      <div className="flex gap-2">
        {[
          { value: "all", label: uiCopy("الكل") },
          { value: "reward", label: uiCopy("مكافآت") },
          { value: "penalty", label: uiCopy("عقوبات") },
        ].map(f => (
          <Button key={f.value} variant={filterType === f.value ? "default" : "outline"} size="sm"
            onClick={() => setFilterType(f.value as any)} className="rounded-[3px]">
            {f.label}
          </Button>
        ))}
      </div>

      {/* List */}
      {!items || items.length === 0 ? (
        <Card className="counter-panel border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <Award className="w-12 h-12 text-gray-300 dark:text-gray-600 mb-3" />
            <p className="text-gray-500 dark:text-gray-400 font-medium">{uiCopy("لا توجد سجلات")}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((item: any) => (
            <Card key={item.id} className="counter-panel">
              <CardContent className="p-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className={`flex h-10 w-10 items-center justify-center rounded-[3px] ${
                    item.type === "reward" ? "bg-green-100 dark:bg-green-900/50" : "bg-red-100 dark:bg-red-900/50"
                  }`}>
                    {item.type === "reward" ? (
                      <Award className="w-5 h-5 text-green-600" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 text-red-600" />
                    )}
                  </div>
                  <div>
                    <p className="font-medium text-foreground">{getEmployeeName(item.employeeId)}</p>
                    <p className="text-sm text-muted-foreground">{item.reason || (item.type === "reward" ? uiCopy("مكافأة") : uiCopy("عقوبة"))}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(item.date)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`counter-num text-lg font-bold ${
                    item.type === "reward" ? "text-green-600" : "text-red-600"
                  }`}>
                    {item.type === "reward" ? "+" : "-"}{item.amount.toLocaleString("en-US")}
                  </span>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={uiCopy`تعديل سجل ${getEmployeeName(item.employeeId)}`} onClick={() => {
                      setEditingId(item.id);
                      setForm({ employeeId: item.employeeId, type: item.type, amount: item.amount, reason: item.reason || "", date: item.date });
                      setShowForm(true);
                    }}>
                      <Edit2 className="w-4 h-4 text-gray-400" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-[#c2362b]" aria-label={uiCopy`حذف سجل ${getEmployeeName(item.employeeId)}`} onClick={() => {
                      if (confirm(uiCopy("هل أنت متأكد من الحذف؟"))) deleteMutation.mutate({ id: item.id });
                    }}>
                      <Trash2 className="w-4 h-4 text-red-400" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Form Dialog */}
      <Dialog open={showForm} onOpenChange={setShowForm}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingId ? uiCopy("تعديل") : uiCopy("إضافة مكافأة/عقوبة")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>{uiCopy("الموظف *")}</Label>
              <select value={form.employeeId} onChange={e => setForm(f => ({ ...f, employeeId: e.target.value }))}
                className="mt-1 h-11 w-full rounded-[3px] border border-input bg-background px-3 text-sm">
                <option value="">{uiCopy("اختر الموظف")}</option>
                {employees?.map((emp: any) => (
                  <option key={emp.id} value={emp.id}>{emp.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>{uiCopy("النوع")}</Label>
                <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value as any }))}
                  className="mt-1 h-11 w-full rounded-[3px] border border-input bg-background px-3 text-sm">
                  <option value="reward">{uiCopy("مكافأة")}</option>
                  <option value="penalty">{uiCopy("عقوبة")}</option>
                </select>
              </div>
              <div>
                <Label>{uiCopy("المبلغ *")}</Label>
                <Input type="number" min={1} value={form.amount || ""}
                  onChange={e => setForm(f => ({ ...f, amount: Number(e.target.value) }))} className="mt-1" />
              </div>
            </div>
            <div>
              <Label>{uiCopy("التاريخ")}</Label>
              <Input type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} className="mt-1" />
            </div>
            <div>
              <Label>{uiCopy("السبب")}</Label>
              <Input value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))}
                placeholder={uiCopy("سبب المكافأة أو العقوبة...")} className="mt-1" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowForm(false)}>{uiCopy("إلغاء")}</Button>
            <Button onClick={handleSubmit} disabled={createMutation.isPending || updateMutation.isPending}
              className="counter-action-primary">
              {editingId ? uiCopy("تحديث") : uiCopy("إضافة")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
