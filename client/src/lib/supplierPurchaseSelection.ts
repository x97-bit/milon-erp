type PurchaseCurrency = "USD" | "IQD";

type SupplierSelection = {
  id: string;
  preferredCurrency?: string | null;
};

/** Supplier preference initializes a draft; it never converts an entered price. */
export function selectSupplierForPurchase<T extends {
  supplierId: string;
  purchaseCurrency: PurchaseCurrency;
  priceOriginal: number;
}>(current: T, supplier: SupplierSelection, currencyExplicitlyChosen: boolean): T {
  return {
    ...current,
    supplierId: supplier.id,
    purchaseCurrency: currencyExplicitlyChosen || current.priceOriginal > 0
      ? current.purchaseCurrency
      : supplier.preferredCurrency === "IQD" ? "IQD" : "USD",
  };
}
