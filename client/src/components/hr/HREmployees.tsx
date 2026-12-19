import { useDisplayCopy } from "@/lib/displayCopy";
import { useState, useMemo } from "react";
import { motion } from "framer-motion";
import { Plus, Search, Edit, Trash2, Phone, Mail, User, Filter, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { businessDate } from "@shared/businessDate";
import { usePermissions } from "@/hooks/usePermissions";
import { MAX_BASE_SALARY } from "@/lib/attendance/employeeSalary";

type EmployeeFormData = {
  name: string;
  phone: string;
  email: string;
  departmentId: string;
  jobTitle: string;
  employmentType: "full_time" | "part_time" | "contract";
  hireDate: string;
  baseSalary: number;
  salaryCurrency: "IQD" | "USD";
  dateOfBirth: string;
  gender: "male" | "female" | "";
  nationalId: string;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRelation: string;
  notes: string;
};

const emptyForm: EmployeeFormData = {
  name: "", phone: "", email: "", departmentId: "", jobTitle: "",
  employmentType: "full_time", hireDate: businessDate(),
  baseSalary: 0, salaryCurrency: "IQD", dateOfBirth: "", gender: "",
  nationalId: "", address: "", emergencyContactName: "",
  emergencyContactPhone: "", emergencyContactRelation: "", notes: "",
};

const statusColors: Record<string, string> = {
  active: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  inactive: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400",
  terminated: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
};

export function HREmployees() {
  const uiCopy = useDisplayCopy();
  const typeLabels: Record<string, string> = {
    full_time: uiCopy("دوام كامل"), part_time: uiCopy("دوام جزئي"), contract: uiCopy("عقد"),
  };
  const statusLabels: Record<string, string> = {
    active: uiCopy("نشط"), inactive: uiCopy("غير نشط"), terminated: uiCopy("منتهي"),
  };
  const { canView, canManage } = usePermissions();
  const manage = canView("hrEmployees") && canManage("hrEmployees");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("active");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<EmployeeFormData>(emptyForm);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const { data: employees = [], isLoading } = trpc.hr.employees.list.useQuery({ status: statusFilter as any });
  const { data: departments = [] } = trpc.hr.departments.list.useQuery();

  const createMutation = trpc.hr.employees.create.useMutation({
    onSuccess: () => { utils.hr.employees.invalidate(); utils.hr.employees.stats.invalidate(); utils.attendance.admin.overview.invalidate(); setShowForm(false); setForm(emptyForm); toast.success(uiCopy("تم إضافة الموظف بنجاح")); },
    onError: (e) => toast.error(e.message),
  });
  const updateMutation = trpc.hr.employees.update.useMutation({
    onSuccess: () => { utils.hr.employees.invalidate(); utils.attendance.admin.overview.invalidate(); utils.hr.payroll.invalidate(); setShowForm(false); setEditingId(null); setForm(emptyForm); toast.success(uiCopy("تم تحديث بيانات الموظف")); },
    onError: (e) => toast.error(e.message),
  });
  const deleteMutation = trpc.hr.employees.delete.useMutation({
    onSuccess: () => { utils.hr.employees.invalidate(); utils.hr.employees.stats.invalidate(); setDeleteId(null); toast.success(uiCopy("تم حذف الموظف")); },
    onError: (e) => toast.error(e.message),
  });

  const filtered = useMemo(() => {
    if (!search) return employees;
    const q = search.toLowerCase();
    return employees.filter((e: any) =>
      e.name.toLowerCase().includes(q) ||
      e.phone?.toLowerCase().includes(q) ||
      e.jobTitle?.toLowerCase().includes(q)
    );
  }, [employees, search]);

  const handleSubmit = () => {
    if (!manage || createMutation.isPending || updateMutation.isPending) return;
    if (!form.name.trim()) { toast.error(uiCopy("اسم الموظف مطلوب")); return; }
    if (!form.hireDate) { toast.error(uiCopy("تاريخ التعيين مطلوب")); return; }
    if (!Number.isInteger(form.baseSalary) || form.baseSalary < 0 || form.baseSalary > MAX_BASE_SALARY) { toast.error(uiCopy("مبلغ الراتب يجب أن يكون صحيحاً وضمن الحد المسموح، دون كسور.")); return; }

    const payload: any = {
      name: form.name,
      hireDate: form.hireDate,
      employmentType: form.employmentType,
      baseSalary: form.baseSalary,
      salaryCurrency: form.salaryCurrency,
    };
    if (form.phone) payload.phone = form.phone;
    if (form.email) payload.email = form.email;
    if (form.departmentId) payload.departmentId = form.departmentId;
    if (form.jobTitle) payload.jobTitle = form.jobTitle;
    if (form.dateOfBirth) payload.dateOfBirth = form.dateOfBirth;
    if (form.gender) payload.gender = form.gender;
    if (form.nationalId) payload.nationalId = form.nationalId;
    if (form.address) payload.address = form.address;
    if (form.emergencyContactName) payload.emergencyContactName = form.emergencyContactName;
    if (form.emergencyContactPhone) payload.emergencyContactPhone = form.emergencyContactPhone;
    if (form.emergencyContactRelation) payload.emergencyContactRelation = form.emergencyContactRelation;
    if (form.notes) payload.notes = form.notes;

    if (editingId) {
      updateMutation.mutate({ id: editingId, ...payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const openEdit = (emp: any) => {
    if (!manage) return;
    setEditingId(emp.id);
    setForm({
      name: emp.name || "",
      phone: emp.phone || "",
      email: emp.email || "",
      departmentId: emp.departmentId || "",
      jobTitle: emp.jobTitle || "",
      employmentType: emp.employmentType || "full_time",
      hireDate: emp.hireDate || "",
      baseSalary: emp.baseSalary || 0,
      salaryCurrency: emp.salaryCurrency || "IQD",
      dateOfBirth: emp.dateOfBirth || "",
      gender: emp.gender || "",
      nationalId: emp.nationalId || "",
      address: emp.address || "",
      emergencyContactName: emp.emergencyContactName || "",
      emergencyContactPhone: emp.emergencyContactPhone || "",
      emergencyContactRelation: emp.emergencyContactRelation || "",
      notes: emp.notes || "",
    });
    setShowForm(true);
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="counter-toolbar flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2 flex-1 w-full sm:w-auto">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <Input
              placeholder={uiCopy("بحث بالاسم أو الهاتف...")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pr-9 rounded-[3px]"
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[130px] rounded-[3px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">{uiCopy("النشطين")}</SelectItem>
              <SelectItem value="inactive">{uiCopy("غير النشطين")}</SelectItem>
              <SelectItem value="terminated">{uiCopy("المنتهين")}</SelectItem>
              <SelectItem value="all">{uiCopy("الكل")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {manage && <Button onClick={() => { setEditingId(null); setForm(emptyForm); setShowForm(true); }} className="counter-action-primary">
          <Plus className="w-4 h-4 ml-1.5" />{uiCopy("إضافة موظف")}</Button>}
      </div>

      {/* Employee Cards */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1,2,3].map(i => (
            <div key={i} className="counter-panel h-40 animate-pulse rounded-[3px] p-5" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="counter-panel py-16 text-center">
          <User className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" />
          <p className="text-gray-500 dark:text-gray-400">{uiCopy("لا يوجد موظفين")}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((emp: any, i: number) => (
            <motion.div
              key={emp.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.03 }}
              className="counter-panel group rounded-[3px] p-4 transition-colors hover:border-[#b65422]"
            >
              <div className="flex items-start justify-between mb-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-[3px] bg-[#e3e9f1] text-sm font-bold text-[#112b4f]">
                    {emp.name.charAt(0)}
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">{emp.name}</h3>
                    <p className="text-xs text-muted-foreground">{emp.jobTitle || uiCopy("بدون منصب")}</p>
                  </div>
                </div>
                {manage && <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button aria-label={uiCopy("إجراءات الموظف")} variant="ghost" size="icon" className="h-9 w-9 text-muted-foreground hover:text-foreground">
                      <MoreHorizontal className="w-4 h-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => openEdit(emp)}>
                      <Edit className="w-4 h-4 ml-2" />{uiCopy(" تعديل")}</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setDeleteId(emp.id)} className="text-red-600">
                      <Trash2 className="w-4 h-4 ml-2" />{uiCopy(" حذف")}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>}
              </div>

              <div className="space-y-1.5 text-xs text-muted-foreground">
                {emp.phone && (
                  <div className="flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5" />
                    <span dir="ltr">{emp.phone}</span>
                  </div>
                )}
                {emp.email && (
                  <div className="flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5" />
                    <span className="truncate">{emp.email}</span>
                  </div>
                )}
              </div>

              <div className="mt-3 flex items-center gap-2 border-t border-[var(--counter-grid)] pt-3">
                <Badge variant="secondary" className={`text-[0.75rem] ${statusColors[emp.status]}`}>
                  {statusLabels[emp.status]}
                </Badge>
                <Badge variant="outline" className="text-[0.75rem]">
                  {typeLabels[emp.employmentType]}
                </Badge>
                {emp.baseSalary > 0 && (
                  <span className="counter-num mr-auto text-[0.75rem] text-muted-foreground">
                    {emp.baseSalary.toLocaleString("en-US")} {emp.salaryCurrency === "IQD" ? uiCopy("د.ع") : "$"}
                  </span>
                )}
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Add/Edit Dialog */}
      <Dialog open={showForm && manage} onOpenChange={(open) => { if (!open) { setShowForm(false); setEditingId(null); } }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? uiCopy("تعديل بيانات الموظف") : uiCopy("إضافة موظف جديد")}</DialogTitle>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 py-4">
            <div className="md:col-span-2">
              <Label>{uiCopy("الاسم الكامل *")}</Label>
              <Input value={form.name} onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))} placeholder={uiCopy("أدخل اسم الموظف")} />
            </div>
            <div>
              <Label>{uiCopy("رقم الهاتف")}</Label>
              <Input value={form.phone} onChange={(e) => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="07xxxxxxxxx" dir="ltr" />
            </div>
            <div>
              <Label>{uiCopy("البريد الإلكتروني")}</Label>
              <Input type="email" value={form.email} onChange={(e) => setForm(f => ({ ...f, email: e.target.value }))} placeholder="email@example.com" dir="ltr" />
            </div>
            <div>
              <Label>{uiCopy("القسم")}</Label>
              <Select value={form.departmentId || "none"} onValueChange={(v) => setForm(f => ({ ...f, departmentId: v === "none" ? "" : v }))}>
                <SelectTrigger><SelectValue placeholder={uiCopy("اختر القسم")} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{uiCopy("بدون قسم")}</SelectItem>
                  {departments.map((d: any) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{uiCopy("المنصب الوظيفي")}</Label>
              <Input value={form.jobTitle} onChange={(e) => setForm(f => ({ ...f, jobTitle: e.target.value }))} placeholder={uiCopy("مثال: مندوب مبيعات")} />
            </div>
            <div>
              <Label>{uiCopy("نوع التوظيف")}</Label>
              <Select value={form.employmentType} onValueChange={(v: any) => setForm(f => ({ ...f, employmentType: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="full_time">{uiCopy("دوام كامل")}</SelectItem>
                  <SelectItem value="part_time">{uiCopy("دوام جزئي")}</SelectItem>
                  <SelectItem value="contract">{uiCopy("عقد")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{uiCopy("تاريخ التعيين *")}</Label>
              <Input type="date" value={form.hireDate} onChange={(e) => setForm(f => ({ ...f, hireDate: e.target.value }))} />
            </div>
            <div>
              <Label htmlFor="hr-employee-base-salary">{uiCopy("الراتب الأساسي الشهري")}</Label>
              <Input id="hr-employee-base-salary" type="number" value={form.baseSalary} onChange={(e) => setForm(f => ({ ...f, baseSalary: Number(e.target.value) }))} min={0} max={MAX_BASE_SALARY} step={1} />
              <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiCopy("المبلغ المتفق عليه قبل الخصومات؛ يعتمد عليه كشف الرواتب.")}</p>
            </div>
            <div>
              <Label>{uiCopy("عملة الراتب")}</Label>
              <Select value={form.salaryCurrency} onValueChange={(v: any) => setForm(f => ({ ...f, salaryCurrency: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="IQD">{uiCopy("دينار عراقي (IQD)")}</SelectItem>
                  <SelectItem value="USD">{uiCopy("دولار أمريكي (USD)")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{uiCopy("تاريخ الميلاد")}</Label>
              <Input type="date" value={form.dateOfBirth} onChange={(e) => setForm(f => ({ ...f, dateOfBirth: e.target.value }))} />
            </div>
            <div>
              <Label>{uiCopy("الجنس")}</Label>
              <Select value={form.gender || "none"} onValueChange={(v) => setForm(f => ({ ...f, gender: v === "none" ? "" : v as any }))}>
                <SelectTrigger><SelectValue placeholder={uiCopy("اختر")} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{uiCopy("غير محدد")}</SelectItem>
                  <SelectItem value="male">{uiCopy("ذكر")}</SelectItem>
                  <SelectItem value="female">{uiCopy("أنثى")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{uiCopy("رقم الهوية الوطنية")}</Label>
              <Input value={form.nationalId} onChange={(e) => setForm(f => ({ ...f, nationalId: e.target.value }))} />
            </div>
            <div className="md:col-span-2">
              <Label>{uiCopy("العنوان")}</Label>
              <Input value={form.address} onChange={(e) => setForm(f => ({ ...f, address: e.target.value }))} placeholder={uiCopy("المدينة، المنطقة")} />
            </div>

            {/* Emergency Contact */}
            <div className="md:col-span-2 border-t pt-4 mt-2">
              <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">{uiCopy("جهة الاتصال في حالات الطوارئ")}</p>
            </div>
            <div>
              <Label>{uiCopy("الاسم")}</Label>
              <Input value={form.emergencyContactName} onChange={(e) => setForm(f => ({ ...f, emergencyContactName: e.target.value }))} />
            </div>
            <div>
              <Label>{uiCopy("رقم الهاتف")}</Label>
              <Input value={form.emergencyContactPhone} onChange={(e) => setForm(f => ({ ...f, emergencyContactPhone: e.target.value }))} dir="ltr" />
            </div>
            <div>
              <Label>{uiCopy("صلة القرابة")}</Label>
              <Input value={form.emergencyContactRelation} onChange={(e) => setForm(f => ({ ...f, emergencyContactRelation: e.target.value }))} placeholder={uiCopy("مثال: أخ، أب")} />
            </div>
            <div className="md:col-span-2">
              <Label>{uiCopy("ملاحظات")}</Label>
              <Textarea value={form.notes} onChange={(e) => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowForm(false); setEditingId(null); }}>{uiCopy("إلغاء")}</Button>
            <Button onClick={handleSubmit} disabled={createMutation.isPending || updateMutation.isPending}>
              {(createMutation.isPending || updateMutation.isPending) ? uiCopy("جاري الحفظ...") : editingId ? uiCopy("تحديث") : uiCopy("إضافة")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog open={!!deleteId && manage} onOpenChange={(open) => { if (!open) setDeleteId(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{uiCopy("تأكيد حذف الموظف")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-gray-600 dark:text-gray-400">{uiCopy("هل أنت متأكد من حذف هذا الموظف؟ سيتم تغيير حالته إلى \"منتهي\".")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteId(null)}>{uiCopy("إلغاء")}</Button>
            <Button variant="destructive" onClick={() => deleteId && deleteMutation.mutate({ id: deleteId })} disabled={deleteMutation.isPending}>
              {deleteMutation.isPending ? uiCopy("جاري الحذف...") : uiCopy("حذف")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
