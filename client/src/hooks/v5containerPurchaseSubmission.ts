import type * as React from "react";
import { savePurchasesInOrder } from "@/lib/orderedPurchaseSave";
import { computePaymentSplit } from "@shared/purchasePayment";
import type { buildPaymentPayload, validatePurchasePayment, PurchasePaymentValue } from "@/components/purchases/PurchasePaymentSection";
import { toast } from "sonner";
import { useDisplayCopy } from "@/lib/displayCopy";
import type { trpc } from "@/lib/trpc";

type BulkItem = { id: string; color: string; imei: string };
type Draft = { supplierId: string; purchaseDate: string; productType: "phone" | "accessory" | "spare_part" | "other"; name: string; model: string; color: string; imei: string; storage: string; quantity: number; purchaseCurrency: "USD" | "IQD"; priceOriginal: number; salePriceDinar: number; imageUrl: string; notes: string; destination: "inventory" | "maintenance" };
type Input = {
  bankEnabled?: boolean;
  stockGrantRef: React.MutableRefObject<{ purchases: boolean }>;
  purchaseBusy: boolean; purchaseInFlight: React.MutableRefObject<boolean>;
  bulkInFlight: React.MutableRefObject<boolean>; bulkReviewRequired: boolean;
  isLoading: boolean; hasPrimaryError: boolean;
  purchaseOperationKey: React.MutableRefObject<string | null>;
  formData: Draft; paymentTerms: PurchasePaymentValue; enhancedBulkMode: boolean;
  bulkItems: BulkItem[]; language: string; text: (ar: string, en: string) => string;
  createPurchase: Pick<ReturnType<typeof trpc.supplierPurchases.create.useMutation>, "mutate" | "mutateAsync">;
  buildPaymentPayload: typeof buildPaymentPayload; validatePurchasePayment: typeof validatePurchasePayment;
  setPurchaseSaveError: (value: string) => void; setBulkPending: (value: boolean) => void;
  setBulkReviewRequired: (value: boolean) => void;
  setBulkItems: React.Dispatch<React.SetStateAction<BulkItem[]>>;
  resetForm: () => void; refetchPurchases: () => unknown; refetchSuppliers: () => unknown;
};
/** Owns ordered submission and partial confirmation, never the page's query or draft lifetime. */
export function useV5containerPurchaseSubmission(input: Input) {
  const uiCopy = useDisplayCopy();
  const { stockGrantRef, purchaseBusy, purchaseInFlight, bulkInFlight, bulkReviewRequired,
    isLoading, hasPrimaryError, purchaseOperationKey, formData, paymentTerms,
    enhancedBulkMode, bulkItems, language, text, createPurchase, setPurchaseSaveError,
    setBulkPending, setBulkReviewRequired, setBulkItems, resetForm,
    refetchPurchases, refetchSuppliers, buildPaymentPayload, validatePurchasePayment } = input;
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockGrantRef.current.purchases || purchaseBusy || purchaseInFlight.current || bulkInFlight.current || bulkReviewRequired || isLoading || hasPrimaryError) return;
    setPurchaseSaveError("");
    if (!formData.supplierId) {
      toast.error(text("يرجى اختيار المورد", "Please select a supplier"));
      return;
    }
    if (formData.priceOriginal <= 0) {
      toast.error(text("يرجى إدخال السعر", "Please enter the price"));
      return;
    }

    // Payment terms (shared rules with the server). Bulk phones are saved one unit at a time.
    const isBulkSave = formData.productType === "phone" && enhancedBulkMode && bulkItems.length > 0;
    const unitCount = formData.productType === "phone" ? 1 : formData.quantity;
    const paymentProblem = validatePurchasePayment({
      value: paymentTerms,
      total: formData.priceOriginal * unitCount,
      currency: formData.purchaseCurrency,
      purchaseDate: formData.purchaseDate,
      allowBankTransfer: true,
      bankSelectionEnabled: input.bankEnabled,
      lang: language === "en" ? "en" : "ar",
    });
    if (paymentProblem || (isBulkSave && paymentTerms.method === "partial")) {
      const message = paymentProblem || text("الدفع الجزئي غير متاح مع الإضافة المتعددة؛ اختر نقد أو آجل", "Partial payment is not available for multi-unit entry; choose cash or credit");
      setPurchaseSaveError(message);
      toast.error(message);
      return;
    }
    const paymentSplit = computePaymentSplit({
      total: formData.priceOriginal * unitCount,
      currency: formData.purchaseCurrency,
      method: paymentTerms.method,
      paidAmount: paymentTerms.paidAmount === "" ? undefined : Number(paymentTerms.paidAmount),
    });
    const paymentPayload = paymentSplit.ok ? buildPaymentPayload(paymentTerms, paymentSplit, true,input.bankEnabled) : undefined;
    // Determine the product name
    const productName =
      formData.productType === "phone"
        ? formData.model || formData.name || "Phone"
        : formData.name;

    if (!productName) {
      toast.error(
        text("يرجى إدخال اسم المنتج", "Please enter the product name")
      );
      return;
    }

    if (formData.productType === "phone") {
      // Phone mode - supports bulk IMEI/color entries
      if (enhancedBulkMode && bulkItems.length > 0) {
        const validItems = bulkItems.filter(i => i.color && i.imei);
        if (validItems.length === 0) {
          toast.error(
            text("يرجى إدخال بيانات القطع", "Please enter the item details")
          );
          return;
        }
        bulkInFlight.current = true;
        setBulkPending(true);
        const confirmedIds = new Set<string>();
        try {
          // Ordered requests; stop at the first unconfirmed result. No blind retry.
          await savePurchasesInOrder(validItems, async item => {
            return createPurchase.mutateAsync({
            requestId: crypto.randomUUID(),
            supplierId: formData.supplierId,
            purchaseDate: formData.purchaseDate,
            name: productName,
            productType: "phone",
            model: formData.model,
            color: item.color,
            imei: item.imei,
            storage: formData.storage,
            quantity: 1,
            purchaseCurrency: formData.purchaseCurrency,
            priceOriginal: formData.priceOriginal,
            salePriceDinar: formData.salePriceDinar || undefined,
            imageUrl: formData.imageUrl || undefined,
            notes: formData.notes,
            destination: formData.destination,
            payment: paymentPayload,
          });
          }, id => { confirmedIds.add(id); });
          toast.success(text(uiCopy`تم تأكيد إضافة ${confirmedIds.size} قطعة`, `Confirmed ${confirmedIds.size} items`));
          resetForm();
        } catch (error) {
          setBulkItems(current => current.filter(item => !confirmedIds.has(item.id)));
          setBulkReviewRequired(true);
          setPurchaseSaveError(text(
            uiCopy`تأكد حفظ ${confirmedIds.size} قطعة. توقفت الإضافة عند بند لم تتأكد نتيجته؛ راجع سجل المشتريات قبل إعادة إدخاله. بقيت البنود غير المؤكدة في المسودة.`,
            `${confirmedIds.size} items were confirmed. Adding stopped at an unconfirmed result; review the purchase register before entering it again. Unconfirmed rows remain in the draft.`
          ));
        } finally {
          bulkInFlight.current = false;
          setBulkPending(false);
          void refetchPurchases();
          void refetchSuppliers();
        }
      } else {
        // Single phone
        if (!formData.imei) {
          toast.error(text("يرجى إدخال IMEI", "Please enter the IMEI"));
          return;
        }
        purchaseOperationKey.current ??= crypto.randomUUID();
        purchaseInFlight.current = true;
        createPurchase.mutate({
          requestId: purchaseOperationKey.current,
          supplierId: formData.supplierId,
          purchaseDate: formData.purchaseDate,
          name: productName,
          productType: "phone",
          model: formData.model,
          color: formData.color,
          imei: formData.imei,
          storage: formData.storage,
          quantity: 1,
          purchaseCurrency: formData.purchaseCurrency,
          priceOriginal: formData.priceOriginal,
          salePriceDinar: formData.salePriceDinar || undefined,
          imageUrl: formData.imageUrl || undefined,
          notes: formData.notes,
          destination: formData.destination,
          payment: paymentPayload,
        });
      }
    } else {
      // Non-phone: accessory, spare_part, other - quantity based
      if (formData.quantity <= 0) {
        toast.error(text("يرجى إدخال الكمية", "Please enter the quantity"));
        return;
      }
      purchaseOperationKey.current ??= crypto.randomUUID();
      purchaseInFlight.current = true;
      createPurchase.mutate({
        requestId: purchaseOperationKey.current,
        supplierId: formData.supplierId,
        purchaseDate: formData.purchaseDate,
        name: productName,
        productType: formData.productType,
        model: "",
        color: formData.color || "",
        imei: "",
        storage: "",
        quantity: formData.quantity,
        purchaseCurrency: formData.purchaseCurrency,
        priceOriginal: formData.priceOriginal,
        salePriceDinar: formData.salePriceDinar || undefined,
        imageUrl: formData.imageUrl || undefined,
        notes: formData.notes,
        destination: formData.destination,
        payment: paymentPayload,
      });
    }
  };

  return { handleSubmit };
}
