/*
 * Milon - Sales Types
 * Type definitions for sales tracking data
 * Supports dual currency: Dinar and USD
 * Supports multi-item sales (bulk sales)
 * Includes warranty information
 * Supports all product types: phone, accessory, spare_part, other
 */

// Product type enum
export type ProductType = "phone" | "accessory" | "spare_part" | "other";

export type SaleType = "cash" | "credit" | "partial" | "installment" | "delivery";

// Individual item in a sale (linked to inventory)
export interface SaleItem {
  expectedCatalogPriceDinar?: number; // Listed price at selection; negotiated price remains independent.
  id?: string; // Database ID for the sale item
  inventoryId: string; // Required - must sell from inventory
  productType?: ProductType; // Type of product
  name: string; // Product name
  model?: string | null; // For backward compat (phones)
  color?: string | null;
  imei?: string | null; // Only for phones
  storage?: string | null; // Only for phones
  quantity?: number; // Phones=1, others can be >1
  returnedQuantity?: number; // Completed returns already consumed from this line
  priceDinar: number; // Total price for this line (unit * qty)
  priceUSD: number;
  status?: string | null; // "sold" | "returned" - tracks item return status
  /** Historical original of a completed exchange; not an ordinary return. Display only. */
  exchangedOut?: boolean;
}

// Warranty period options
export type WarrantyPeriod = 
  | "none"      // No warranty
  | "custom";   // Custom days (user enters number)

// Main sales entry - can contain multiple items
export interface SalesEntry {
  id: string;
  invoiceNumber?: string; // Sequential invoice number (SN0001, SN0002, etc.)
  sellerName: string;
  customerName: string;
  customerPhone?: string;
  /** Trusted saved directory identity chosen explicitly at POS; never inferred from name/phone. */
  customerProfileId?: string;
  /** Explicit guest transaction; never a saved customer record. */
  guest?: boolean;
  // Legacy single-item fields (for backward compatibility)
  item: string;
  color: string;
  imei: string;
  priceDinar: number;
  priceUSD: number;
  // Multi-item support
  items?: SaleItem[];
  saleDate: string; // ISO date string (YYYY-MM-DD)
  createdAt: Date;
  // Warranty information
  warrantyPeriod?: WarrantyPeriod;
  warrantyDays?: number;
  warrantyNotes?: string;
  // Profit tracking
  totalCost?: number;
  profit?: number;
  // Discount info
  subtotalDinar?: number;
  discountType?: "percentage" | "fixed";
  discountValue?: number;
  discountAmount?: number;
  saleType?: SaleType;
  paymentMethod?: "cash" | "electronic";
  paymentReference?: string;
  linkedDebtId?: string;
  /** Original upfront payment on this invoice, not later account collections. */
  paidNowDinar?: number;
  /** Net charge posted by this invoice to debt, excluding later customer-account payments. */
  remainingDinar?: number;
  status?: "posted" | "voided" | string;
  voidReason?: string | null;
  voidedAt?: Date | string | null;
  voidedBy?: string | null;
  voidedByName?: string | null;
}

// Form data for creating/updating sales
export interface SalesFormData {
  bank?: import("@shared/v4bankSelection").BankDocumentSelection;
  requestId?: string;
  customerBalanceVersion?: string;
  sellerName: string;
  customerName: string;
  customerPhone?: string;
  /** Trusted saved directory identity chosen explicitly at POS; never inferred from name/phone. */
  customerProfileId?: string;
  /** Explicit guest transaction; never a saved customer record. */
  guest?: boolean;
  item: string;
  color: string;
  imei: string;
  storage?: string;
  priceDinar: number;
  priceUSD: number;
  items?: SaleItem[];
  saleDate: string;
  warrantyPeriod?: WarrantyPeriod;
  warrantyDays?: number;
  warrantyNotes?: string;
  // Discount info
  subtotalDinar?: number; // Original total before discount
  discountType?: "percentage" | "fixed";
  discountValue?: number; // Percentage or fixed amount
  discountAmount?: number; // Actual discount in Dinar
  // Payment & Sale Type
  paymentMethod?: "cash" | "electronic";
  saleType?: SaleType;
  /** Integer IQD upfront payment for a partial sale only: 0 < paidNow < net. */
  paidNow?: number;
  /** Explicitly chosen existing receivable account for a credit or partial sale. */
  existingDebtId?: string;
  // Installment fields
  installmentMonths?: number;
  installmentDownPayment?: number;
  // Delivery fields
  deliveryCompanyId?: string;
  deliveryFee?: number;
  paymentReference?: string;
}

// Legacy type for backward compatibility
export type LegacySalesFormData = Omit<SalesEntry, "id" | "createdAt" | "items">;

// Helper function to get warranty display text in Arabic
export function getWarrantyDisplayText(period: WarrantyPeriod | undefined, days?: number): string {
  if (!period || period === "none") return "بدون ضمان";
  if (days && days > 0) return `${days} يوم`;
  return "غير محدد";
}

// Helper function to calculate warranty end date
export function calculateWarrantyEndDate(saleDate: string, period: WarrantyPeriod | undefined, days?: number): Date | null {
  if (!period || period === "none" || !days || days <= 0) return null;
  
  const startDate = new Date(saleDate);
  const endDate = new Date(startDate);
  endDate.setDate(endDate.getDate() + days);
  
  return endDate;
}
