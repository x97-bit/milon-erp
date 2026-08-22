/*
 * DESIGN: Xstate - Modern Elegant Theme
 * Suppliers Management Page - Matching other pages design
 */

import { useState, useMemo, useEffect } from "react";
import { playPageFlipOpenSound, playPageFlipCloseSound } from "@/lib/scanSounds";
import { motion, AnimatePresence } from "framer-motion";
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  Phone,
  Mail,
  MapPin,
  Users,
  X,
  Save,
  Truck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useSuppliersStore } from "@/hooks/useSuppliersStore";
import { Supplier, NewSupplier } from "@/types/inventory";
import { toast } from "sonner";
import { ModalPortal } from "@/components/ModalPortal";

export default function Suppliers() {
  const { suppliers, addSupplier, updateSupplier, deleteSupplier } = useSuppliersStore();
  const [searchQuery, setSearchQuery] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  // Form state
  const [formData, setFormData] = useState<NewSupplier>({
    name: "",
    phone: "",
    email: "",
    address: "",
    notes: "",
  });

  // Escape key handler to close any open modal
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showForm) { setShowForm(false); setEditingSupplier(null); playPageFlipCloseSound(); }
        else if (deleteId) { setDeleteId(null); playPageFlipCloseSound(); }
      }
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [showForm, deleteId]);

  // Filter suppliers by search
  const filteredSuppliers = useMemo(() => {
    if (!searchQuery.trim()) return suppliers;
    const query = searchQuery.toLowerCase();
    return suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(query) ||
        (s.phone || "").includes(query) ||
        s.email?.toLowerCase().includes(query) ||
        s.address?.toLowerCase().includes(query)
    );
  }, [suppliers, searchQuery]);

  const resetForm = () => {
    setFormData({ name: "", phone: "", email: "", address: "", notes: "" });
    setEditingSupplier(null);
    setShowForm(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim() || !(formData.phone || "").trim()) {
      toast.error("يرجى ملء الحقول المطلوبة");
      return;
    }

    if (editingSupplier) {
      updateSupplier(editingSupplier.id, formData);
      toast.success("تم تحديث المورد بنجاح");
    } else {
      addSupplier(formData);
      toast.success("تم إضافة المورد بنجاح");
    }
    resetForm();
  };

  const handleEdit = (supplier: Supplier) => {
    setFormData({
      name: supplier.name,
      phone: supplier.phone,
      email: supplier.email || "",
      address: supplier.address || "",
      notes: supplier.notes || "",
    });
    setEditingSupplier(supplier);
    setShowForm(true);
  };

  const handleDelete = () => {
    if (deleteId) {
      deleteSupplier(deleteId);
      toast.success("تم حذف المورد بنجاح");
      setDeleteId(null);
    }
  };

  return (
    <>
    <>
      {/* Page Header */}
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="page-title">الموردين</h1>
          <p className="page-subtitle">إدارة الموردين والتواصل معهم</p>
        </div>
        <Button
          onClick={() => { setShowForm(true); playPageFlipOpenSound(); }}
          className="btn-primary flex-shrink-0"
        >
          <Plus className="w-4 h-4 sm:ml-1.5" />
          <span className="hidden sm:inline">إضافة مورد</span>
        </Button>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
              <Users className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <p className="text-sm opacity-90 font-medium">إجمالي الموردين</p>
          </div>
          <div className="bg-white/10 rounded-lg p-2.5">
            <p className="text-2xl font-bold">{suppliers.length}</p>
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="mb-6">
        <div className="relative max-w-md">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" strokeWidth={1.75} />
          <Input
            placeholder="بحث في الموردين..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-11 pr-12 pl-4 bg-secondary border-border rounded-xl text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:ring-blue-500/20 transition-all"
            dir="rtl"
          />
        </div>
      </div>

      {/* Suppliers List */}
      <div className="modern-card overflow-hidden">
        {filteredSuppliers.length === 0 ? (
          <div className="py-16 text-center">
            <div className="w-16 h-16 bg-secondary rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Truck className="w-8 h-8 text-muted-foreground" strokeWidth={1.5} />
            </div>
            <p className="text-lg font-medium text-foreground">لا يوجد موردين</p>
            <p className="text-sm text-muted-foreground mt-1">اضغط "إضافة مورد" لإنشاء أول مورد</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {filteredSuppliers.map((supplier, index) => (
              <div
                key={supplier.id}
                className="p-5 hover:bg-secondary/50 transition-colors group"
                dir="rtl"
              >
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <h3 className="text-base font-semibold text-foreground">{supplier.name}</h3>
                    <div className="flex flex-wrap gap-4 mt-2">
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Phone className="w-4 h-4" strokeWidth={1.75} />
                        <span dir="ltr">{supplier.phone}</span>
                      </div>
                      {supplier.email && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Mail className="w-4 h-4" strokeWidth={1.75} />
                          {supplier.email}
                        </div>
                      )}
                      {supplier.address && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <MapPin className="w-4 h-4" strokeWidth={1.75} />
                          {supplier.address}
                        </div>
                      )}
                    </div>
                    {supplier.notes && (
                      <p className="text-sm text-muted-foreground mt-2 italic">{supplier.notes}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleEdit(supplier)}
                      className="h-9 w-9 rounded-xl text-muted-foreground hover:text-blue-600 hover:bg-secondary "
                    >
                      <Pencil className="w-4 h-4" strokeWidth={1.75} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => { playPageFlipOpenSound(); setDeleteId(supplier.id); }}
                      className="h-9 w-9 rounded-xl text-muted-foreground hover:text-red-600 hover:bg-secondary "
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

    </>
    <ModalPortal>
      {/* Add/Edit Form Modal */}
      <AnimatePresence>
        {showForm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
            onClick={(e) => e.target === e.currentTarget && resetForm()}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-card rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] overflow-y-auto border border-border"
              dir="rtl"
            >
              {/* Form Header */}
              <div className="flex items-center justify-between p-5 border-b border-border">
                <h2 className="text-lg font-semibold text-foreground">
                  {editingSupplier ? "تعديل المورد" : "إضافة مورد جديد"}
                </h2>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={resetForm}
                  className="h-9 w-9 rounded-xl text-muted-foreground hover:text-muted-foreground  hover:bg-secondary "
                >
                  <X className="w-5 h-5" strokeWidth={1.75} />
                </Button>
              </div>

              {/* Form Body */}
              <form onSubmit={handleSubmit} className="p-5 space-y-4">
                <div className="space-y-2">
                  <Label className="text-sm font-medium text-foreground">
                    اسم المورد <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder="أدخل اسم المورد"
                    className="h-11 bg-secondary border-border rounded-xl text-foreground placeholder:text-muted-foreground"
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-sm font-medium text-foreground">
                    رقم الهاتف <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="أدخل رقم الهاتف"
                    className="h-11 bg-secondary border-border rounded-xl text-foreground placeholder:text-muted-foreground"
                    dir="ltr"
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-sm font-medium text-foreground">البريد الإلكتروني</Label>
                  <Input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="أدخل البريد الإلكتروني"
                    className="h-11 bg-secondary border-border rounded-xl text-foreground placeholder:text-muted-foreground"
                    dir="ltr"
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-sm font-medium text-foreground">العنوان</Label>
                  <Input
                    value={formData.address}
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    placeholder="أدخل العنوان"
                    className="h-11 bg-secondary border-border rounded-xl text-foreground placeholder:text-muted-foreground"
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-sm font-medium text-foreground">ملاحظات</Label>
                  <Input
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    placeholder="أدخل ملاحظات إضافية"
                    className="h-11 bg-secondary border-border rounded-xl text-foreground placeholder:text-muted-foreground"
                  />
                </div>

                {/* Form Actions */}
                <div className="flex gap-3 pt-4">
                  <Button
                    type="submit"
                    className="flex-1 btn-primary"
                  >
                    <Save className="w-4 h-4 ml-2" strokeWidth={1.75} />
                    {editingSupplier ? "حفظ التعديلات" : "إضافة المورد"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={resetForm}
                    className="flex-1 "
                  >
                    إلغاء
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent className="bg-card border-border" dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">تأكيد الحذف</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              هل أنت متأكد من حذف هذا المورد؟ لا يمكن التراجع عن هذا الإجراء.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              حذف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ModalPortal>
    </>
  );
}
