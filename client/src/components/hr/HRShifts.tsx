import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Plus, Edit2, Trash2, Clock, Users, AlertCircle } from "lucide-react";
import { toast } from "sonner";

const DAY_NAMES = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

interface ShiftDay {
  dayOfWeek: number;
  isWorkDay: boolean;
  customStartTime?: string;
  customEndTime?: string;
  customOfficialHours?: number;
}

interface ShiftFormData {
  name: string;
  startTime: string;
  endTime: string;
  allowedDelayMinutes: number;
  overtimeStartAfterMinutes: number;
  overtimePricePerHour: number;
  lateDeductionPerMinute: number;
  earlyLeaveDeductionPerMinute: number;
  absentDeductionDays: number;
  officialHours: number;
  breakDurationMinutes: number;
  notes: string;
  days: ShiftDay[];
}

const defaultForm: ShiftFormData = {
  name: "",
  startTime: "08:00",
  endTime: "16:00",
  allowedDelayMinutes: 15,
  overtimeStartAfterMinutes: 30,
  overtimePricePerHour: 0,
  lateDeductionPerMinute: 0,
  earlyLeaveDeductionPerMinute: 0,
  absentDeductionDays: 1,
  officialHours: 8,
  breakDurationMinutes: 60,
  notes: "",
  days: [
    { dayOfWeek: 0, isWorkDay: true },
    { dayOfWeek: 1, isWorkDay: true },
    { dayOfWeek: 2, isWorkDay: true },
    { dayOfWeek: 3, isWorkDay: true },
    { dayOfWeek: 4, isWorkDay: true },
    { dayOfWeek: 5, isWorkDay: false },
    { dayOfWeek: 6, isWorkDay: false },
  ],
};

