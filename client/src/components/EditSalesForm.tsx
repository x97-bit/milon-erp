import { Spinner } from "@/components/ui/spinner";
import React, { useState, useEffect, useRef } from "react";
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
import { Save, X, LockKeyhole } from "lucide-react";
import type { SalesEntry, SalesFormData } from "@/types/sales";
import { businessDate } from "@shared/businessDate";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/workspace-v7.css";

interface EditSalesFormProps {
  entry: SalesEntry | null;
  onSave: (id: string, data: Partial<SalesFormData>) => void | Promise<void>;
  isOpen: boolean;
  onClose: () => void;
}

export function EditSalesForm({
  entry,
  onSave,
  isOpen,
  onClose,
}: EditSalesFormProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  const [formData, setFormData] = useState<SalesFormData>({
    sellerName: "",
    customerName: "",
    item: "",
    color: "",
    imei: "",
    saleDate: businessDate(),
    priceDinar: 0,
    priceUSD: 0,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (entry) {
      setFormData({
        sellerName: entry.sellerName,
        customerName: entry.customerName,
        item: entry.item,
        color: entry.color,
        imei: entry.imei,
        saleDate: entry.saleDate || businessDate(),
        priceDinar: entry.priceDinar || 0,
        priceUSD: entry.priceUSD || 0,
      });
      setError("");
    }
  }, [entry]);
  const close = () => {
    if (!inFlight.current) onClose();
  };
  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!entry || inFlight.current) return;
    if (!formData.sellerName || !formData.customerName || !formData.item) {
      setError(
        text(
          "أكمل الحقول المطلوبة قبل الحفظ.",
          "Complete the required fields before saving."
        )
      );
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      await onSave(entry.id, formData);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : text(
              "تعذر حفظ التعديل. بقيت المدخلات كما هي؛ أعد المحاولة.",
              "The update could not be saved. Your values are preserved; try again."
            )
      );
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return (
    <Dialog
      open={Boolean(isOpen && entry)}
      onOpenChange={open => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="workspace-v7 workspace-v7-dialog workspace-v7-sale-dialog milon-v8-panel"
        showCloseButton={false}
        dir={isRtl ? "rtl" : "ltr"}
        onOpenAutoFocus={() => {
          returnFocus.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
        }}
        onCloseAutoFocus={event => {
          if (returnFocus.current?.isConnected) {
            event.preventDefault();
            returnFocus.current.focus({ preventScroll: true });
          }
        }}
        onEscapeKeyDown={event => {
          if (inFlight.current) event.preventDefault();
        }}
        onPointerDownOutside={event => event.preventDefault()}
      >
        <DialogHeader>
          <div className="workspace-v7-dialog-heading">
            <div>
              <DialogTitle>
                {text("تعديل بيانات الفاتورة", "Edit invoice details")}
              </DialogTitle>
              <DialogDescription>
                {entry?.invoiceNumber || entry?.id}
              </DialogDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={pending}
              aria-label={text("إغلاق", "Close")}
              onClick={close}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        </DialogHeader>
        <form
          onSubmit={handleSubmit}
          className="workspace-v7-dialog-form"
          aria-busy={pending}
        >
          <div className="workspace-v7-dialog-body milon-v8-dialog-body">
            <div className="workspace-v7-form-grid">
              <div>
                <Label htmlFor="v7-sale-seller">
                  {text("اسم البائع *", "Seller name *")}
                </Label>
                <Input
                  id="v7-sale-seller"
                  required
                  dir="auto"
                  disabled={pending}
                  value={formData.sellerName}
                  onChange={e =>
                    setFormData({ ...formData, sellerName: e.target.value })
                  }
                />
              </div>
              <div>
                <Label htmlFor="v7-sale-customer">
                  {text("اسم الزبون *", "Customer name *")}
                </Label>
                <Input
                  id="v7-sale-customer"
                  required
                  dir="auto"
                  disabled={pending}
                  readOnly={Boolean(entry?.customerProfileId)}
                  aria-describedby={entry?.customerProfileId ? "v7-sale-profile-note" : undefined}
                  value={formData.customerName}
                  onChange={e =>
                    setFormData({ ...formData, customerName: e.target.value })
                  }
                />
                {entry?.customerProfileId && <p id="v7-sale-profile-note" className="text-sm text-muted-foreground">
                  {text("هذه الفاتورة مرتبطة بملف زبون محفوظ؛ لا يمكن تغيير صاحبها.", "This invoice belongs to a saved customer profile; its owner cannot be changed.")}
                </p>}
              </div>
              <div>
                <Label htmlFor="v7-sale-item">
                  {text("المنتج المسجل", "Recorded item")}
                </Label>
                <Input
                  id="v7-sale-item"
                  readOnly
                  value={formData.item}
                  aria-describedby="v7-sale-locked-note"
                />
              </div>
              <div>
                <Label htmlFor="v7-sale-color">
                  {text("اللون المسجل", "Recorded color")}
                </Label>
                <Input
                  id="v7-sale-color"
                  readOnly
                  value={formData.color}
                  aria-describedby="v7-sale-locked-note"
                />
              </div>
              <div>
                <Label htmlFor="v7-sale-imei">IMEI</Label>
                <Input
                  id="v7-sale-imei"
                  readOnly
                  dir="ltr"
                  value={formData.imei}
                  aria-describedby="v7-sale-locked-note"
                />
              </div>
              <div>
                <Label htmlFor="v7-sale-date">
                  {text("تاريخ البيع", "Sale date")}
                </Label>
                <Input
                  id="v7-sale-date"
                  type="date"
                  dir="ltr"
                  disabled={pending}
                  value={formData.saleDate}
                  onChange={e =>
                    setFormData({ ...formData, saleDate: e.target.value })
                  }
                />
              </div>
              <div>
                <Label htmlFor="v7-sale-iqd">
                  {text("المبلغ المسجل — IQD", "Recorded amount — IQD")}
                </Label>
                <Input
                  id="v7-sale-iqd"
                  readOnly
                  dir="ltr"
                  value={formData.priceDinar.toLocaleString("en-US")}
                  aria-describedby="v7-sale-locked-note"
                />
              </div>
              <div>
                <Label htmlFor="v7-sale-usd">
                  {text("المبلغ المسجل — USD", "Recorded amount — USD")}
                </Label>
                <Input
                  id="v7-sale-usd"
                  readOnly
                  dir="ltr"
                  value={formData.priceUSD.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                  aria-describedby="v7-sale-locked-note"
                />
              </div>
            </div>
            <p className="workspace-v7-note" id="v7-sale-locked-note">
              <LockKeyhole aria-hidden="true" />
              {text(
                "هذه النافذة تحفظ اسم البائع والزبون وتاريخ البيع. بيانات البنود والأسعار للقراءة فقط؛ تعديلها له إجراءه المعتمد، ولا يتغير المبلغ هنا.",
                "This dialog saves seller, customer and sale date. Item details and prices are read-only; they have separate approved actions, and amounts do not change here."
              )}
            </p>
            {error ? (
              <p className="workspace-v7-inline-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter className="workspace-v7-dialog-footer milon-v8-dialog-footer">
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={pending}
            >
              {text("إلغاء", "Cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? (
                <Spinner aria-hidden="true" />
              ) : (
                <Save aria-hidden="true" />
              )}
              {pending
                ? text("جارٍ الحفظ…", "Saving…")
                : text("حفظ التغييرات", "Save changes")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
