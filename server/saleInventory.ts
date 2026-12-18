export type SaleInventorySnapshot = {
  productType: string | null;
  status: string | null;
  quantity: number | null;
  reservedQuantity: number | null;
};

export type SaleInventoryDecision = {
  isSerialized: boolean;
  availableQuantity: number;
  remainingQuantity: number;
  nextStatus: "in_stock" | "sold";
};

export function calculateSaleInventoryDecision(
  inventory: SaleInventorySnapshot,
  requestedQuantity: number,
): SaleInventoryDecision {
  if (!Number.isInteger(requestedQuantity) || requestedQuantity < 1) {
    throw new Error("كمية البيع يجب أن تكون عدداً صحيحاً أكبر من صفر");
  }
  if (inventory.status !== "in_stock") {
    throw new Error("الصنف لم يعد متاحاً للبيع");
  }

  const stockQuantity = Math.max(0, Number(inventory.quantity || 0));
  const reservedQuantity = Math.max(0, Number(inventory.reservedQuantity || 0));
  const availableQuantity = Math.max(0, stockQuantity - reservedQuantity);
  const isSerialized = inventory.productType === "phone";

  if (isSerialized && requestedQuantity !== 1) {
    throw new Error("الجهاز ذو الرقم التسلسلي يُباع كوحدة واحدة فقط");
  }
  if (requestedQuantity > availableQuantity) {
    throw new Error(`الكمية المتاحة هي ${availableQuantity} فقط`);
  }

  const remainingQuantity = isSerialized ? stockQuantity : stockQuantity - requestedQuantity;
  return {
    isSerialized,
    availableQuantity,
    remainingQuantity,
    nextStatus: isSerialized || remainingQuantity === 0 ? "sold" : "in_stock",
  };
}
