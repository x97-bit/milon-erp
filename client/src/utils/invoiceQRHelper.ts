import { formatInvoiceNumber } from "@/lib/invoiceNumber";
/**
 * Helper to build QR data from a sales entry for use in generatePDFHTML calls
 */
import { generateQRDataURL } from "@/components/InvoiceQRCode";
import type { InvoiceQRData } from "@/components/InvoiceQRCode";
import type { SalesEntry } from "@/types/sales";

function formatDateForQR(dateString: string): string {
  if (!dateString) {
    const date = new Date();
    return date.getDate() + "/" + (date.getMonth() + 1) + "/" + date.getFullYear();
  }
  try {
    const date = new Date(dateString);
    return date.getDate() + "/" + (date.getMonth() + 1) + "/" + date.getFullYear();
  } catch {
    return dateString;
  }
}

export async function generateInvoiceQR(entry: SalesEntry, storeName: string): Promise<string> {
  const qrData: InvoiceQRData = {
    invoiceNumber: formatInvoiceNumber(entry.invoiceNumber),
    date: formatDateForQR(entry.saleDate),
    customerName: entry.customerName,
    totalAmount: entry.priceDinar,
    currency: 'IQD',
    storeName: storeName || '',
    sellerName: entry.sellerName,
    itemsCount: entry.items?.length ? entry.items.reduce((sum, item) => item.exchangedOut === true ? sum : sum + (item.quantity || 1), 0) : 1,
  };
  return generateQRDataURL(qrData);
}
