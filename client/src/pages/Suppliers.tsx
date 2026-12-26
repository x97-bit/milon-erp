import { CurrentSupplierAdvance, SupplierAdvanceScope } from "@/components/purchases/CurrentSupplierAdvance";
import { Link, useSearch } from "wouter";
import { useDisplayLocale } from "@/lib/displayCopy";
/* Supplier directory — Pearl Precision. Existing store and form contracts preserved. */
import { useState, useMemo, useRef } from "react";
import {
  playPageFlipOpenSound,
  playPageFlipCloseSound,
} from "@/lib/scanSounds";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { useSuppliersStore } from "@/hooks/useSuppliersStore";
import { Supplier, NewSupplier } from "@/types/inventory";
import { toast } from "sonner";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-05-purchases.css";

export default function Suppliers() {
  const displayLocale = useDisplayLocale();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const { suppliers, isLoading, isFetching, isError, refetch, isSaving, addSupplier, updateSupplier, deleteSupplier } =
    useSuppliersStore();
  const { permissions } = usePermissions();
  const canManageSuppliers = permissions.suppliersManage === true;
  const supplierGrantRef = useRef(canManageSuppliers);
  supplierGrantRef.current = canManageSuppliers;
  const canShowSuppliers = !isError && !isLoading && !isFetching;
  const deleteOpenerRef = useRef<HTMLButtonElement | null>(null);
  const supplierSaveRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const busy = Boolean(isSaving || submitting);
  const formOpenerRef = useRef<HTMLButtonElement | null>(null);
  const routeSearch = useSearch();
  const [searchQuery, setSearchQuery] = useState(() => new URLSearchParams(routeSearch).get("search") || "");
  const [showForm, setShowForm] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [formData, setFormData] = useState<NewSupplier>({
    name: "",
    phone: "",
    email: "",
    address: "",
    notes: "",
    preferredCurrency: "USD",
  });

  const initialForm = editingSupplier ? {
    name: editingSupplier.name, phone: editingSupplier.phone || "", email: editingSupplier.email || "",
    address: editingSupplier.address || "", notes: editingSupplier.notes || "", preferredCurrency: editingSupplier.preferredCurrency || "USD",
  } : { name: "", phone: "", email: "", address: "", notes: "", preferredCurrency: "USD" };
  const formDirty = showForm && Object.entries(initialForm).some(([key, value]) => (formData[key as keyof NewSupplier] || "") !== value);
  const leaveMessage = text("تجاهل بيانات المورد غير المحفوظة؟", "Discard unsaved supplier details?");
  useWorkspaceLeaveGuard(formDirty, leaveMessage);

  const filteredSuppliers = useMemo(() => {
    if (!searchQuery.trim()) return suppliers;
    const query = searchQuery.trim().toLowerCase();
    return suppliers.filter(
      s =>
        s.name.toLowerCase().includes(query) ||
        (s.phone || "").includes(query) ||
        s.email?.toLowerCase().includes(query) ||
        s.address?.toLowerCase().includes(query)
    );
  }, [suppliers, searchQuery]);

  const supplierToDelete = suppliers.find(supplier => supplier.id === deleteId);
  const resetForm = () => {
    setFormData({ name: "", phone: "", email: "", address: "", notes: "", preferredCurrency: "USD" });
    setEditingSupplier(null);
    setShowForm(false);
  };
  const closeForm = () => {
    if (busy || (formDirty && !window.confirm(leaveMessage))) return;
    resetForm();
    playPageFlipCloseSound();
  };
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierGrantRef.current || !canShowSuppliers || busy || supplierSaveRef.current) return;
    if (!formData.name.trim()) {
      toast.error(
        text("يرجى ملء الحقول المطلوبة", "Please complete the required fields")
      );
      return;
    }
    supplierSaveRef.current = true;
    setSubmitting(true);
    try {
      if (editingSupplier) await updateSupplier(editingSupplier.id, formData);
      else await addSupplier(formData);
      toast.success(editingSupplier
        ? text("تم تحديث المورد بنجاح", "Supplier updated successfully")
        : text("تم إضافة المورد بنجاح", "Supplier added successfully"));
      resetForm();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : text("تعذر حفظ المورد", "Could not save the supplier"));
    } finally { supplierSaveRef.current = false; setSubmitting(false); }
  };
  const handleEdit = (supplier: Supplier) => {
    if (!supplierGrantRef.current || !canShowSuppliers) return;
    setFormData({
      name: supplier.name,
      phone: supplier.phone || "",
      email: supplier.email || "",
      address: supplier.address || "",
      notes: supplier.notes || "",
      preferredCurrency: supplier.preferredCurrency || "USD",
    });
    setEditingSupplier(supplier);
    setShowForm(true);
  };
  const handleDelete = () => {
    if (!supplierGrantRef.current || !canShowSuppliers) return;
    if (deleteId) {
      const id = deleteId;
      deleteSupplier(id)
        .then(() => {
          toast.success(
            text("تم حذف المورد بنجاح", "Supplier deleted successfully")
          );
          setDeleteId(null);
        })
        .catch((error: unknown) => {
          toast.error(error instanceof Error ? error.message : text("تعذر حذف المورد", "Could not delete the supplier"));
          setDeleteId(null);
        });
    }
  };
  const supplierActions = (supplier: Supplier) => (
    <div className="pearl05-directory-actions shrink-0">
      {permissions.purchasesView === true && <>
        <Link href={`/purchases/account-statement?supplierId=${encodeURIComponent(supplier.id)}&returnSearch=${encodeURIComponent(searchQuery)}`} className="counter-action-secondary">{text("كشف الحساب", "Statement")}</Link>
        <Link href={`/purchases?supplierId=${encodeURIComponent(supplier.id)}&returnSearch=${encodeURIComponent(searchQuery)}`} className="counter-action-secondary">{text("مشتريات المورد", "Supplier purchases")}</Link>
      </>}
      {canManageSuppliers && <>

      <Button
        variant="ghost"
        size="icon"
        disabled={!canShowSuppliers}
        onClick={event => {
          if (!supplierGrantRef.current || !canShowSuppliers) return;
          formOpenerRef.current = event.currentTarget;
          handleEdit(supplier);
        }}
        className="counter-action-secondary size-11"
        aria-label={`${text("تعديل المورد", "Edit supplier")} ${supplier.name}`}
      >
        <Pencil className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        disabled={!canShowSuppliers}
        onClick={event => {
          if (!supplierGrantRef.current || !canShowSuppliers) return;
          deleteOpenerRef.current = event.currentTarget;
          playPageFlipOpenSound();
          setDeleteId(supplier.id);
        }}
        className="pearl05-danger-outline size-11"
        aria-label={`${text("حذف المورد", "Delete supplier")} ${supplier.name}`}
      >
        <Trash2 className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </Button>
      </>}
    </div>
  );
  const supplierContact = (supplier: Supplier) => (
    <div className="pearl05-contact">
      <span>
        <Phone className="size-4 shrink-0" aria-hidden="true" />
        <bdi className="counter-num" dir="ltr">
          {supplier.phone}
        </bdi>
      </span>
      {supplier.email && (
        <span>
          <Mail className="size-4 shrink-0" aria-hidden="true" />
          <bdi dir="ltr">{supplier.email}</bdi>
        </span>
      )}
    </div>
  );

  return (
    <SupplierAdvanceScope>
      <div
        data-milon-page="Suppliers"
        data-launcher-page-pending={(isLoading || isFetching) || undefined}
        dir={isRtl ? "rtl" : "ltr"}
        lang={displayLocale ?? language}
      >
        <CounterPage page="suppliers" className="pearl05 milon-v8-page">
          <CounterPageHeader
            eyebrow={text("سجل التوريد", "Supply register")}
            title={text("الموردون", "Suppliers")}
            subtitle={text(
              "إدارة بيانات الموردين ووسائل التواصل ضمن سجل تشغيلي واحد.",
              "Supplier details and contact information in one operational directory."
            )}
            icon={Truck}
            actions={canManageSuppliers &&
              <Button
                disabled={!canShowSuppliers}
                onClick={event => {
                  if (!supplierGrantRef.current || !canShowSuppliers) return;
                  formOpenerRef.current = event.currentTarget;
                  resetForm();
                  setShowForm(true);
                  playPageFlipOpenSound();
                }}
                className="counter-action-primary min-h-12 px-4"
                aria-label={text("إضافة مورد", "Add supplier")}
              >
                <Plus className="size-5" aria-hidden="true" />
                <span>{text("إضافة مورد", "Add supplier")}</span>
              </Button>
            }
          />
          <CounterPanel
            title={text("دليل الموردين", "Supplier directory")}
            className="pearl05-directory-panel milon-v8-panel"
            actions={
              <span className="pearl05-directory-count">
                <Users className="size-4" aria-hidden="true" />
                {!canShowSuppliers ? (
                  text(isError ? "تعذرت القراءة" : "جارٍ التحميل…", isError ? "Read failed" : "Loading…")
                ) : (
                  <>
                    <bdi className="counter-num milon-v8-number">
                      {suppliers.length}
                    </bdi>{" "}
                    {text("مورد مسجل", "registered suppliers")}
                  </>
                )}
              </span>
            }
          >
            <CounterToolbar
              label={text("أدوات البحث في الموردين", "Supplier search tools")}
              className="milon-v8-toolbar"
            >
              <div className="pearl05-search flex-1">
                <Search
                  className="size-5"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <Input
                  placeholder={text(
                    "بحث بالاسم أو الهاتف أو البريد أو العنوان...",
                    "Search name, phone, email or address…"
                  )}
                  aria-label={text("بحث في الموردين", "Search suppliers")}
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                />
              </div>
              {canShowSuppliers && (
                <span className="pearl05-muted milon-v8-muted" role="status">
                  <bdi className="counter-num milon-v8-number">
                    {filteredSuppliers.length}
                  </bdi>{" "}
                  {text("نتيجة", "results")}
                </span>
              )}
            </CounterToolbar>
            {isError ? (
              <OperationalQueryState kind="error" title={text("تعذر تحميل الموردين", "Unable to load suppliers")}
                description={text("لم يتم تأكيد دليل الموردين. أعد المحاولة قبل إضافة أو تعديل سجل.", "The supplier directory is unconfirmed. Retry before adding or editing a record.")}
                onRetry={() => { void refetch(); }} />
            ) : isLoading || isFetching ? (
              <div
                className="pearl05-empty milon-v8-state"
                role="status"
                aria-live="polite"
              >
                <Truck
                  className="size-8"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <h3>{text("جارٍ تحميل الموردين…", "Loading suppliers…")}</h3>
                <p>
                  {text(
                    "سيظهر دليل الموردين بعد اكتمال القراءة.",
                    "The supplier directory will appear once loading completes."
                  )}
                </p>
              </div>
            ) : filteredSuppliers.length === 0 ? (
              <div className="pearl05-empty milon-v8-state" role="status">
                <Truck
                  className="size-8"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <h3>
                  {searchQuery
                    ? text("لا توجد نتائج للموردين", "No matching suppliers")
                    : text("لا يوجد موردون مسجلون", "No suppliers registered")}
                </h3>
                <p>
                  {text(
                    canManageSuppliers ? "أضف مورداً جديداً أو عدّل عبارة البحث للوصول إلى السجل المطلوب." : "عدّل عبارة البحث للوصول إلى السجل المطلوب.",
                    canManageSuppliers ? "Add a supplier or adjust your search to find the required record." : "Adjust your search to find the required record."
                  )}
                </p>
                {searchQuery && (
                  <Button
                    variant="outline"
                    className="counter-action-secondary"
                    onClick={() => setSearchQuery("")}
                  >
                    {text("مسح البحث", "Clear search")}
                  </Button>
                )}
              </div>
            ) : (
              <>
                <div className="pearl05-supplier-mobile">
                  {filteredSuppliers.map(supplier => (
                    <article
                      key={supplier.id}
                      className="pearl05-supplier-card"
                    >
                      <div className="pearl05-card-heading flex-wrap">
                        <h3>
                          <bdi dir="auto">{supplier.name}</bdi>
                        </h3>
                        {supplierActions(supplier)}
                      </div>
                      {supplierContact(supplier)}
                      <CurrentSupplierAdvance supplierId={supplier.id} />
                      {supplier.address && (
                        <p className="pearl05-contact-address">
                          <MapPin
                            className="size-4 shrink-0"
                            aria-hidden="true"
                          />
                          <bdi dir="auto">{supplier.address}</bdi>
                        </p>
                      )}
                      {supplier.notes && (
                        <p className="pearl05-supplier-notes">
                          <bdi dir="auto">{supplier.notes}</bdi>
                        </p>
                      )}
                    </article>
                  ))}
                </div>
                <div
                  className="counter-table-wrap pearl05-supplier-desktop milon-v8-scroll"
                  role="region"
                  tabIndex={0}
                  aria-label={text(
                    "دليل الموردين — مرّر أفقياً لعرض جميع الأعمدة",
                    "Supplier directory — scroll horizontally to view all columns"
                  )}
                >
                  <table className="pearl05-directory-table">
                    <caption className="sr-only">
                      {text(
                        "الموردون المطابقون للبحث وبيانات التواصل والإجراءات",
                        "Suppliers matching the search, contact details and actions"
                      )}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">{text("المورد", "Supplier")}</th>
                        <th scope="col">{text("بيانات التواصل", "Contact")}</th>
                        <th scope="col">{text("العنوان", "Address")}</th>
                        <th scope="col">{text("ملاحظات", "Notes")}</th>
                        <th scope="col">{text("الإجراءات", "Actions")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSuppliers.map(supplier => (
                        <tr key={supplier.id}>
                          <td>
                            <strong className="break-words">
                              <bdi dir="auto">{supplier.name}</bdi>
                            </strong>
                            <CurrentSupplierAdvance supplierId={supplier.id} />
                          </td>
                          <td>{supplierContact(supplier)}</td>
                          <td>
                            {supplier.address ? (
                              <span className="pearl05-contact-address">
                                <MapPin
                                  className="size-4 shrink-0"
                                  aria-hidden="true"
                                />
                                <bdi dir="auto">{supplier.address}</bdi>
                              </span>
                            ) : (
                              ""
                            )}
                          </td>
                          <td className="pearl05-muted milon-v8-muted">
                            <bdi dir="auto">{supplier.notes || ""}</bdi>
                          </td>
                          <td>{supplierActions(supplier)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <p className="pearl05-register-note">
              {text(
                "بيانات الاتصال محفوظة في سجل الموردين",
                "Contact details are stored in the supplier directory"
              )}
            </p>
          </CounterPanel>
        </CounterPage>
      </div>
      <Dialog
        open={canManageSuppliers && showForm}
        onOpenChange={open => {
          if (!open) closeForm();
        }}
      >
        <DialogContent
          showCloseButton={false}
          data-milon-page="Suppliers"
          className="pearl05 pearl05-modal flex max-w-md flex-col gap-0 overflow-hidden p-0 sm:max-w-md"
          dir={isRtl ? "rtl" : "ltr"}
          lang={displayLocale ?? language}
          aria-labelledby="pearl05-supplier-title"
          onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
          onPointerDownOutside={event => { event.preventDefault(); closeForm(); }}
          onOpenAutoFocus={event => {
            event.preventDefault();
            document.getElementById("pearl05-supplier-name")?.focus();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            formOpenerRef.current?.focus();
          }}
        >
          <div className="pearl05-modal-header shrink-0">
            <div>
              <DialogDescription className="pearl05-muted milon-v8-muted">
                {text("سجل الموردين", "Supplier directory")}
              </DialogDescription>
              <DialogTitle id="pearl05-supplier-title">
                {editingSupplier
                  ? text("تعديل المورد", "Edit supplier")
                  : text("إضافة مورد جديد", "Add new supplier")}
              </DialogTitle>
            </div>
            <Button
              aria-label={text("إغلاق النموذج", "Close form")}
              variant="ghost"
              size="icon"
              disabled={busy}
              onClick={closeForm}
              className="size-11"
            >
              <X className="size-5" aria-hidden="true" />
            </Button>
          </div>
          <form onSubmit={handleSubmit} className="flex min-h-0 flex-col">
            <div className="milon-v8-dialog-body min-h-0 overflow-y-auto space-y-4 p-4">
              <div className="space-y-2">
                <Label htmlFor="pearl05-supplier-name">
                  {text("اسم المورد", "Supplier name")}{" "}
                  <span className="pearl05-danger">*</span>
                </Label>
                <Input
                  id="pearl05-supplier-name"
                  value={formData.name}
                  onChange={e =>
                    setFormData({ ...formData, name: e.target.value })
                  }
                  placeholder={text("أدخل اسم المورد", "Enter supplier name")}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pearl05-supplier-currency">{text("عملة التعامل", "Preferred currency")}</Label>
                <select id="pearl05-supplier-currency" value={formData.preferredCurrency || "USD"} onChange={event => setFormData({ ...formData, preferredCurrency: event.target.value as "USD" | "IQD" })}>
                  <option value="USD">USD</option><option value="IQD">IQD</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="pearl05-supplier-phone">
                  {text("رقم الهاتف (اختياري)", "Phone number (optional)")}
                </Label>
                <Input
                  id="pearl05-supplier-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={formData.phone}
                  onChange={e =>
                    setFormData({ ...formData, phone: e.target.value })
                  }
                  placeholder={text("أدخل رقم الهاتف", "Enter phone number")}
                  dir="ltr"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pearl05-supplier-email">
                  {text("البريد الإلكتروني", "Email")}
                </Label>
                <Input
                  id="pearl05-supplier-email"
                  type="email"
                  value={formData.email}
                  onChange={e =>
                    setFormData({ ...formData, email: e.target.value })
                  }
                  placeholder={text(
                    "أدخل البريد الإلكتروني",
                    "Enter email address"
                  )}
                  dir="ltr"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pearl05-supplier-address">
                  {text("العنوان", "Address")}
                </Label>
                <Input
                  id="pearl05-supplier-address"
                  value={formData.address}
                  onChange={e =>
                    setFormData({ ...formData, address: e.target.value })
                  }
                  placeholder={text("أدخل العنوان", "Enter address")}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pearl05-supplier-notes">
                  {text("ملاحظات", "Notes")}
                </Label>
                <Input
                  id="pearl05-supplier-notes"
                  value={formData.notes}
                  onChange={e =>
                    setFormData({ ...formData, notes: e.target.value })
                  }
                  placeholder={text(
                    "أدخل ملاحظات إضافية",
                    "Enter additional notes"
                  )}
                />
              </div>
            </div>
            <div className="pearl05-form-actions milon-v8-dialog-footer shrink-0 p-4">
              <Button
                type="submit"
                disabled={busy || !canManageSuppliers || !canShowSuppliers}
                className="counter-action-primary min-h-12 flex-1"
              >
                <Save className="size-4" aria-hidden="true" />
                {editingSupplier
                  ? text("حفظ التعديلات", "Save changes")
                  : text("إضافة المورد", "Add supplier")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
              onClick={closeForm}
                className="counter-action-secondary min-h-11 flex-1"
              >
                {text("إلغاء", "Cancel")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={canManageSuppliers && !!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent
          className="pearl05 pearl05-modal"
          data-milon-page="Suppliers"
          dir={isRtl ? "rtl" : "ltr"}
          lang={displayLocale ?? language}
          onCloseAutoFocus={event => { event.preventDefault(); deleteOpenerRef.current?.focus(); }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {text("تأكيد الحذف", "Confirm deletion")}
            </AlertDialogTitle>
            {supplierToDelete && (
              <div className="rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-3 text-[var(--milon-ink)]">
                <p className="font-semibold break-words">
                  <bdi dir="auto">{supplierToDelete.name}</bdi>
                </p>
                {supplierToDelete.phone && (
                  <p className="milon-v8-muted">
                    <bdi dir="ltr">{supplierToDelete.phone}</bdi>
                  </p>
                )}
              </div>
            )}
            <AlertDialogDescription>
              {text(
                "هل أنت متأكد من حذف هذا المورد؟ لا يمكن التراجع عن هذا الإجراء.",
                "Are you sure you want to delete this supplier? This action cannot be undone."
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="pearl05-form-actions milon-v8-dialog-footer">
            <AlertDialogCancel className="counter-action-secondary">
              {text("إلغاء", "Cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="pearl05-danger-solid"
            >
              {text("حذف", "Delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SupplierAdvanceScope>
  );
}
