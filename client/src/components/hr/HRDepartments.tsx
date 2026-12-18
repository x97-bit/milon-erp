import { useDisplayCopy } from "@/lib/displayCopy";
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
  const uiCopy = useDisplayCopy();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const { data: departments = [], isLoading } = trpc.hr.departments.list.useQuery();

  const createMutation = trpc.hr.departments.create.useMutation({
    onSuccess: () => { utils.hr.departments.invalidate(); setShowForm(false); setName(""); setDescription(""); toast.success(uiCopy("تم إضافة القسم")); },
    onError: (e) => toast.error(e.message),
  });
  const updateMutation = trpc.hr.departments.update.useMutation({
    onSuccess: () => { utils.hr.departments.invalidate(); setShowForm(false); setEditingId(null); setName(""); setDescription(""); toast.success(uiCopy("تم تحديث القسم")); },
    onError: (e) => toast.error(e.message),
  });
  const deleteMutation = trpc.hr.departments.delete.useMutation({
    onSuccess: () => { utils.hr.departments.invalidate(); setDeleteId(null); toast.success(uiCopy("تم حذف القسم")); },
    onError: (e) => toast.error(e.message),
  });

  const handleSubmit = () => {
    if (!name.trim()) { toast.error(uiCopy("اسم القسم مطلوب")); return; }
    if (editingId) {
      updateMutation.mutate({ id: editingId, name, description: description || undefined });
    } else {
      createMutation.mutate({ name, description: description || undefined });
    }
  };

  return (
    <div className="space-y-4">
      <div className="counter-toolbar justify-between">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{uiCopy("الأقسام")}</h3>
        <Button onClick={() => { setEditingId(null); setName(""); setDescription(""); setShowForm(true); }} className="counter-action-primary">
          <Plus className="w-4 h-4 ml-1.5" />{uiCopy("إضافة قسم")}</Button>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1,2,3].map(i => <div key={i} className="counter-panel h-28 animate-pulse rounded-[3px] p-5" />)}
        </div>
      ) : departments.length === 0 ? (
        <div className="counter-panel py-16 text-center">
          <Building2 className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" />
          <p className="text-gray-500 dark:text-gray-400">{uiCopy("لا يوجد أقسام بعد")}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {departments.map((dept: any, i: number) => (
            <motion.div
              key={dept.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.03 }}
              className="counter-panel rounded-[3px] p-4 transition-colors hover:border-[#b65422]"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-[3px] bg-[#e3e9f1]">
                    <Building2 className="h-5 w-5 text-[#112b4f]" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-foreground">{dept.name}</h4>
                    {dept.description && <p className="mt-0.5 text-xs text-muted-foreground">{dept.description}</p>}
                  </div>
                </div>
                <div className="flex gap-1">
                  <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={uiCopy`تعديل القسم ${dept.name}`} onClick={() => { setEditingId(dept.id); setName(dept.name); setDescription(dept.description || ""); setShowForm(true); }}>
                    <Edit className="w-3.5 h-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-[#c2362b]" aria-label={uiCopy`حذف القسم ${dept.name}`} onClick={() => setDeleteId(dept.id)}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-1.5 border-t border-[var(--counter-grid)] pt-3 text-xs text-muted-foreground">
                <Users className="w-3.5 h-3.5" />
                <span>{dept.employeeCount}{uiCopy(" موظف")}</span>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Form Dialog */}
      <Dialog open={showForm} onOpenChange={(open) => { if (!open) { setShowForm(false); setEditingId(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingId ? uiCopy("تعديل القسم") : uiCopy("إضافة قسم جديد")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <Label>{uiCopy("اسم القسم *")}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={uiCopy("مثال: المبيعات")} />
            </div>
            <div>
              <Label>{uiCopy("الوصف")}</Label>
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder={uiCopy("وصف مختصر للقسم")} />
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
      <Dialog open={!!deleteId} onOpenChange={(open) => { if (!open) setDeleteId(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{uiCopy("تأكيد حذف القسم")}</DialogTitle></DialogHeader>
          <p className="text-sm text-gray-600 dark:text-gray-400">{uiCopy("هل أنت متأكد؟ لا يمكن حذف قسم يحتوي على موظفين.")}</p>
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
