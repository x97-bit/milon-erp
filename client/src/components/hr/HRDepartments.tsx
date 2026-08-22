import { useState } from "react";
import { motion } from "framer-motion";
import { Plus, Edit, Trash2, Building2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

export function HRDepartments() {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const { data: departments = [], isLoading } = trpc.hr.departments.list.useQuery();

  const createMutation = trpc.hr.departments.create.useMutation({
    onSuccess: () => { utils.hr.departments.invalidate(); setShowForm(false); setName(""); setDescription(""); toast.success("تم إضافة القسم"); },
    onError: (e) => toast.error(e.message),
  });
  const updateMutation = trpc.hr.departments.update.useMutation({
    onSuccess: () => { utils.hr.departments.invalidate(); setShowForm(false); setEditingId(null); setName(""); setDescription(""); toast.success("تم تحديث القسم"); },
    onError: (e) => toast.error(e.message),
  });
  const deleteMutation = trpc.hr.departments.delete.useMutation({
    onSuccess: () => { utils.hr.departments.invalidate(); setDeleteId(null); toast.success("تم حذف القسم"); },
    onError: (e) => toast.error(e.message),
  });

  const handleSubmit = () => {
    if (!name.trim()) { toast.error("اسم القسم مطلوب"); return; }
    if (editingId) {
      updateMutation.mutate({ id: editingId, name, description: description || undefined });
    } else {
      createMutation.mutate({ name, description: description || undefined });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">الأقسام</h3>
        <Button onClick={() => { setEditingId(null); setName(""); setDescription(""); setShowForm(true); }} className="bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white rounded-xl shadow-md">
          <Plus className="w-4 h-4 ml-1.5" />
          إضافة قسم
        </Button>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1,2,3].map(i => <div key={i} className="bg-white dark:bg-[#252547] rounded-2xl p-5 animate-pulse h-28" />)}
        </div>
      ) : departments.length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-[#252547] rounded-2xl border border-gray-100 dark:border-white/5">
          <Building2 className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" />
          <p className="text-gray-500 dark:text-gray-400">لا يوجد أقسام بعد</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {departments.map((dept: any, i: number) => (
            <motion.div
              key={dept.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.03 }}
              className="bg-white dark:bg-[#252547] rounded-2xl p-5 border border-gray-100 dark:border-white/5 hover:shadow-md transition-shadow"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center">
                    <Building2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-gray-900 dark:text-white text-sm">{dept.name}</h4>
                    {dept.description && <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{dept.description}</p>}
                  </div>
                </div>
                <div className="flex gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { setEditingId(dept.id); setName(dept.name); setDescription(dept.description || ""); setShowForm(true); }}>
                    <Edit className="w-3.5 h-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500" onClick={() => setDeleteId(dept.id)}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
              <div className="flex items-center gap-1.5 mt-3 pt-3 border-t border-gray-100 dark:border-white/5 text-xs text-gray-500 dark:text-gray-400">
                <Users className="w-3.5 h-3.5" />
                <span>{dept.employeeCount} موظف</span>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Form Dialog */}
      <Dialog open={showForm} onOpenChange={(open) => { if (!open) { setShowForm(false); setEditingId(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingId ? "تعديل القسم" : "إضافة قسم جديد"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <Label>اسم القسم *</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثال: المبيعات" />
            </div>
            <div>
              <Label>الوصف</Label>
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="وصف مختصر للقسم" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowForm(false); setEditingId(null); }}>إلغاء</Button>
            <Button onClick={handleSubmit} disabled={createMutation.isPending || updateMutation.isPending}>
              {(createMutation.isPending || updateMutation.isPending) ? "جاري الحفظ..." : editingId ? "تحديث" : "إضافة"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog open={!!deleteId} onOpenChange={(open) => { if (!open) setDeleteId(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>تأكيد حذف القسم</DialogTitle></DialogHeader>
          <p className="text-sm text-gray-600 dark:text-gray-400">هل أنت متأكد؟ لا يمكن حذف قسم يحتوي على موظفين.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteId(null)}>إلغاء</Button>
            <Button variant="destructive" onClick={() => deleteId && deleteMutation.mutate({ id: deleteId })} disabled={deleteMutation.isPending}>
              {deleteMutation.isPending ? "جاري الحذف..." : "حذف"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
