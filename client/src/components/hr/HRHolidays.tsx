import { formatDate } from "@/lib/formatDate";
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Plus, Edit2, Trash2, Calendar, RefreshCw } from "lucide-react";
import { toast } from "sonner";

export function HRHolidays() {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    date: new Date().toISOString().split("T")[0],
    isRecurring: false,
    notes: "",
  });

  const utils = trpc.useUtils();
  const { data: holidays, isLoading } = trpc.hr.holidays.list.useQuery();

  const createMutation = trpc.hr.holidays.create.useMutation({
    onSuccess: () => {
      utils.hr.holidays.list.invalidate();
      setShowForm(false);
      resetForm();
      toast.success("تمت إضافة العطلة");
    },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.hr.holidays.update.useMutation({
    onSuccess: () => {
      utils.hr.holidays.list.invalidate();
      setShowForm(false);
      setEditingId(null);
      resetForm();
      toast.success("تم التحديث");
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.hr.holidays.delete.useMutation({
    onSuccess: () => {
      utils.hr.holidays.list.invalidate();
      toast.success("تم الحذف");
    },
    onError: (err) => toast.error(err.message),
  });

  const resetForm = () => {
    setForm({ name: "", date: new Date().toISOString().split("T")[0], isRecurring: false, notes: "" });
  };

  const handleSubmit = () => {
    if (!form.name.trim()) { toast.error("يرجى إدخال اسم العطلة"); return; }
    if (editingId) {
      updateMutation.mutate({ id: editingId, ...form });
    } else {
      createMutation.mutate(form);
    }
  };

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
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">العطلات الرسمية</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">إدارة أيام العطل والمناسبات الرسمية</p>
        </div>
        <Button onClick={() => { setEditingId(null); resetForm(); setShowForm(true); }}
          className="bg-blue-600 hover:bg-blue-700 text-white rounded-xl gap-1.5">
          <Plus className="w-4 h-4" />
          عطلة جديدة
        </Button>
      </div>

      {/* List */}
      {!holidays || holidays.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <Calendar className="w-12 h-12 text-gray-300 dark:text-gray-600 mb-3" />
            <p className="text-gray-500 dark:text-gray-400 font-medium">لا توجد عطلات مسجلة</p>
            <p className="text-sm text-gray-400 dark:text-gray-500 mt-1">أضف العطلات الرسمية لاحتسابها تلقائياً في الحضور</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {holidays.map((holiday: any) => (
            <Card key={holiday.id} className="bg-white dark:bg-[#252547] border-gray-100 dark:border-white/5">
              <CardContent className="p-4">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-900/50 flex items-center justify-center">
                      <Calendar className="w-5 h-5 text-purple-600" />
                    </div>
                    <div>
                      <p className="font-medium text-gray-900 dark:text-white">{holiday.name}</p>
                      <p className="text-sm text-gray-500 dark:text-gray-400">{formatDate(holiday.date)}</p>
                      {holiday.isRecurring && (
                        <span className="inline-flex items-center gap-1 text-xs text-purple-600 dark:text-purple-400 mt-1">
                          <RefreshCw className="w-3 h-3" />
                          متكررة سنوياً
                        </span>
                      )}
                      {holiday.notes && (
                        <p className="text-xs text-gray-400 mt-1">{holiday.notes}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => {
                      setEditingId(holiday.id);
                      setForm({ name: holiday.name, date: holiday.date, isRecurring: holiday.isRecurring, notes: holiday.notes || "" });
                      setShowForm(true);
                    }}>
                      <Edit2 className="w-4 h-4 text-gray-400" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => {
                      if (confirm("هل أنت متأكد من الحذف؟")) deleteMutation.mutate({ id: holiday.id });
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
            <DialogTitle>{editingId ? "تعديل العطلة" : "عطلة جديدة"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>اسم العطلة *</Label>
              <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="مثال: عيد الفطر" className="mt-1" />
            </div>
            <div>
              <Label>التاريخ</Label>
              <Input type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} className="mt-1" />
            </div>
            <div className="flex items-center justify-between">
              <div>
                <Label>متكررة سنوياً</Label>
                <p className="text-xs text-gray-400">تتكرر في نفس التاريخ كل سنة</p>
              </div>
              <Switch checked={form.isRecurring} onCheckedChange={v => setForm(f => ({ ...f, isRecurring: v }))} />
            </div>
            <div>
              <Label>ملاحظات</Label>
              <Input value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                placeholder="ملاحظات إضافية..." className="mt-1" />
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
