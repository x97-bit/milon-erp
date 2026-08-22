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

export function HRRewardsPenalties() {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<"all" | "reward" | "penalty">("all");
  const [form, setForm] = useState({
    employeeId: "",
    type: "reward" as "reward" | "penalty",
    amount: 0,
    reason: "",
    date: new Date().toISOString().split("T")[0],
  });

  const utils = trpc.useUtils();
  const { data: items, isLoading } = trpc.hr.rewardsPenalties.list.useQuery({ type: filterType });
  const { data: employees } = trpc.hr.employees.list.useQuery({ status: "active" });

  const createMutation = trpc.hr.rewardsPenalties.create.useMutation({
    onSuccess: () => {
      utils.hr.rewardsPenalties.list.invalidate();
      setShowForm(false);
      resetForm();
      toast.success("تمت الإضافة بنجاح");
    },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.hr.rewardsPenalties.update.useMutation({
    onSuccess: () => {
      utils.hr.rewardsPenalties.list.invalidate();
      setShowForm(false);
      setEditingId(null);
      resetForm();
      toast.success("تم التحديث بنجاح");
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.hr.rewardsPenalties.delete.useMutation({
    onSuccess: () => {
      utils.hr.rewardsPenalties.list.invalidate();
      toast.success("تم الحذف");
    },
    onError: (err) => toast.error(err.message),
  });

  const resetForm = () => {
    setForm({ employeeId: "", type: "reward", amount: 0, reason: "", date: new Date().toISOString().split("T")[0] });
  };

  const handleSubmit = () => {
    if (!form.employeeId) { toast.error("يرجى اختيار الموظف"); return; }
    if (form.amount <= 0) { toast.error("يرجى إدخال المبلغ"); return; }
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
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">المكافآت والعقوبات</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">إدارة المكافآت والجزاءات المالية</p>
        </div>
        <Button onClick={() => { setEditingId(null); resetForm(); setShowForm(true); }}
          className="bg-blue-600 hover:bg-blue-700 text-white rounded-xl gap-1.5">
          <Plus className="w-4 h-4" />
          إضافة
        </Button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="bg-green-50 dark:bg-green-950/30 border-green-100 dark:border-green-900/30">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-green-100 dark:bg-green-900/50 flex items-center justify-center">
              <TrendingUp className="w-5 h-5 text-green-600" />
            </div>
            <div>
              <p className="text-sm text-green-600 dark:text-green-400">إجمالي المكافآت</p>
              <p className="text-xl font-bold text-green-700 dark:text-green-300">{stats.rewards.toLocaleString()}</p>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-red-50 dark:bg-red-950/30 border-red-100 dark:border-red-900/30">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-900/50 flex items-center justify-center">
              <TrendingDown className="w-5 h-5 text-red-600" />
            </div>
            <div>
              <p className="text-sm text-red-600 dark:text-red-400">إجمالي العقوبات</p>
              <p className="text-xl font-bold text-red-700 dark:text-red-300">{stats.penalties.toLocaleString()}</p>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-blue-50 dark:bg-blue-950/30 border-blue-100 dark:border-blue-900/30">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center">
              <Award className="w-5 h-5 text-blue-600" />
            </div>
            <div>
              <p className="text-sm text-blue-600 dark:text-blue-400">الصافي</p>
              <p className="text-xl font-bold text-blue-700 dark:text-blue-300">{(stats.rewards - stats.penalties).toLocaleString()}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter Tabs */}
      <div className="flex gap-2">
        {[
          { value: "all", label: "الكل" },
          { value: "reward", label: "مكافآت" },
          { value: "penalty", label: "عقوبات" },
        ].map(f => (
          <Button key={f.value} variant={filterType === f.value ? "default" : "outline"} size="sm"
            onClick={() => setFilterType(f.value as any)} className="rounded-lg">
            {f.label}
          </Button>
        ))}
      </div>

      {/* List */}
      {!items || items.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <Award className="w-12 h-12 text-gray-300 dark:text-gray-600 mb-3" />
            <p className="text-gray-500 dark:text-gray-400 font-medium">لا توجد سجلات</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((item: any) => (
            <Card key={item.id} className="bg-white dark:bg-[#252547] border-gray-100 dark:border-white/5">
              <CardContent className="p-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    item.type === "reward" ? "bg-green-100 dark:bg-green-900/50" : "bg-red-100 dark:bg-red-900/50"
                  }`}>
                    {item.type === "reward" ? (
                      <Award className="w-5 h-5 text-green-600" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 text-red-600" />
                    )}
                  </div>
                  <div>
                    <p className="font-medium text-gray-900 dark:text-white">{getEmployeeName(item.employeeId)}</p>
                    <p className="text-sm text-gray-500 dark:text-gray-400">{item.reason || (item.type === "reward" ? "مكافأة" : "عقوبة")}</p>
                    <p className="text-xs text-gray-400">{formatDate(item.date)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`text-lg font-bold ${
                    item.type === "reward" ? "text-green-600" : "text-red-600"
                  }`}>
                    {item.type === "reward" ? "+" : "-"}{item.amount.toLocaleString()}
                  </span>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => {
                      setEditingId(item.id);
                      setForm({ employeeId: item.employeeId, type: item.type, amount: item.amount, reason: item.reason || "", date: item.date });
                      setShowForm(true);
                    }}>
                      <Edit2 className="w-4 h-4 text-gray-400" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => {
                      if (confirm("هل أنت متأكد من الحذف؟")) deleteMutation.mutate({ id: item.id });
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
            <DialogTitle>{editingId ? "تعديل" : "إضافة مكافأة/عقوبة"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>الموظف *</Label>
              <select value={form.employeeId} onChange={e => setForm(f => ({ ...f, employeeId: e.target.value }))}
                className="w-full mt-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#1e1e3a] p-2 text-sm">
                <option value="">اختر الموظف</option>
                {employees?.map((emp: any) => (
                  <option key={emp.id} value={emp.id}>{emp.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>النوع</Label>
                <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value as any }))}
                  className="w-full mt-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#1e1e3a] p-2 text-sm">
                  <option value="reward">مكافأة</option>
                  <option value="penalty">عقوبة</option>
                </select>
              </div>
              <div>
                <Label>المبلغ *</Label>
                <Input type="number" min={1} value={form.amount || ""}
                  onChange={e => setForm(f => ({ ...f, amount: Number(e.target.value) }))} className="mt-1" />
              </div>
            </div>
            <div>
              <Label>التاريخ</Label>
              <Input type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} className="mt-1" />
            </div>
            <div>
              <Label>السبب</Label>
              <Input value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))}
                placeholder="سبب المكافأة أو العقوبة..." className="mt-1" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowForm(false)}>إلغاء</Button>
            <Button onClick={handleSubmit} disabled={createMutation.isPending || updateMutation.isPending}
              className="bg-blue-600 hover:bg-blue-700 text-white">
              {editingId ? "تحديث" : "إضافة"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
