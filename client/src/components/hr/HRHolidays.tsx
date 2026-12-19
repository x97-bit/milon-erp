import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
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
import { businessDate } from "@shared/businessDate";

export function HRHolidays() {
  const uiCopy = useDisplayCopy();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    date: businessDate(),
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
      toast.success(uiCopy("تمت إضافة العطلة"));
    },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.hr.holidays.update.useMutation({
    onSuccess: () => {
      utils.hr.holidays.list.invalidate();
      setShowForm(false);
      setEditingId(null);
      resetForm();
      toast.success(uiCopy("تم التحديث"));
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.hr.holidays.delete.useMutation({
    onSuccess: () => {
      utils.hr.holidays.list.invalidate();
      toast.success(uiCopy("تم الحذف"));
    },
    onError: (err) => toast.error(err.message),
  });

  const resetForm = () => {
    setForm({ name: "", date: businessDate(), isRecurring: false, notes: "" });
  };

  const handleSubmit = () => {
    if (!form.name.trim()) { toast.error(uiCopy("يرجى إدخال اسم العطلة")); return; }
    if (editingId) {
      updateMutation.mutate({ id: editingId, ...form });
    } else {
      createMutation.mutate(form);
    }
  };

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
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">{uiCopy("العطلات الرسمية")}</h2>
          <p className="text-sm text-muted-foreground">{uiCopy("إدارة أيام العطل والمناسبات الرسمية")}</p>
        </div>
        <Button onClick={() => { setEditingId(null); resetForm(); setShowForm(true); }}
          className="counter-action-primary gap-1.5">
          <Plus className="w-4 h-4" />{uiCopy("عطلة جديدة")}</Button>
      </div>

      {/* List */}
      {!holidays || holidays.length === 0 ? (
        <Card className="counter-panel border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <Calendar className="w-12 h-12 text-gray-300 dark:text-gray-600 mb-3" />
            <p className="text-gray-500 dark:text-gray-400 font-medium">{uiCopy("لا توجد عطلات مسجلة")}</p>
            <p className="text-sm text-gray-400 dark:text-gray-500 mt-1">{uiCopy("أضف العطلات الرسمية لاحتسابها تلقائياً في الحضور")}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {holidays.map((holiday: any) => (
            <Card key={holiday.id} className="counter-panel">
              <CardContent className="p-4">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-[3px] bg-[#e3e9f1]">
                      <Calendar className="h-5 w-5 text-[#112b4f]" />
                    </div>
                    <div>
                      <p className="font-medium text-foreground">{holiday.name}</p>
                      <p className="text-sm text-muted-foreground">{formatDate(holiday.date)}</p>
                      {holiday.isRecurring && (
                        <span className="counter-status mt-1 bg-[#e3e9f1] text-[#112b4f]">
                          <RefreshCw className="w-3 h-3" />{uiCopy("متكررة سنوياً")}</span>
                      )}
                      {holiday.notes && (
                        <p className="text-xs text-gray-400 mt-1">{holiday.notes}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={uiCopy`تعديل العطلة ${holiday.name}`} onClick={() => {
                      setEditingId(holiday.id);
                      setForm({ name: holiday.name, date: holiday.date, isRecurring: holiday.isRecurring, notes: holiday.notes || "" });
                      setShowForm(true);
                    }}>
                      <Edit2 className="w-4 h-4 text-gray-400" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-[#c2362b]" aria-label={uiCopy`حذف العطلة ${holiday.name}`} onClick={() => {
                      if (confirm(uiCopy("هل أنت متأكد من الحذف؟"))) deleteMutation.mutate({ id: holiday.id });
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
            <DialogTitle>{editingId ? uiCopy("تعديل العطلة") : uiCopy("عطلة جديدة")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>{uiCopy("اسم العطلة *")}</Label>
              <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder={uiCopy("مثال: عيد الفطر")} className="mt-1" />
            </div>
            <div>
              <Label>{uiCopy("التاريخ")}</Label>
              <Input type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} className="mt-1" />
            </div>
            <div className="counter-toolbar justify-between">
              <div>
                <Label>{uiCopy("متكررة سنوياً")}</Label>
                <p className="text-xs text-gray-400">{uiCopy("تتكرر في نفس التاريخ كل سنة")}</p>
              </div>
              <Switch checked={form.isRecurring} onCheckedChange={v => setForm(f => ({ ...f, isRecurring: v }))} />
            </div>
            <div>
              <Label>{uiCopy("ملاحظات")}</Label>
              <Input value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                placeholder={uiCopy("ملاحظات إضافية...")} className="mt-1" />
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
