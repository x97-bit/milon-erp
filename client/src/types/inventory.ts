/*
 * DESIGN: Milon - Apple-Inspired Elegant Theme
 * Types for Suppliers and Inventory Management
 * Supports all product types: phone, accessory, spare_part, other
 */

import type { ProductType } from "./sales";

export interface Supplier {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  notes?: string;
  preferredCurrency?: "USD" | "IQD";
  createdAt: string;
}

export interface InventoryItem {
  id: string;
  productType?: ProductType; // phone, accessory, spare_part, other
  name: string; // Product name (display name)
  supplierId?: string;
  supplierName?: string;
  model?: string; // For phones: combined model name
  modelNumber?: string; // e.g. "13", "14", "15"
  modelType?: string; // e.g. "Pro", "Pro Max", "Plus"
  storage?: string; // e.g. "128GB", "256GB", "512GB" (phones only)
  color?: string;
  imei?: string; // Only for phones
  quantity?: number; // phones=1, others can be >1
  reservedQuantity?: number; // stock reserved for approved maintenance work
  minQuantity?: number; // Low stock threshold
  purchasePriceDinar?: number;
  purchasePriceUSD?: number;
  salePriceDinar?: number; // Preset sale price
  salePriceUSD?: number;
  totalCostDinar?: number; // Total cost including maintenance
  imageUrl?: string;
  barcode?: string;
  sku?: string;
  category?: string;
  status: 'in_stock' | 'sold' | 'reserved';
  itemStatus?: string; // Source operational state (for example in_maintenance).
  saleId?: string; // Reference to sale entry when sold
  purchaseDate?: string;
  notes?: string;
  createdAt: string;
}

export type NewSupplier = Omit<Supplier, 'id' | 'createdAt'>;
export type NewInventoryItem = Omit<InventoryItem, 'id' | 'createdAt' | 'status' | 'saleId' | 'reservedQuantity'>;