export function HRShifts() {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ShiftFormData>(defaultForm);
  const [showAssign, setShowAssign] = useState(false);
  const [assignShiftId, setAssignShiftId] = useState<string | null>(null);
  const [selectedEmployees, setSelectedEmployees] = useState<string[]>([]);

  const utils = trpc.useUtils();
  const { data: shifts, isLoading } = trpc.hr.shifts.list.useQuery();
  const { data: employees } = trpc.hr.employees.list.useQuery({ status: "active" });

  const createMutation = trpc.hr.shifts.create.useMutation({
    onSuccess: () => {
      utils.hr.shifts.list.invalidate();
      setShowForm(false);
      setForm(defaultForm);
      toast.success("تم إنشاء الشفت بنجاح");
    },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.hr.shifts.update.useMutation({
    onSuccess: () => {
      utils.hr.shifts.list.invalidate();
      setShowForm(false);
      setEditingId(null);
      setForm(defaultForm);
      toast.success("تم تحديث الشفت بنجاح");
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.hr.shifts.delete.useMutation({
    onSuccess: () => {
      utils.hr.shifts.list.invalidate();
      toast.success("تم حذف الشفت");
    },
    onError: (err) => toast.error(err.message),
  });

  const bulkAssignMutation = trpc.hr.shifts.bulkAssign.useMutation({
    onSuccess: () => {
      utils.hr.employees.list.invalidate();
      setShowAssign(false);
      setSelectedEmployees([]);
      toast.success("تم تعيين الشفت للموظفين");
    },
    onError: (err) => toast.error(err.message),
  });

  const handleSubmit = () => {
    if (!form.name.trim()) {
      toast.error("يرجى إدخال اسم الشفت");
      return;
    }
    if (editingId) {
      updateMutation.mutate({ id: editingId, ...form });
    } else {
      createMutation.mutate(form);
    }
  };

  const openEdit = async (shift: any) => {
    setEditingId(shift.id);
    // Fetch full shift details including days schedule
    try {
      const fullShift = await utils.hr.shifts.getById.fetch({ id: shift.id });
      const shiftDays = fullShift.days && fullShift.days.length > 0
        ? defaultForm.days.map(d => {
            const saved = fullShift.days.find((sd: any) => sd.dayOfWeek === d.dayOfWeek);
            return saved ? {
              dayOfWeek: saved.dayOfWeek,
              isWorkDay: saved.isWorkDay,
              customStartTime: saved.customStartTime || undefined,
              customEndTime: saved.customEndTime || undefined,
              customOfficialHours: saved.customOfficialHours ? Number(saved.customOfficialHours) : undefined,
            } : d;
          })
        : defaultForm.days;
      setForm({
        name: fullShift.name,
        startTime: fullShift.startTime,
        endTime: fullShift.endTime,
        allowedDelayMinutes: fullShift.allowedDelayMinutes || 0,
        overtimeStartAfterMinutes: fullShift.overtimeStartAfterMinutes || 0,
        overtimePricePerHour: fullShift.overtimePricePerHour || 0,
        lateDeductionPerMinute: fullShift.lateDeductionPerMinute || 0,
        earlyLeaveDeductionPerMinute: fullShift.earlyLeaveDeductionPerMinute || 0,
        absentDeductionDays: Number(fullShift.absentDeductionDays) || 1,
        officialHours: Number(fullShift.officialHours) || 8,
        breakDurationMinutes: fullShift.breakDurationMinutes || 0,
        notes: fullShift.notes || "",
        days: shiftDays,
      });
    } catch {
      // Fallback if getById fails
      setForm({
        name: shift.name,
        startTime: shift.startTime,
        endTime: shift.endTime,
        allowedDelayMinutes: shift.allowedDelayMinutes || 0,
        overtimeStartAfterMinutes: shift.overtimeStartAfterMinutes || 0,
        overtimePricePerHour: shift.overtimePricePerHour || 0,
        lateDeductionPerMinute: shift.lateDeductionPerMinute || 0,
        earlyLeaveDeductionPerMinute: shift.earlyLeaveDeductionPerMinute || 0,
        absentDeductionDays: Number(shift.absentDeductionDays) || 1,
        officialHours: Number(shift.officialHours) || 8,
        breakDurationMinutes: shift.breakDurationMinutes || 0,
        notes: shift.notes || "",
        days: defaultForm.days,
      });
    }
    setShowForm(true);
  };

  const openAssign = (shiftId: string) => {
    setAssignShiftId(shiftId);
    // Pre-select employees already assigned to this shift
    const assigned = employees?.filter((e: any) => e.shiftId === shiftId).map((e: any) => e.id) || [];
    setSelectedEmployees(assigned);
    setShowAssign(true);
  };

  const toggleEmployee = (empId: string) => {
    setSelectedEmployees(prev =>
      prev.includes(empId) ? prev.filter(id => id !== empId) : [...prev, empId]
    );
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
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">الشفتات والجداول الزمنية</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">إدارة أوقات العمل والشفتات</p>
        </div>
        <Button onClick={() => { setEditingId(null); setForm(defaultForm); setShowForm(true); }}
          className="bg-blue-600 hover:bg-blue-700 text-white rounded-xl gap-1.5">
          <Plus className="w-4 h-4" />
          شفت جديد
        </Button>
      </div>

      {/* Shifts Grid */}
      {!shifts || shifts.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <Clock className="w-12 h-12 text-gray-300 dark:text-gray-600 mb-3" />
            <p className="text-gray-500 dark:text-gray-400 font-medium">لا توجد شفتات</p>
            <p className="text-sm text-gray-400 dark:text-gray-500 mt-1">أنشئ شفت جديد لتنظيم أوقات العمل</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {shifts.map((shift: any) => (
            <Card key={shift.id} className="bg-white dark:bg-[#252547] border-gray-100 dark:border-white/5 hover:shadow-md transition-shadow">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base font-semibold text-gray-900 dark:text-white">{shift.name}</CardTitle>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg" onClick={() => openAssign(shift.id)}>
                      <Users className="w-4 h-4 text-blue-600" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg" onClick={() => openEdit(shift)}>
                      <Edit2 className="w-4 h-4 text-gray-500" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg" onClick={() => {
                      if (confirm("هل أنت متأكد من حذف هذا الشفت؟")) deleteMutation.mutate({ id: shift.id });
                    }}>
                      <Trash2 className="w-4 h-4 text-red-500" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-2 text-sm">
                  <Clock className="w-4 h-4 text-gray-400" />
                  <span className="text-gray-700 dark:text-gray-300">{shift.startTime} - {shift.endTime}</span>
                  <span className="text-gray-400">({shift.officialHours || 8} ساعات)</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-gray-50 dark:bg-white/5 rounded-lg p-2">
                    <span className="text-gray-500">السماح بالتأخير:</span>
                    <span className="font-medium text-gray-900 dark:text-white mr-1">{shift.allowedDelayMinutes} دقيقة</span>
                  </div>
                  <div className="bg-gray-50 dark:bg-white/5 rounded-lg p-2">
                    <span className="text-gray-500">استراحة:</span>
                    <span className="font-medium text-gray-900 dark:text-white mr-1">{shift.breakDurationMinutes} دقيقة</span>
                  </div>
                  {shift.lateDeductionPerMinute > 0 && (
                    <div className="bg-red-50 dark:bg-red-950/30 rounded-lg p-2">
                      <span className="text-red-600 dark:text-red-400">خصم تأخير:</span>
                      <span className="font-medium text-red-700 dark:text-red-300 mr-1">{shift.lateDeductionPerMinute}/دقيقة</span>
                    </div>
                  )}
                  {shift.overtimePricePerHour > 0 && (
                    <div className="bg-green-50 dark:bg-green-950/30 rounded-lg p-2">
                      <span className="text-green-600 dark:text-green-400">إضافي:</span>
                      <span className="font-medium text-green-700 dark:text-green-300 mr-1">{shift.overtimePricePerHour}/ساعة</span>
                    </div>
                  )}
                </div>
                {shift.notes && (
                  <p className="text-xs text-gray-400 italic">{shift.notes}</p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create/Edit Dialog */}
      <Dialog open={showForm} onOpenChange={setShowForm}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? "تعديل الشفت" : "شفت جديد"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label>اسم الشفت *</Label>
                <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  placeholder="مثال: الشفت الصباحي" className="mt-1" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label>وقت البداية</Label>
                  <Input type="time" value={form.startTime} onChange={e => setForm(f => ({ ...f, startTime: e.target.value }))} className="mt-1" />
                </div>
                <div>
                  <Label>وقت النهاية</Label>
                  <Input type="time" value={form.endTime} onChange={e => setForm(f => ({ ...f, endTime: e.target.value }))} className="mt-1" />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
              <div>
                <Label>ساعات العمل الرسمية</Label>
                <Input type="number" min={1} max={24} value={form.officialHours}
                  onChange={e => setForm(f => ({ ...f, officialHours: Number(e.target.value) }))} className="mt-1" />
              </div>
              <div>
                <Label>مدة الاستراحة (دقيقة)</Label>
                <Input type="number" min={0} max={120} value={form.breakDurationMinutes}
                  onChange={e => setForm(f => ({ ...f, breakDurationMinutes: Number(e.target.value) }))} className="mt-1" />
              </div>
              <div>
                <Label>السماح بالتأخير (دقيقة)</Label>
                <Input type="number" min={0} max={120} value={form.allowedDelayMinutes}
                  onChange={e => setForm(f => ({ ...f, allowedDelayMinutes: Number(e.target.value) }))} className="mt-1" />
              </div>
            </div>

            <div className="border-t pt-4">
              <h4 className="font-medium text-sm text-gray-700 dark:text-gray-300 mb-3 flex items-center gap-2">
                <AlertCircle className="w-4 h-4" />
                إعدادات الخصومات والإضافي
              </h4>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                <div>
                  <Label>خصم التأخير/دقيقة</Label>
                  <Input type="number" min={0} value={form.lateDeductionPerMinute}
                    onChange={e => setForm(f => ({ ...f, lateDeductionPerMinute: Number(e.target.value) }))} className="mt-1" />
                </div>
                <div>
                  <Label>خصم الخروج المبكر/دقيقة</Label>
                  <Input type="number" min={0} value={form.earlyLeaveDeductionPerMinute}
                    onChange={e => setForm(f => ({ ...f, earlyLeaveDeductionPerMinute: Number(e.target.value) }))} className="mt-1" />
                </div>
                <div>
                  <Label>خصم الغياب (أيام)</Label>
                  <Input type="number" min={0} max={5} value={form.absentDeductionDays}
                    onChange={e => setForm(f => ({ ...f, absentDeductionDays: Number(e.target.value) }))} className="mt-1" />
                </div>
                <div>
                  <Label>بداية الإضافي بعد (دقيقة)</Label>
                  <Input type="number" min={0} max={240} value={form.overtimeStartAfterMinutes}
                    onChange={e => setForm(f => ({ ...f, overtimeStartAfterMinutes: Number(e.target.value) }))} className="mt-1" />
                </div>
                <div>
                  <Label>سعر الإضافي/ساعة</Label>
                  <Input type="number" min={0} value={form.overtimePricePerHour}
                    onChange={e => setForm(f => ({ ...f, overtimePricePerHour: Number(e.target.value) }))} className="mt-1" />
                </div>
              </div>
            </div>

            <div className="border-t pt-4">
              <h4 className="font-medium text-sm text-gray-700 dark:text-gray-300 mb-3">أيام العمل</h4>
              <div className="grid grid-cols-7 gap-2">
                {form.days.map((day, i) => (
                  <div key={day.dayOfWeek} className="text-center">
                    <p className="text-xs text-gray-500 mb-1">{DAY_NAMES[day.dayOfWeek]}</p>
                    <Switch checked={day.isWorkDay} onCheckedChange={(checked) => {
                      const newDays = [...form.days];
                      newDays[i] = { ...newDays[i], isWorkDay: checked };
                      setForm(f => ({ ...f, days: newDays }));
                    }} />
                  </div>
                ))}
              </div>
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
              {editingId ? "تحديث" : "إنشاء"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign Dialog */}
      <Dialog open={showAssign} onOpenChange={setShowAssign}>
        <DialogContent className="max-w-md max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>تعيين موظفين للشفت</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 max-h-[50vh] overflow-y-auto">
            {employees?.map((emp: any) => (
              <label key={emp.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 cursor-pointer">
                <input type="checkbox" checked={selectedEmployees.includes(emp.id)}
                  onChange={() => toggleEmployee(emp.id)}
                  className="rounded border-gray-300" />
                <span className="text-sm text-gray-700 dark:text-gray-300">{emp.name}</span>
                {emp.jobTitle && <span className="text-xs text-gray-400">- {emp.jobTitle}</span>}
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAssign(false)}>إلغاء</Button>
            <Button onClick={() => {
              if (assignShiftId && selectedEmployees.length > 0) {
                bulkAssignMutation.mutate({ employeeIds: selectedEmployees, shiftId: assignShiftId });
              }
            }} disabled={bulkAssignMutation.isPending || selectedEmployees.length === 0}
              className="bg-blue-600 hover:bg-blue-700 text-white">
              تعيين ({selectedEmployees.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
