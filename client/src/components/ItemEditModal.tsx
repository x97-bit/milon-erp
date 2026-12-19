/* Item description editor: posted prices and the existing save payload remain unchanged. */
import { Spinner } from "@/components/ui/spinner";
import { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import type { SaleItem } from "@/types/sales";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Package, X } from "lucide-react";

interface ItemEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: SaleItem | null;
  /** Resolves after the server accepts the edit; a rejection keeps the dialog open. */
  onSave: (itemData: Partial<SaleItem>) => void | Promise<void>;
}

export function ItemEditModal({
  isOpen,
  onClose,
  item,
  onSave,
}: ItemEditModalProps) {
  const { permissions } = usePermissions();
  const { text, isRtl } = useWorkspaceLanguage();
  const canEditSaleItems = permissions.salesEdit;
  const [formData, setFormData] = useState<Partial<SaleItem>>({
    model: "",
    color: "",
    imei: "",
    priceDinar: 0,
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const inFlight = useRef(false);
  useEffect(() => {
    if (item) {
      setFormData({
        model: item.model,
        color: item.color,
        imei: item.imei,
        priceDinar: item.priceDinar,
      });
      setSaveError("");
    }
  }, [item]);
  const close = () => {
    if (!inFlight.current) onClose();
  };
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current || !canEditSaleItems) return;
    inFlight.current = true;
    setSaving(true);
    setSaveError("");
    try {
      await onSave(formData);
      onClose();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : text(
              "تعذر حفظ تعديل البند. بقيت المدخلات كما هي.",
              "The item edit could not be saved. Your values are preserved."
            );
      setSaveError(message);
      toast.error(message);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };
  const handleChange = (field: keyof SaleItem, value: string | number) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  return (
    <Dialog
      open={isOpen && canEditSaleItems}
      onOpenChange={open => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="milon-v8-panel flex max-h-[calc(100dvh-2rem)] max-w-md flex-col overflow-hidden rounded-2xl p-0"
        dir={isRtl ? "rtl" : "ltr"}
        showCloseButton={false}
        onEscapeKeyDown={event => {
          if (inFlight.current) event.preventDefault();
        }}
        onPointerDownOutside={event => {
          if (inFlight.current) event.preventDefault();
        }}
      >
        <DialogHeader className="border-b border-[var(--milon-line)] px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <Package
                className="mt-1 h-5 w-5 shrink-0 text-[var(--milon-action)]"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <DialogTitle className="milon-v8-section-title">
                  {text("تعديل الجهاز", "Edit device")}
                </DialogTitle>
                <DialogDescription className="mt-1 break-words">
                  {text("تحديث بيانات الجهاز", "Update device details")} ·{" "}
                  <bdi>{item?.name || item?.model || "—"}</bdi>
                </DialogDescription>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={close}
              disabled={saving}
              className="h-11 w-11 shrink-0"
              aria-label={text("إغلاق", "Close")}
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </Button>
          </div>
        </DialogHeader>
        <form
          onSubmit={handleSubmit}
          aria-busy={saving}
          className="flex min-h-0 flex-col"
        >
          <div className="milon-v8-dialog-body min-h-0 space-y-4 overflow-y-auto px-5 py-4">
            <div className="space-y-2">
              <Label htmlFor="sale-item-model">
                {text("الموديل", "Model")}
              </Label>
              <Input
                id="sale-item-model"
                value={formData.model || ""}
                disabled={saving}
                dir="auto"
                onChange={e => handleChange("model", e.target.value)}
                placeholder={text(
                  "مثال: iPhone 15 Pro Max",
                  "Example: iPhone 15 Pro Max"
                )}
                className="h-12 text-base"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sale-item-color">{text("اللون", "Color")}</Label>
              <Input
                id="sale-item-color"
                value={formData.color || ""}
                disabled={saving}
                dir="auto"
                onChange={e => handleChange("color", e.target.value)}
                placeholder={text(
                  "مثال: أسود، أبيض، ذهبي",
                  "Example: black, white, gold"
                )}
                className="h-12 text-base"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sale-item-imei">
                {text("رقم IMEI", "IMEI number")}
              </Label>
              <Input
                id="sale-item-imei"
                value={formData.imei || ""}
                disabled={saving}
                dir="ltr"
                onChange={e => handleChange("imei", e.target.value)}
                placeholder={text(
                  "رقم IMEI مكون من 15 رقم",
                  "15-digit IMEI number"
                )}
                className="h-12 text-base"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sale-item-price">
                {text("سعر البيع (دينار)", "Sale price (IQD)")}
              </Label>
              <Input
                id="sale-item-price"
                type="number"
                dir="ltr"
                value={formData.priceDinar || ""}
                readOnly
                aria-describedby="sale-item-price-hint"
                placeholder="0"
                className="h-12 text-base"
              />
              <p id="sale-item-price-hint" className="milon-v8-muted text-base">
                {text(
                  "سعر الفاتورة المعتمدة ثابت. لتغييره استخدم المرتجع أو الاستبدال.",
                  "The posted invoice price is fixed. Use a return or exchange to change it."
                )}
              </p>
            </div>
            {saveError && (
              <p
                id="sale-item-save-error"
                role="alert"
                className="milon-v8-status--danger break-words text-base"
              >
                {saveError}
              </p>
            )}
          </div>
          <DialogFooter className="milon-v8-dialog-footer border-t border-[var(--milon-line)] px-5 py-4">
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={saving}
              className="min-h-12"
            >
              {text("إلغاء", "Cancel")}
            </Button>
            <Button
              type="submit"
              disabled={saving || !canEditSaleItems}
              className="min-h-12"
            >
              {saving && (
                <Spinner className="h-5 w-5" aria-hidden="true" />
              )}
              {saving
                ? text("جارٍ الحفظ…", "Saving…")
                : text("حفظ التغييرات", "Save changes")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
