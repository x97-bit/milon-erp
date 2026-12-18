/** Preserve stored invoice identifiers; only legacy digit-only numbers need an SN prefix. */
export function formatInvoiceNumber(invoiceNumber: string | number | null | undefined): string {
  const value = String(invoiceNumber ?? "");
  if (value === "") return "SN0001";
  return /^\d+$/.test(value) ? `SN${value.padStart(4, "0")}` : value;
}
