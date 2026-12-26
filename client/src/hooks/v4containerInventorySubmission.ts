import { useRef } from "react";
import type * as React from "react";
import type { InventoryItem, NewInventoryItem } from "@/types/inventory";
import type { ProductType } from "@/types/sales";
import type { useInventoryStore } from "@/hooks/useInventoryStore";
import { useDisplayCopy } from "@/lib/displayCopy";
import { toast } from "sonner";

export type V4containerInventoryDraft = NewInventoryItem & { quantity: number };
type Store = ReturnType<typeof useInventoryStore>;
type Input = Pick<Store, "addItems" | "addItem" | "updateItem" | "updateItemWithSync"> & { canManageInventory: boolean; formData: V4containerInventoryDraft; editingItem: InventoryItem | null; imeiList: string[]; colorList: string[]; resetForm: () => void };
/** One confirmed write clears the draft; a rejected write leaves all fields intact. */
export function useV4containerInventorySubmission({ canManageInventory, formData, editingItem, imeiList, colorList, addItems, addItem, updateItem, updateItemWithSync, resetForm }: Input) {
  const uiCopy = useDisplayCopy();
  const inFlight = useRef(false);
  const submitDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageInventory) return;

    if (!formData.supplierId) {
      toast.error(uiCopy("يرجى اختيار المورد"));
      return;
    }

    try {
      if (formData.productType === "phone") {
        const combinedModel = formData.model || "";
        if (!combinedModel.trim()) {
          toast.error(uiCopy("يرجى اختيار الموديل"));
          return;
        }

        if (editingItem) {
          if (!(formData.imei || "").trim()) {
            toast.error(uiCopy("IMEI مطلوب"));
            return;
          }
          const updateData = {
            supplierId: formData.supplierId,
            supplierName: formData.supplierName,
            model: combinedModel,
            productType: formData.productType as ProductType,
            color: formData.color,
            imei: formData.imei,
            storage: formData.storage,
            imageUrl: formData.imageUrl,
            salePriceDinar: formData.salePriceDinar || 0,
          };
          if (editingItem.status === "sold") {
            await updateItemWithSync(editingItem.id, updateData);
            toast.success(uiCopy("تم تحديث الجهاز والفاتورة المرتبطة"));
          } else {
            await updateItem(editingItem.id, updateData);
            toast.success(uiCopy("تم تحديث العنصر"));
          }
          resetForm();
          return;
        }

        const validImeis = imeiList.filter(imei => imei.trim() !== "");
        if (validImeis.length === 0) {
          toast.error(uiCopy("يرجى إدخال IMEI واحد على الأقل"));
          return;
        }
        if (new Set(validImeis).size !== validImeis.length) {
          toast.error(uiCopy("يوجد IMEI مكرر في القائمة"));
          return;
        }

        // The page is only a convenience check; the transactional server batch is authoritative.
        await addItems(
          validImeis.map(imei => {
            const originalIndex = imeiList.findIndex(value => value === imei);
            return {
              name: combinedModel || "Phone",
              productType: "phone",
              supplierId: formData.supplierId,
              supplierName: formData.supplierName,
              model: combinedModel,
              storage: formData.storage,
              color: colorList[originalIndex] || formData.color || "",
              imei: imei.trim(),
              imageUrl: formData.imageUrl,
            };
          })
        );
        toast.success(uiCopy`تم إضافة ${validImeis.length} جهاز`);
      } else {
        if (!formData.name.trim()) {
          toast.error(uiCopy("يرجى إدخال اسم المنتج"));
          return;
        }
        if (!editingItem && formData.quantity <= 0) {
          toast.error(uiCopy("يرجى إدخال الكمية"));
          return;
        }

        if (editingItem) {
          // Quantity is read-only here; stock changes go through a stock count.
          await updateItem(editingItem.id, {
            name: formData.name,
            productType: formData.productType as ProductType,
            supplierId: formData.supplierId,
            color: formData.color,
            minQuantity: formData.minQuantity,
            imageUrl: formData.imageUrl,
            salePriceDinar: formData.salePriceDinar || 0,
          });
          toast.success(uiCopy("تم تحديث العنصر"));
          resetForm();
          return;
        }

        await addItem({
          name: formData.name,
          productType: formData.productType as ProductType,
          supplierId: formData.supplierId,
          supplierName: formData.supplierName,
          model: formData.name,
          color: formData.color,
          quantity: formData.quantity,
          minQuantity: formData.minQuantity,
          imageUrl: formData.imageUrl,
          salePriceDinar: formData.salePriceDinar || 0,
        });
        toast.success(uiCopy("تم إضافة العنصر"));
      }
      resetForm();
    } catch (error) {
      // Keep the modal and all user input intact so the operator can correct the server-reported issue.
      toast.error(
        error instanceof Error ? error.message : uiCopy("تعذر حفظ عنصر المخزون")
      );
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    try { await submitDraft(event); } finally { inFlight.current = false; }
  };
  return { handleSubmit };
}
