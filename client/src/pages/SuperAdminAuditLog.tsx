/**
 * Super Admin - Audit Log
 * Security event log viewer with filters
 */
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Shield, Calendar, Filter } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ACTION_TYPES = [
  { value: "login", label: "تسجيل دخول", color: "text-green-400" },
  { value: "login_failed", label: "فشل تسجيل الدخول", color: "text-red-400" },
  { value: "logout", label: "تسجيل خروج", color: "text-muted-foreground" },
  { value: "password_change", label: "تغيير كلمة المرور", color: "text-yellow-400" },
  { value: "store_enabled", label: "تفعيل متجر", color: "text-green-400" },
  { value: "store_disabled", label: "تعطيل متجر", color: "text-red-400" },
  { value: "user_role_changed", label: "تغيير دور", color: "text-teal-400" },
  { value: "subscription_created", label: "إنشاء اشتراك", color: "text-primary" },
  { value: "subscription_updated", label: "تحديث اشتراك", color: "text-teal-400" },
  { value: "data_access", label: "وصول للبيانات", color: "text-muted-foreground" },
  { value: "data_modify", label: "تعديل بيانات", color: "text-amber-400" },
];

export default function SuperAdminAuditLog() {
  const [actionFilter, setActionFilter] = useState<string>("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);

  const { data, isLoading } = trpc.superAdmin.getAuditLog.useQuery({
    action: actionFilter || undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    page,
    limit: 50,
  });

  const getActionInfo = (action: string) => {
    return ACTION_TYPES.find((a) => a.value === action) || { value: action, label: action, color: "text-muted-foreground" };
  };

  return (
    <>
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-foreground text-2xl font-bold">سجل الأمان</h1>
        <p className="text-muted-foreground text-sm mt-1">
          {data?.total || 0} حدث مسجل
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <Select value={actionFilter || "all_actions"} onValueChange={(v) => { setActionFilter(v === "all_actions" ? "" : v); setPage(1); }}>
          <SelectTrigger className="w-44 bg-card border-border/50 text-foreground rounded-xl h-10">
            <SelectValue placeholder="كل الأحداث" />
          </SelectTrigger>
          <SelectContent className="bg-card border-border/50 max-h-60">
            <SelectItem value="all_actions" className="text-foreground">كل الأحداث</SelectItem>
            {ACTION_TYPES.map((a) => (
              <SelectItem key={a.value} value={a.value} className="text-foreground">{a.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-muted-foreground" />
          <Input
            type="date"
            value={startDate}
            onChange={(e) => { setStartDate(e.target.value); setPage(1); }}
            className="bg-card border-border/50 text-foreground rounded-xl h-10 w-40"
          />
          <span className="text-muted-foreground text-[12px]">إلى</span>
          <Input
            type="date"
            value={endDate}
            onChange={(e) => { setEndDate(e.target.value); setPage(1); }}
            className="bg-card border-border/50 text-foreground rounded-xl h-10 w-40"
          />
        </div>
        {(actionFilter || startDate || endDate) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { setActionFilter(""); setStartDate(""); setEndDate(""); setPage(1); }}
            className="text-muted-foreground hover:text-foreground text-[12px]"
          >
            مسح الفلاتر
          </Button>
        )}
      </div>

      {/* Audit Log Table */}
      <div className="bg-card/80 backdrop-blur-sm border border-border/50 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border/50">
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">التاريخ</th>
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">الحدث</th>
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">المستخدم</th>
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">المورد</th>
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">التفاصيل</th>
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">IP</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                Array.from({ length: 10 }).map((_, i) => (
                  <tr key={i} className="border-b border-border/50">
                    <td colSpan={6} className="px-5 py-3">
                      <div className="h-4 bg-muted rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : data?.logs?.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center text-muted-foreground py-12">
                    <Shield className="w-8 h-8 mx-auto mb-2 text-foreground/20" />
                    <p>لا توجد أحداث مسجلة</p>
                  </td>
                </tr>
              ) : (
                data?.logs?.map((log) => {
                  const actionInfo = getActionInfo(log.action);
                  let details = "";
                  try {
                    if (log.details) {
                      const parsed = JSON.parse(log.details);
                      details = Object.entries(parsed).map(([k, v]) => `${k}: ${v}`).join(", ");
                    }
                  } catch { details = log.details || ""; }

                  return (
                    <tr key={log.id} className="border-b border-border/50 hover:bg-primary/[0.04] transition-colors">
                      <td className="px-5 py-3">
                        <span className="text-muted-foreground text-[12px]">
                          {log.createdAt ? new Date(log.createdAt).toLocaleString("en-US", { 
                            month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" 
                          }) : "—"}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        <span className={`text-[12px] font-medium ${actionInfo.color}`}>
                          {actionInfo.label}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        <span className="text-muted-foreground text-[12px]">
                          {log.userId?.slice(0, 12) || "—"}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        <span className="text-muted-foreground text-[12px]">
                          {log.resource || "—"}
                          {log.resourceId ? ` #${log.resourceId.slice(0, 8)}` : ""}
                        </span>
                      </td>
                      <td className="px-5 py-3 max-w-[200px]">
                        <span className="text-muted-foreground text-[11px] truncate block">
                          {details || "—"}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        <span className="text-muted-foreground text-[11px] font-mono">
                          {log.ipAddress || "—"}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data && data.total > 50 && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-border/50">
            <p className="text-muted-foreground text-[12px]">
              عرض {((page - 1) * 50) + 1} - {Math.min(page * 50, data.total)} من {data.total}
            </p>
            <div className="flex gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="text-muted-foreground hover:text-foreground h-8 px-3 text-[12px]"
              >
                السابق
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPage(p => p + 1)}
                disabled={page * 50 >= data.total}
                className="text-muted-foreground hover:text-foreground h-8 px-3 text-[12px]"
              >
                التالي
              </Button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
