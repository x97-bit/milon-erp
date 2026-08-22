import { useState, useRef, useCallback, useMemo } from "react";
import { motion } from "framer-motion";
import { CalendarCheck, Save, ChevronRight, ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

const statusOptions = [
  { value: "present", label: "حاضر", color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" },
  { value: "absent", label: "غائب", color: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400" },
  { value: "late", label: "متأخر", color: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400" },
  { value: "half_day", label: "نصف يوم", color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400" },
  { value: "holiday", label: "عطلة", color: "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400" },
  { value: "day_off", label: "يوم إجازة", color: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400" },
];

type AttendanceRecord = {
  employeeId: string;
  status: string;
  checkInTime: string;
  checkOutTime: string;
  overtimeHours: number;
  notes: string;
};

export function HRAttendance() {
  const [today] = useState(() => new Date().toISOString().split("T")[0]);
  const [date, setDate] = useState(today);
  const [overrides, setOverrides] = useState<Record<string, Partial<AttendanceRecord>>>({});
  const [hasChanges, setHasChanges] = useState(false);
  const prevDateRef = useRef(date);

  const utils = trpc.useUtils();
  const { data: employees = [] } = trpc.hr.employees.list.useQuery({ status: "active" });
  const { data: existingRecords = [] } = trpc.hr.attendance.list.useQuery({ date });

  const markBulkMutation = trpc.hr.attendance.markBulk.useMutation({
    onSuccess: (data) => {
      utils.hr.attendance.invalidate();
      utils.hr.employees.stats.invalidate();
      setHasChanges(false);
      setOverrides({});
      toast.success(`تم حفظ حضور ${data.count} موظف`);
    },
    onError: (e) => toast.error(e.message),
  });

  // Reset overrides when date changes
  if (prevDateRef.current !== date) {
    prevDateRef.current = date;
    setOverrides({});
    setHasChanges(false);
  }

  // Derive records from server data + local overrides (no useEffect needed)
  const records = useMemo(() => {
    const map: Record<string, AttendanceRecord> = {};
    for (const emp of employees as any[]) {
      const existing = (existingRecords as any[]).find((r: any) => r.employeeId === emp.id);
      const override = overrides[emp.id] || {};
      map[emp.id] = {
        employeeId: emp.id,
        status: override.status ?? existing?.status ?? "present",
        checkInTime: override.checkInTime ?? existing?.checkInTime ?? "",
        checkOutTime: override.checkOutTime ?? existing?.checkOutTime ?? "",
        overtimeHours: override.overtimeHours ?? (existing?.overtimeHours ? parseFloat(existing.overtimeHours) : 0),
        notes: override.notes ?? existing?.notes ?? "",
      };
    }
    return map;
  }, [employees, existingRecords, overrides]);

  const updateRecord = useCallback((empId: string, field: string, value: any) => {
    setOverrides(prev => ({ ...prev, [empId]: { ...prev[empId], [field]: value } }));
    setHasChanges(true);
  }, []);

  const handleSave = () => {
    const recordsToSave = Object.values(records).map(r => ({
      employeeId: r.employeeId,
      status: r.status as any,
      checkInTime: r.checkInTime || undefined,
      checkOutTime: r.checkOutTime || undefined,
      overtimeHours: r.overtimeHours || undefined,
      notes: r.notes || undefined,
    }));
    markBulkMutation.mutate({ date, records: recordsToSave });
  };

  const changeDate = (days: number) => {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    setDate(d.toISOString().split("T")[0]);
  };

  const getStatusColor = (status: string) => {
    return statusOptions.find(s => s.value === status)?.color || "";
  };

  return (
    <div className="space-y-4">
      {/* Date Navigation */}
      <div className="flex items-center justify-between bg-white dark:bg-[#252547] rounded-2xl p-4 border border-gray-100 dark:border-white/5">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={() => changeDate(-1)} className="rounded-xl">
            <ChevronRight className="w-5 h-5" />
          </Button>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-[160px] text-center" />
          <Button variant="ghost" size="icon" onClick={() => changeDate(1)} className="rounded-xl" disabled={date >= today}>
            <ChevronLeft className="w-5 h-5" />
          </Button>
        </div>
        <div className="flex items-center gap-2">
          {date === today && <Badge className="bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">اليوم</Badge>}
          <Button onClick={handleSave} disabled={!hasChanges || markBulkMutation.isPending} className="bg-gradient-to-r from-green-600 to-green-700 hover:from-green-700 hover:to-green-800 text-white rounded-xl">
            <Save className="w-4 h-4 ml-1.5" />
            {markBulkMutation.isPending ? "جاري الحفظ..." : "حفظ الحضور"}
          </Button>
        </div>
      </div>

      {/* Attendance Table */}
      {(employees as any[]).length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-[#252547] rounded-2xl border border-gray-100 dark:border-white/5">
          <CalendarCheck className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" />
          <p className="text-gray-500 dark:text-gray-400">لا يوجد موظفين نشطين لتسجيل حضورهم</p>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#252547] rounded-2xl border border-gray-100 dark:border-white/5 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 dark:border-white/5 bg-gray-50/50 dark:bg-white/5">
                  <th className="text-right py-3 px-4 font-medium text-gray-600 dark:text-gray-400">الموظف</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">الحالة</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">الحضور</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">الانصراف</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">إضافي (ساعات)</th>
                </tr>
              </thead>
              <tbody>
                {(employees as any[]).map((emp: any, i: number) => {
                  const rec = records[emp.id];
                  const status = rec?.status || "present";
                  return (
                    <motion.tr
                      key={emp.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: i * 0.02 }}
                      className="border-b border-gray-50 dark:border-white/5 last:border-0 hover:bg-gray-50/50 dark:hover:bg-white/5 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center text-white text-xs font-bold">
                            {emp.name.charAt(0)}
                          </div>
                          <div>
                            <p className="font-medium text-gray-900 dark:text-white text-xs">{emp.name}</p>
                            <p className="text-[10px] text-gray-500">{emp.jobTitle || ""}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <select
                          value={status}
                          onChange={(e) => updateRecord(emp.id, "status", e.target.value)}
                          className={`w-[110px] mx-auto h-8 text-xs rounded-lg border border-gray-200 dark:border-white/10 px-2 appearance-none cursor-pointer ${getStatusColor(status)}`}
                        >
                          {statusOptions.map(s => (
                            <option key={s.value} value={s.value}>{s.label}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <Input
                          type="time"
                          value={rec?.checkInTime || ""}
                          onChange={(e) => updateRecord(emp.id, "checkInTime", e.target.value)}
                          className="w-[100px] mx-auto h-8 text-xs text-center"
                        />
                      </td>
                      <td className="py-3 px-4 text-center">
                        <Input
                          type="time"
                          value={rec?.checkOutTime || ""}
                          onChange={(e) => updateRecord(emp.id, "checkOutTime", e.target.value)}
                          className="w-[100px] mx-auto h-8 text-xs text-center"
                        />
                      </td>
                      <td className="py-3 px-4 text-center">
                        <Input
                          type="number"
                          min={0}
                          max={24}
                          step={0.5}
                          value={rec?.overtimeHours || 0}
                          onChange={(e) => updateRecord(emp.id, "overtimeHours", Number(e.target.value))}
                          className="w-[70px] mx-auto h-8 text-xs text-center"
                        />
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
