import { and, eq, inArray, ne } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { schema } from "./db";
import { calculateReturnEligibility, requireWholeDinar, type RefundHistory } from "../shared/returnEligibility";
import { loadReturnHistory, validateReturnSettlement } from "./returnFinancialState";

export type WarrantyRefundEvent = { claimId: string; saleItemId: string | null; amount: number };
function conflict(message = "تاريخ استردادات الضمان غير متسق؛ راجع الفاتورة قبل التسوية"): never {
  throw new TRPCError({ code: "CONFLICT", message });
}
/** Call under the SAME locked sale/store-finance transaction as a return,
 * exchange, void or warranty refund. Exposed for the parent return integration.
 * No new ledger: original warranty_claims remain the financial authority. */
export async function loadWarrantyRefundHistory(executor: any, storeId: string, saleId: string, excludingClaimId?: string): Promise<WarrantyRefundEvent[]> {
  const warranties = await executor.select({ id: schema.warranties.id, saleItemId: schema.warranties.saleItemId })
    .from(schema.warranties).where(and(eq(schema.warranties.storeId, storeId), eq(schema.warranties.saleId, saleId))).for("update");
  if (!warranties.length) return [];
  const claims = await executor.select({ id: schema.warrantyClaims.id, warrantyId: schema.warrantyClaims.warrantyId, refundAmount: schema.warrantyClaims.refundAmount })
    .from(schema.warrantyClaims).where(and(eq(schema.warrantyClaims.storeId, storeId),
      inArray(schema.warrantyClaims.warrantyId, warranties.map((w: any) => w.id)),
      inArray(schema.warrantyClaims.status, ["resolved", "closed"]),
      ...(excludingClaimId ? [ne(schema.warrantyClaims.id, excludingClaimId)] : []))).for("update");
  return claims.map((claim: any) => {
    const warranty = warranties.find((w: any) => w.id === claim.warrantyId);
    if (!warranty) return conflict();
    return { claimId: claim.id, saleItemId: warranty.saleItemId || null, amount: requireWholeDinar(claim.refundAmount ?? 0) };
  });
}
/** Keep quantity-based normal returns distinct from money-only warranty refunds.
 * Unallocated legacy invoice warranties conservatively reduce every line cap.
 * This helper also caps the parent's regular return quote/finalization result. */
export function applyWarrantyRefundCap<T extends { maximumRefund: number; invoiceRemaining: number; lineValue?: number }>(eligibility: T, events: WarrantyRefundEvent[], saleItemId?: string | null, history?: Pick<RefundHistory, "exchanges"> & Partial<Pick<RefundHistory, "returns">>): T {
  const total = requireWholeDinar(events.reduce((sum, event) => sum + requireWholeDinar(event.amount), 0));
  const lineage = new Set(saleItemId ? [saleItemId] : []);
  let cursor = saleItemId;
  while (cursor && history) {
    const previous = history.exchanges.find(event => event.newItemId === cursor)?.originalItemId;
    if (!previous) break;
    if (lineage.has(previous)) return conflict("حلقة في أصل بند الضمان المستبدل");
    lineage.add(previous); cursor = previous;
  }
  const line = requireWholeDinar(events.filter(event => !event.saleItemId || !saleItemId || lineage.has(event.saleItemId)).reduce((sum, event) => sum + event.amount, 0));
  const invoiceRemaining = Math.max(0, eligibility.invoiceRemaining - total);
  // Quantity allocations already cap this request. Deduct warranty money from
  // the remaining whole-line balance, not again from every partial quantity.
  const returnedOnLine = history?.returns?.filter(event => event.saleItemId === saleItemId)
    .reduce((sum, event) => sum + requireWholeDinar(event.refundAmountDinar ?? 0), 0) ?? 0;
  const lineRemaining = eligibility.lineValue == null
    ? Math.max(0, eligibility.maximumRefund - line)
    : Math.max(0, requireWholeDinar(eligibility.lineValue) - returnedOnLine - line);
  return { ...eligibility, invoiceRemaining, maximumRefund: Math.min(eligibility.maximumRefund, invoiceRemaining, lineRemaining) };
}
export function calculateWarrantyRefundEligibility(history: RefundHistory, saleItemId: string | null | undefined, events: WarrantyRefundEvent[]) {
  if (saleItemId) {
    const item = history.items.find(row => row.id === saleItemId);
    if (!item) return conflict("بند الضمان غير موجود في الفاتورة");
    const remainingQuantity = (item.quantity ?? 1) - (item.returnedQuantity ?? 0);
    if (remainingQuantity <= 0) return conflict("أعيد بند الضمان سابقاً بالكامل");
    return applyWarrantyRefundCap(calculateReturnEligibility(history, item.id, remainingQuantity), events, item.id, history);
  }
  // Legacy whole-invoice warranties: validate every still-active line through
  // the shared calculator, never infer a larger value from gross item prices.
  const exchanged = new Set(history.exchanges.map(row => row.originalItemId));
  const active = history.items.filter(row => !exchanged.has(row.id) && row.status !== "returned" && row.status !== "voided" && (row.quantity ?? 1) > (row.returnedQuantity ?? 0));
  if (!active.length) return conflict("لا يوجد بند مؤهل للاسترداد في الفاتورة");
  const values = active.map(row => calculateReturnEligibility(history, row.id, (row.quantity ?? 1) - (row.returnedQuantity ?? 0)));
  return applyWarrantyRefundCap({ maximumRefund: requireWholeDinar(values.reduce((sum, row) => sum + row.maximumRefund, 0)), invoiceRemaining: values[0].invoiceRemaining }, events);
}
export async function loadWarrantyRefundEligibility(executor: any, storeId: string, warranty: { saleId: string; saleItemId?: string | null }, claimId: string) {
  const [sale] = await executor.select().from(schema.sales).where(and(eq(schema.sales.id, warranty.saleId), eq(schema.sales.storeId, storeId))).limit(1).for("update");
  if (!sale || sale.status !== "posted" || sale.saleType !== "cash") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "استرداد الضمان متاح لبيعة مباشرة معتمدة فقط؛ استخدم مرتجع البيع لتسوية الدين أو الأقساط أو التوصيل" });
  }
  try {
    const history = await loadReturnHistory(executor, sale, storeId);
    const events = await loadWarrantyRefundHistory(executor, storeId, sale.id, claimId);
    // Require evidenced collections; warranty payouts are deducted by the cap
    // below, not fabricated as normal return quantities or duplicate receipts.
    const beforeWarranty = calculateWarrantyRefundEligibility(history, warranty.saleItemId, []);
    await validateReturnSettlement(executor, sale, storeId, beforeWarranty.invoiceRemaining, history);
    return calculateWarrantyRefundEligibility(history, warranty.saleItemId, events);
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    return conflict(error instanceof Error ? error.message : undefined);
  }
}
