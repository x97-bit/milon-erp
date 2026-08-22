/**
 * Super Admin - Stores Management (Full CRUD)
 * Create, edit, delete, toggle status, view details
 */
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Search,
  Store,
  ToggleLeft,
  ToggleRight,
  Eye,
  Users,
  ShoppingBag,
  Plus,
  Pencil,
  Trash2,
  X,
  Save,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";

interface StoreFormData {
  name: string;
  slug: string;
  ownerOpenId: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  country: string;
  currency: string;
  secondaryCurrency: string;
  exchangeRate: string;
  taxNumber: string;
}

const emptyStoreForm: StoreFormData = {
  name: "",
  slug: "",
  ownerOpenId: "",
  phone: "",
  email: "",
  address: "",
  city: "",
  country: "",
  currency: "IQD",
  secondaryCurrency: "USD",
  exchangeRate: "1480",
  taxNumber: "",
};

export default function SuperAdminStores() {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [page, setPage] = useState(1);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingStore, setEditingStore] = useState<any | null>(null);
  const [formData, setFormData] = useState<StoreFormData>(emptyStoreForm);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const { data, isLoading, refetch } = trpc.superAdmin.listStores.useQuery({
    search: search || undefined,
    status: statusFilter,
    page,
    limit: 20,
  });

  const { data: storeDetails, isLoading: detailsLoading } = trpc.superAdmin.getStoreDetails.useQuery(
    { storeId: selectedStoreId! },
    { enabled: !!selectedStoreId }
  );

  const toggleStatus = trpc.superAdmin.updateStoreStatus.useMutation({
    onSuccess: () => {
      refetch();
      toast.success("تم تحديث حالة المتجر");
    },
  });

  const createStore = trpc.superAdmin.createStore.useMutation({
    onSuccess: () => {
      refetch();
      setShowCreateForm(false);
      setFormData(emptyStoreForm);
      toast.success("تم إنشاء المتجر بنجاح");
    },
    onError: (err) => toast.error(err.message),
  });

  const updateStore = trpc.superAdmin.updateStore.useMutation({
    onSuccess: () => {
      refetch();
      setEditingStore(null);
      setFormData(emptyStoreForm);
      toast.success("تم تحديث المتجر بنجاح");
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteStore = trpc.superAdmin.deleteStore.useMutation({
    onSuccess: () => {
      refetch();
      setDeleteConfirmId(null);
      toast.success("تم حذف المتجر");
    },
    onError: (err) => toast.error(err.message),
  });

  const handleCreateSubmit = () => {
    if (!formData.name || !formData.slug || !formData.ownerOpenId) {
      toast.error("يرجى ملء الحقول المطلوبة");
      return;
    }
    createStore.mutate({
      name: formData.name,
      slug: formData.slug,
      ownerOpenId: formData.ownerOpenId,
      phone: formData.phone || undefined,
      email: formData.email || undefined,
      address: formData.address || undefined,
      city: formData.city || undefined,
      country: formData.country || undefined,
      currency: formData.currency,
      secondaryCurrency: formData.secondaryCurrency,
      exchangeRate: formData.exchangeRate,
      taxNumber: formData.taxNumber || undefined,
    });
  };

  const handleEditSubmit = () => {
    if (!editingStore) return;
    updateStore.mutate({
      storeId: editingStore.id,
      name: formData.name || undefined,
      slug: formData.slug || undefined,
      phone: formData.phone || undefined,
      email: formData.email || undefined,
      address: formData.address || undefined,
      city: formData.city || undefined,
      country: formData.country || undefined,
      currency: formData.currency || undefined,
      secondaryCurrency: formData.secondaryCurrency || undefined,
      exchangeRate: formData.exchangeRate || undefined,
      taxNumber: formData.taxNumber || undefined,
    });
  };

  const openEditForm = (store: any) => {
    setEditingStore(store);
    setFormData({
      name: store.name || "",
      slug: store.slug || "",
      ownerOpenId: store.ownerOpenId || "",
      phone: store.phone || "",
      email: store.email || "",
      address: store.address || "",
      city: store.city || "",
      country: store.country || "",
      currency: store.currency || "IQD",
      secondaryCurrency: store.secondaryCurrency || "USD",
      exchangeRate: store.exchangeRate || "1480",
      taxNumber: store.taxNumber || "",
    });
  };

  const getPlanBadge = (plan: string | null | undefined) => {
    const colors: Record<string, string> = {
      free: "bg-secondary/500/20 text-muted-foreground",
      basic: "bg-primary/20 text-emerald-300",
      pro: "bg-primary/50/20 text-teal-300",
      enterprise: "bg-amber-500/20 text-amber-300",
    };
    return colors[plan || "free"] || colors.free;
  };

  return (
    <>
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-foreground text-2xl font-bold">إدارة المتاجر</h1>
          <p className="text-muted-foreground text-sm mt-1">
            {data?.total || 0} متجر مسجل في النظام
          </p>
        </div>
        <Button
          onClick={() => { setShowCreateForm(true); setFormData(emptyStoreForm); }}
          className="btn-primary rounded-xl px-4 h-10 text-[13px] font-semibold shadow-lg"
        >
          <Plus className="w-4 h-4 ml-1.5" />
          إضافة متجر
        </Button>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-6">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="بحث عن متجر..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            className="pr-10 bg-background border-border/50 text-foreground placeholder:text-muted-foreground rounded-xl h-10"
          />
        </div>
        <div className="flex items-center gap-1 bg-card/80 border border-border/50 rounded-xl p-1">
          {(["all", "active", "inactive"] as const).map((s) => (
            <button
              key={s}
              onClick={() => { setStatusFilter(s); setPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all ${
                statusFilter === s
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {s === "all" ? "الكل" : s === "active" ? "نشط" : "معطل"}
            </button>
          ))}
        </div>
      </div>

      {/* Stores Table */}
      <div className="bg-card/80 backdrop-blur-sm border border-border/50 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border/50">
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">المتجر</th>
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">المالك</th>
                <th className="text-center text-muted-foreground text-[12px] font-medium px-5 py-3">المستخدمون</th>
                <th className="text-center text-muted-foreground text-[12px] font-medium px-5 py-3">المبيعات</th>
                <th className="text-center text-muted-foreground text-[12px] font-medium px-5 py-3">الاشتراك</th>
                <th className="text-center text-muted-foreground text-[12px] font-medium px-5 py-3">الحالة</th>
                <th className="text-center text-muted-foreground text-[12px] font-medium px-5 py-3">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-border/50">
                    <td colSpan={7} className="px-5 py-4">
                      <div className="h-5 bg-muted rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : data?.stores?.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center text-muted-foreground py-12">
                    لا توجد متاجر
                  </td>
                </tr>
              ) : (
                data?.stores?.map((store) => (
                  <tr key={store.id} className="border-b border-border/50 hover:bg-accent/30 transition-colors">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-primary/8 ring-1 ring-primary/15 flex items-center justify-center">
                          <Store className="w-4 h-4 text-primary" />
                        </div>
                        <div>
                          <p className="text-foreground text-[13px] font-medium">{store.name}</p>
                          <p className="text-muted-foreground text-[11px]">{store.slug}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      <p className="text-foreground/70 text-[13px]">{store.ownerOpenId?.slice(0, 12)}...</p>
                    </td>
                    <td className="px-5 py-3 text-center">
                      <span className="text-foreground/70 text-[13px]">{store.userCount || 0}</span>
                    </td>
                    <td className="px-5 py-3 text-center">
                      <span className="text-foreground/70 text-[13px]">{store.salesCount || 0}</span>
                    </td>
                    <td className="px-5 py-3 text-center">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium ${getPlanBadge(store.subscription?.plan)}`}>
                        {store.subscription?.plan || "free"}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-center">
                      <button
                        onClick={() => toggleStatus.mutate({ storeId: store.id, isActive: !store.isActive })}
                        className="inline-flex items-center gap-1"
                        disabled={toggleStatus.isPending}
                      >
                        {store.isActive ? (
                          <ToggleRight className="w-6 h-6 text-green-400" />
                        ) : (
                          <ToggleLeft className="w-6 h-6 text-red-400" />
                        )}
                      </button>
                    </td>
                    <td className="px-5 py-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedStoreId(store.id)}
                          className="text-muted-foreground hover:text-foreground hover:bg-accent/50 h-8 w-8 p-0 rounded-lg"
                          title="عرض التفاصيل"
                        >
                          <Eye className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEditForm(store)}
                          className="text-muted-foreground hover:text-primary hover:bg-primary/10 h-8 w-8 p-0 rounded-lg"
                          title="تعديل"
                        >
                          <Pencil className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDeleteConfirmId(store.id)}
                          className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 h-8 w-8 p-0 rounded-lg"
                          title="حذف"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data && data.total > (data.limit || 20) && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-border/50">
            <p className="text-muted-foreground text-[12px]">
              عرض {((page - 1) * 20) + 1} - {Math.min(page * 20, data.total)} من {data.total}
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
                disabled={page * 20 >= data.total}
                className="text-muted-foreground hover:text-foreground h-8 px-3 text-[12px]"
              >
                التالي
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Create Store Dialog */}
      <Dialog open={showCreateForm} onOpenChange={setShowCreateForm}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg">إنشاء متجر جديد</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">اسم المتجر *</label>
                <Input
                  value={formData.name}
                  onChange={(e) => setFormData(f => ({ ...f, name: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                  placeholder="مثال: متجر الأمل"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">المعرف (Slug) *</label>
                <Input
                  value={formData.slug}
                  onChange={(e) => setFormData(f => ({ ...f, slug: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                  placeholder="مثال: al-amal-store"
                />
              </div>
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1 block">معرف المالك (OpenID) *</label>
              <Input
                value={formData.ownerOpenId}
                onChange={(e) => setFormData(f => ({ ...f, ownerOpenId: e.target.value }))}
                className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                placeholder="OpenID الخاص بمالك المتجر"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">الهاتف</label>
                <Input
                  value={formData.phone}
                  onChange={(e) => setFormData(f => ({ ...f, phone: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">البريد الإلكتروني</label>
                <Input
                  value={formData.email}
                  onChange={(e) => setFormData(f => ({ ...f, email: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">المدينة</label>
                <Input
                  value={formData.city}
                  onChange={(e) => setFormData(f => ({ ...f, city: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">البلد</label>
                <Input
                  value={formData.country}
                  onChange={(e) => setFormData(f => ({ ...f, country: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1 block">العنوان</label>
              <Input
                value={formData.address}
                onChange={(e) => setFormData(f => ({ ...f, address: e.target.value }))}
                className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">العملة الرئيسية</label>
                <Input
                  value={formData.currency}
                  onChange={(e) => setFormData(f => ({ ...f, currency: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">العملة الثانوية</label>
                <Input
                  value={formData.secondaryCurrency}
                  onChange={(e) => setFormData(f => ({ ...f, secondaryCurrency: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">سعر الصرف</label>
                <Input
                  value={formData.exchangeRate}
                  onChange={(e) => setFormData(f => ({ ...f, exchangeRate: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1 block">الرقم الضريبي</label>
              <Input
                value={formData.taxNumber}
                onChange={(e) => setFormData(f => ({ ...f, taxNumber: e.target.value }))}
                className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
              />
            </div>
            <div className="flex gap-3 pt-2">
              <Button
                onClick={handleCreateSubmit}
                disabled={createStore.isPending}
                className="flex-1 bg-gradient-to-r from-[#00bfff] to-[#0080ff] text-foreground rounded-xl h-10 text-[13px] font-semibold"
              >
                <Save className="w-4 h-4 ml-1.5" />
                {createStore.isPending ? "جاري الإنشاء..." : "إنشاء المتجر"}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setShowCreateForm(false)}
                className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]"
              >
                إلغاء
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Store Dialog */}
      <Dialog open={!!editingStore} onOpenChange={() => setEditingStore(null)}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg">تعديل المتجر: {editingStore?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">اسم المتجر</label>
                <Input
                  value={formData.name}
                  onChange={(e) => setFormData(f => ({ ...f, name: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">المعرف (Slug)</label>
                <Input
                  value={formData.slug}
                  onChange={(e) => setFormData(f => ({ ...f, slug: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">الهاتف</label>
                <Input
                  value={formData.phone}
                  onChange={(e) => setFormData(f => ({ ...f, phone: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">البريد الإلكتروني</label>
                <Input
                  value={formData.email}
                  onChange={(e) => setFormData(f => ({ ...f, email: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">المدينة</label>
                <Input
                  value={formData.city}
                  onChange={(e) => setFormData(f => ({ ...f, city: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">البلد</label>
                <Input
                  value={formData.country}
                  onChange={(e) => setFormData(f => ({ ...f, country: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1 block">العنوان</label>
              <Input
                value={formData.address}
                onChange={(e) => setFormData(f => ({ ...f, address: e.target.value }))}
                className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">العملة الرئيسية</label>
                <Input
                  value={formData.currency}
                  onChange={(e) => setFormData(f => ({ ...f, currency: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">العملة الثانوية</label>
                <Input
                  value={formData.secondaryCurrency}
                  onChange={(e) => setFormData(f => ({ ...f, secondaryCurrency: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">سعر الصرف</label>
                <Input
                  value={formData.exchangeRate}
                  onChange={(e) => setFormData(f => ({ ...f, exchangeRate: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1 block">الرقم الضريبي</label>
              <Input
                value={formData.taxNumber}
                onChange={(e) => setFormData(f => ({ ...f, taxNumber: e.target.value }))}
                className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
              />
            </div>
            <div className="flex gap-3 pt-2">
              <Button
                onClick={handleEditSubmit}
                disabled={updateStore.isPending}
                className="flex-1 bg-gradient-to-r from-[#00bfff] to-[#0080ff] text-foreground rounded-xl h-10 text-[13px] font-semibold"
              >
                <Save className="w-4 h-4 ml-1.5" />
                {updateStore.isPending ? "جاري الحفظ..." : "حفظ التعديلات"}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setEditingStore(null)}
                className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]"
              >
                إلغاء
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={!!deleteConfirmId} onOpenChange={() => setDeleteConfirmId(null)}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-sm" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg">تأكيد الحذف</DialogTitle>
          </DialogHeader>
          <div className="mt-4">
            <p className="text-foreground/70 text-[14px] mb-6">
              هل أنت متأكد من حذف هذا المتجر؟ سيتم تعطيل المتجر ولن يتمكن مستخدموه من الوصول.
            </p>
            <div className="flex gap-3">
              <Button
                onClick={() => deleteConfirmId && deleteStore.mutate({ storeId: deleteConfirmId })}
                disabled={deleteStore.isPending}
                className="flex-1 bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/30 rounded-xl h-10 text-[13px] font-semibold"
              >
                <Trash2 className="w-4 h-4 ml-1.5" />
                {deleteStore.isPending ? "جاري الحذف..." : "تأكيد الحذف"}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setDeleteConfirmId(null)}
                className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]"
              >
                إلغاء
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Store Details Dialog */}
      <Dialog open={!!selectedStoreId} onOpenChange={() => setSelectedStoreId(null)}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-2xl max-h-[80vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg">تفاصيل المتجر</DialogTitle>
          </DialogHeader>
          {detailsLoading ? (
            <div className="space-y-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-12 bg-muted rounded-lg animate-pulse" />
              ))}
            </div>
          ) : storeDetails ? (
            <div className="space-y-6">
              {/* Store Info */}
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-muted rounded-xl p-3">
                  <p className="text-muted-foreground text-[11px]">اسم المتجر</p>
                  <p className="text-foreground text-[14px] font-medium mt-1">{storeDetails.store.name}</p>
                </div>
                <div className="bg-muted rounded-xl p-3">
                  <p className="text-muted-foreground text-[11px]">الحالة</p>
                  <p className={`text-[14px] font-medium mt-1 ${storeDetails.store.isActive ? "text-green-400" : "text-red-400"}`}>
                    {storeDetails.store.isActive ? "نشط" : "معطل"}
                  </p>
                </div>
                <div className="bg-muted rounded-xl p-3">
                  <p className="text-muted-foreground text-[11px]">المدينة</p>
                  <p className="text-foreground text-[14px] font-medium mt-1">{storeDetails.store.city || "—"}</p>
                </div>
                <div className="bg-muted rounded-xl p-3">
                  <p className="text-muted-foreground text-[11px]">العملة</p>
                  <p className="text-foreground text-[14px] font-medium mt-1">{storeDetails.store.currency || "IQD"}</p>
                </div>
                <div className="bg-muted rounded-xl p-3">
                  <p className="text-muted-foreground text-[11px]">الهاتف</p>
                  <p className="text-foreground text-[14px] font-medium mt-1">{storeDetails.store.phone || "—"}</p>
                </div>
                <div className="bg-muted rounded-xl p-3">
                  <p className="text-muted-foreground text-[11px]">البريد</p>
                  <p className="text-foreground text-[14px] font-medium mt-1">{storeDetails.store.email || "—"}</p>
                </div>
              </div>

              {/* Usage */}
              <div>
                <h3 className="text-foreground/70 text-[13px] font-medium mb-3">الاستخدام</h3>
                <div className="grid grid-cols-3 gap-3">
                  <div className="bg-muted rounded-xl p-3 text-center">
                    <ShoppingBag className="w-5 h-5 text-primary mx-auto mb-1" />
                    <p className="text-foreground text-lg font-bold">{storeDetails.usage.sales}</p>
                    <p className="text-muted-foreground text-[11px]">مبيعات</p>
                  </div>
                  <div className="bg-muted rounded-xl p-3 text-center">
                    <Store className="w-5 h-5 text-teal-400 mx-auto mb-1" />
                    <p className="text-foreground text-lg font-bold">{storeDetails.usage.inventory}</p>
                    <p className="text-muted-foreground text-[11px]">مخزون</p>
                  </div>
                  <div className="bg-muted rounded-xl p-3 text-center">
                    <Users className="w-5 h-5 text-green-400 mx-auto mb-1" />
                    <p className="text-foreground text-lg font-bold">{storeDetails.users.length}</p>
                    <p className="text-muted-foreground text-[11px]">مستخدمون</p>
                  </div>
                </div>
              </div>

              {/* Subscription */}
              {storeDetails.subscription && (
                <div>
                  <h3 className="text-foreground/70 text-[13px] font-medium mb-3">الاشتراك</h3>
                  <div className="bg-muted rounded-xl p-4">
                    <div className="flex items-center justify-between">
                      <span className={`px-3 py-1 rounded-full text-[12px] font-medium ${getPlanBadge(storeDetails.subscription.plan)}`}>
                        {storeDetails.subscription.plan}
                      </span>
                      <span className={`text-[12px] ${storeDetails.subscription.status === "active" ? "text-green-400" : "text-red-400"}`}>
                        {storeDetails.subscription.status}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 mt-3 text-[12px]">
                      <div>
                        <span className="text-muted-foreground">الحد الأقصى للمستخدمين:</span>
                        <span className="text-foreground mr-1">{storeDetails.subscription.maxUsers}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">الحد الأقصى للمنتجات:</span>
                        <span className="text-foreground mr-1">{storeDetails.subscription.maxProducts}</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Users */}
              <div>
                <h3 className="text-foreground/70 text-[13px] font-medium mb-3">المستخدمون ({storeDetails.users.length})</h3>
                <div className="space-y-2 max-h-40 overflow-y-auto">
                  {storeDetails.users.map((user: any) => (
                    <div key={user.id} className="flex items-center justify-between bg-muted rounded-lg px-3 py-2">
                      <span className="text-foreground text-[13px]">{user.username || user.displayName || user.openId?.slice(0, 12)}</span>
                      <span className="text-muted-foreground text-[11px]">{user.role}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
