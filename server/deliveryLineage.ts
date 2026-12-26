import { TRPCError } from "@trpc/server";
import { isCanonicalBusinessDate } from "../shared/businessDate";

const conflict = (message: string): never => { throw new TRPCError({ code: "CONFLICT", message }); };
const iqd = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 2147483647;

/** Validate source identity, never reconstruct currency or custody from a fee/name. */
export function assertShipmentSource(sale: { saleType: string | null; status: string; deliveryCompanyId: string | null; totalPriceUSD: number | null; totalPriceDinar: number | null }, shipment: { companyId: string; expectedDinar: number }) {
  if (sale.saleType !== "delivery" || sale.status !== "posted" || sale.deliveryCompanyId !== shipment.companyId ||
    sale.totalPriceUSD !== 0 || !iqd(sale.totalPriceDinar) || sale.totalPriceDinar <= 0 || sale.totalPriceDinar !== shipment.expectedDinar)
    conflict("الفاتورة لا تطابق هوية وعملة مطالبة الشحنة؛ راجع المصدر قبل المتابعة");
}

export function assertShipmentCustody(shipment: { expectedDinar: number; collectedDinar: number; settledDinar: number }) {
  if (!iqd(shipment.expectedDinar) || shipment.expectedDinar <= 0 || !iqd(shipment.collectedDinar) || !iqd(shipment.settledDinar) ||
    shipment.settledDinar > shipment.collectedDinar || shipment.collectedDinar > shipment.expectedDinar)
    conflict("عهدة الشحنة غير متطابقة؛ لا تُصحح الأرصدة التاريخية تلقائياً");
}

type ClaimRow = { id: string; deliveryCompanyId: string; transactionType: string; amountDinar: number | null; amountUSD: number | null; transactionDate: string };
/** Original sale remains immutable after any number of explicit carrier transfers. */
export function shipmentTransferClaim(rows: ClaimRow[], source: { companyId: string; expectedDinar: number; saleDate: string; eventDate: string; linkedDeliveryId?: string | null }) {
  const originals = rows.filter(row => row.transactionType === "sale");
  if (originals.length !== 1 || originals[0].amountDinar !== source.expectedDinar || originals[0].amountUSD !== 0 ||
    (source.linkedDeliveryId && originals[0].id !== source.linkedDeliveryId))
    conflict("تعذر إثبات أصل مطالبة التوصيل؛ يلزم تطابق المرجع التاريخي دون تخمين");
  const current = rows.filter(row => row.deliveryCompanyId === source.companyId);
  for (const row of rows) {
    if (!["sale", "return", "void", "adjustment"].includes(row.transactionType) || row.amountUSD !== 0 ||
      typeof row.amountDinar !== "number" || !Number.isInteger(row.amountDinar) || Math.abs(row.amountDinar) > 2147483647 ||
      !isCanonicalBusinessDate(row.transactionDate) || row.transactionDate < source.saleDate || row.transactionDate > source.eventDate)
      conflict("سلسلة مطالبة الشحنة ناقصة أو مؤرخة خارج الحدث؛ طابقها قبل تبديل الناقل");
  }
  const byCarrier = new Map<string, number>();
  for (const row of rows) byCarrier.set(row.deliveryCompanyId, (byCarrier.get(row.deliveryCompanyId) || 0) + row.amountDinar!);
  if ([...byCarrier].some(([id, amount]) => id !== source.companyId && amount !== 0))
    conflict("سلسلة تبديل الناقل غير متوازنة؛ توجد مطالبة تاريخية غير مقفلة");
  const claim = current.reduce((sum, row) => sum + row.amountDinar!, 0);
  if (!iqd(claim) || claim !== source.expectedDinar || claim <= 0)
    conflict("المطالبة غير متاحة كاملة؛ لا يمكن نقل مرتجع أو تحصيل قديم تلقائياً");
  return claim;
}
