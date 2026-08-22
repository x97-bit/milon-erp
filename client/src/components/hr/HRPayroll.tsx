import { useState } from "react";
import { motion } from "framer-motion";
import { Calculator, Download, DollarSign, Banknote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

const months = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

const statusLabels: Record<string, string> = {
  draft: "مسودة", calculated: "محسوب", approved: "معتمد", paid: "مدفوع",
};
const statusColors: Record<string, string> = {
  draft: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400",
  calculated: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  approved: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  paid: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
};

export function HRPayroll() {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());

  const utils = trpc.useUtils();
  const { data: payrolls = [], isLoading } = trpc.hr.payroll.list.useQuery({ month, year });
  const { data: employees = [] } = trpc.hr.employees.list.useQuery({ status: "active" });

  const generateMutation = trpc.hr.payroll.generate.useMutation({
    onSuccess: (data) => { utils.hr.payroll.invalidate(); toast.success(`تم إنشاء كشف رواتب ${data.count} موظف`); },
    onError: (e) => toast.error(e.message),
  });
  const markPaidMutation = trpc.hr.payroll.markPaid.useMutation({
    onSuccess: () => { utils.hr.payroll.invalidate(); toast.success("تم تحديد الراتب كمدفوع"); },
    onError: (e) => toast.error(e.message),
  });

  const getEmployeeName = (id: string) => (employees as any[]).find((e: any) => e.id === id)?.name || "غير معروف";

  const totalNet = (payrolls as any[]).reduce((sum: number, p: any) => sum + (parseFloat(p.netSalary) || 0), 0);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <Select value={month.toString()} onValueChange={(v) => setMonth(Number(v))}>
            <SelectTrigger className="w-[120px] bg-white dark:bg-[#252547] border-gray-200 dark:border-white/10 rounded-xl">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {months.map((m, i) => (
                <SelectItem key={i + 1} value={(i + 1).toString()}>{m}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            type="number"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="w-[90px] bg-white dark:bg-[#252547] border-gray-200 dark:border-white/10 rounded-xl"
            min={2020}
            max={2030}
          />
        </div>
        <Button
          onClick={() => generateMutation.mutate({ month, year })}
          disabled={generateMutation.isPending}
          className="bg-gradient-to-r from-green-600 to-green-700 hover:from-green-700 hover:to-green-800 text-white rounded-xl shadow-md"
        >
          <Calculator className="w-4 h-4 ml-1.5" />
          {generateMutation.isPending ? "جاري الحساب..." : "حساب الرواتب"}
        </Button>
      </div>

      {/* Summary Card */}
      {(payrolls as any[]).length > 0 && (
        <div className="bg-gradient-to-r from-blue-600 to-indigo-700 rounded-2xl p-5 text-white">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-blue-100">إجمالي الرواتب الصافية</p>
              <p className="text-2xl font-bold mt-1">{totalNet.toLocaleString()} د.ع</p>
            </div>
            <div className="text-left">
              <p className="text-sm text-blue-100">عدد الموظفين</p>
              <p className="text-2xl font-bold mt-1">{(payrolls as any[]).length}</p>
            </div>
          </div>
          <p className="text-xs text-blue-200 mt-3">{months[month - 1]} {year}</p>
        </div>
      )}

      {/* Payroll Table */}
      {isLoading ? (
        <div className="bg-white dark:bg-[#252547] rounded-2xl p-5 animate-pulse h-48" />
      ) : (payrolls as any[]).length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-[#252547] rounded-2xl border border-gray-100 dark:border-white/5">
          <DollarSign className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" />
          <p className="text-gray-500 dark:text-gray-400">لم يتم حساب رواتب هذا الشهر بعد</p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">اضغط "حساب الرواتب" لإنشاء كشف الرواتب</p>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#252547] rounded-2xl border border-gray-100 dark:border-white/5 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 dark:border-white/5 bg-gray-50/50 dark:bg-white/5">
                  <th className="text-right py-3 px-4 font-medium text-gray-600 dark:text-gray-400">الموظف</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">الراتب الأساسي</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">البدلات</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">الخصومات</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">الإضافي</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">السلف</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400 font-bold">الصافي</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">الحالة</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600 dark:text-gray-400">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {(payrolls as any[]).map((p: any, i: number) => (
                  <motion.tr
                    key={p.id}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: i * 0.02 }}
                    className="border-b border-gray-50 dark:border-white/5 last:border-0 hover:bg-gray-50/50 dark:hover:bg-white/5"
                  >
                    <td className="py-3 px-4 font-medium text-gray-900 dark:text-white text-xs">{getEmployeeName(p.employeeId)}</td>
                    <td className="py-3 px-4 text-center text-xs">{parseFloat(p.baseSalary).toLocaleString()}</td>
                    <td className="py-3 px-4 text-center text-xs text-green-600">+{parseFloat(p.bonuses || 0).toLocaleString()}</td>
                    <td className="py-3 px-4 text-center text-xs text-red-600">-{parseFloat(p.deductions).toLocaleString()}</td>
                    <td className="py-3 px-4 text-center text-xs text-blue-600">+{parseFloat(p.overtimePay).toLocaleString()}</td>
                    <td className="py-3 px-4 text-center text-xs text-orange-600">-{parseFloat(p.advancesDeducted || 0).toLocaleString()}</td>
                    <td className="py-3 px-4 text-center text-xs font-bold text-gray-900 dark:text-white">{parseFloat(p.netSalary).toLocaleString()}</td>
                    <td className="py-3 px-4 text-center">
                      <Badge className={`text-[10px] ${statusColors[p.status]}`}>{statusLabels[p.status]}</Badge>
                    </td>
                    <td className="py-3 px-4 text-center">
                      {p.status !== "paid" && (
                        <Button size="sm" variant="ghost" className="h-7 text-[10px] text-green-600" onClick={() => markPaidMutation.mutate({ ids: [p.id] })}>
                          <Banknote className="w-3 h-3 ml-1" />
                          دفع
                        </Button>
                      )}
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
