/** IQD only: operational ledgers store whole dinars. Never round unsupported USD. */
export type RefundLine = { id: string; priceDinar?: number | null; priceUSD?: number | null; quantity?: number; returnedQuantity?: number; status?: string };
export type RefundExchange = { originalItemId: string; newItemId?: string | null; priceDifferenceDinar?: number | null; priceDifferenceUSD?: number | null };
export type RefundEvent = { saleItemId: string; quantity?: number; refundAmountDinar?: number | null; refundAmountUSD?: number | null };
export type RefundHistory = {
  totalPriceDinar?: number | null; totalPriceUSD?: number | null; discountAmount?: number | null;
  items: RefundLine[]; exchanges: RefundExchange[]; returns: RefundEvent[];
};
export function requireWholeDinar(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("سجل مالي غير متسق؛ تعذرت التسوية بأمان");
  return value;
}
function sum(values: number[]): number { return requireWholeDinar(values.reduce((a, b) => a + b, 0)); }
function signed(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new Error("فرق استبدال سابق غير صالح");
  return value;
}
function noUsd(value: unknown) { if (value != null && value !== 0) throw new Error("تسوية الدولار غير مدعومة"); }
/** Reconstruct roots once, then carry their NET value through each exchange.
 * Reallocating the discount over today's gross replacement lines moves value
 * between unrelated items and permits a second refund of the same discount.
 */
export function calculateReturnEligibility(history: RefundHistory, itemId: string, quantity: number) {
  const total = requireWholeDinar(history.totalPriceDinar);
  noUsd(history.totalPriceUSD);
  const items = new Map(history.items.map(row => [row.id, row]));
  if (items.size !== history.items.length || !items.has(itemId)) throw new Error("أصناف الفاتورة غير متسقة");
  const outgoing = new Map<string, RefundExchange>();
  const incoming = new Set<string>();
  let exchangeTotal = 0;
  for (const event of history.exchanges) {
    noUsd(event.priceDifferenceUSD);
    const delta = signed(event.priceDifferenceDinar ?? 0);
    if (!event.newItemId || !items.has(event.originalItemId) || !items.has(event.newItemId) || outgoing.has(event.originalItemId) || incoming.has(event.newItemId)) throw new Error("سجل الاستبدالات غير مكتمل أو مكرر");
    outgoing.set(event.originalItemId, event); incoming.add(event.newItemId);
    exchangeTotal += delta;
    if (!Number.isSafeInteger(exchangeTotal)) throw new Error("فرق الاستبدالات يتجاوز الحد المالي");
  }
  const roots = history.items.filter(row => !incoming.has(row.id)).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const gross = (row: RefundLine) => {
    // Historical line snapshots may carry a display-only USD price alongside
    // a fully evidenced IQD charge. Only financial USD events are unsupported.
    const count = requireWholeDinar(row.quantity ?? 1);
    if (!count) throw new Error("كمية الصنف غير صالحة");
    return requireWholeDinar(requireWholeDinar(row.priceDinar ?? 0) * count);
  };
  const grossTotal = sum(roots.map(gross));
  // Legacy exchanges mutate totalPriceDinar; corrected immutable invoices may
  // retain the original value. A persisted discount disambiguates the two.
  const discount = history.discountAmount == null ? null : requireWholeDinar(history.discountAmount);
  const originalNet = discount == null ? requireWholeDinar(total - exchangeTotal) : requireWholeDinar(grossTotal - discount);
  const currentNet = requireWholeDinar(originalNet + exchangeTotal);
  if (originalNet > grossTotal || (total !== originalNet && total !== currentNet)) throw new Error("إجمالي الفاتورة لا يطابق تاريخ الاستبدال والخصم");
  const values = new Map<string, number>();
  const quantities = new Map<string, number>();
  let before = 0;
  const roundedNet = (position: number) => grossTotal === 0 ? 0 : Number((BigInt(position) * BigInt(originalNet) * 2n + BigInt(grossTotal)) / (BigInt(grossTotal) * 2n));
  for (const root of roots) {
    const rootGross = gross(root);
    values.set(root.id, roundedNet(before + rootGross) - roundedNet(before));
    quantities.set(root.id, root.quantity ?? 1);
    before += rootGross;
  }
  const pending = new Map(outgoing);
  while (pending.size) {
    let advanced = false;
    for (const [id, event] of pending) {
      if (!values.has(id)) continue;
      const source = items.get(id)!;
      const target = items.get(event.newItemId!)!;
      if ((source.quantity ?? 1) !== 1 || (target.quantity ?? 1) !== 1 || history.returns.some(r => r.saleItemId === id)) throw new Error("الاستبدال السابق يتعارض مع الكميات أو المرتجعات");
      gross(target);
      values.set(target.id, requireWholeDinar(values.get(id)! + signed(event.priceDifferenceDinar ?? 0)));
      quantities.set(target.id, 1); pending.delete(id); advanced = true;
    }
    if (!advanced) throw new Error("حلقة أو بيانات ناقصة في تاريخ الاستبدال");
  }
  const refunds = new Map<string, number>();
  const returned = new Map<string, number>();
  for (const event of history.returns) {
    noUsd(event.refundAmountUSD);
    if (!items.has(event.saleItemId) || outgoing.has(event.saleItemId)) throw new Error("مرتجع سابق لا يطابق أصناف الفاتورة");
    const count = requireWholeDinar(event.quantity ?? 1);
    if (!count) throw new Error("كمية مرتجع سابقة غير صالحة");
    refunds.set(event.saleItemId, sum([refunds.get(event.saleItemId) ?? 0, requireWholeDinar(event.refundAmountDinar ?? 0)]));
    returned.set(event.saleItemId, sum([returned.get(event.saleItemId) ?? 0, count]));
  }
  const item = items.get(itemId)!;
  const count = quantities.get(itemId);
  if (!count || outgoing.has(itemId) || item.status === "returned" || item.status === "voided") throw new Error("الصنف غير قابل للإرجاع أو الاستبدال");
  const previousQuantity = returned.get(itemId) ?? 0;
  // An unexplained returned_quantity cannot safely imply a financial refund.
  if ((item.returnedQuantity ?? 0) !== previousQuantity || previousQuantity > count) throw new Error("كمية المرتجعات لا تطابق تاريخها المالي");
  if (!Number.isSafeInteger(quantity) || quantity <= 0 || previousQuantity + quantity > count) throw new Error("كمية المرتجع تتجاوز الكمية المتبقية");
  const lineValue = values.get(itemId)!;
  const roundedUnit = (units: number) => Number((BigInt(units) * BigInt(lineValue) * 2n + BigInt(count)) / (BigInt(count) * 2n));
  const allocation = roundedUnit(previousQuantity + quantity) - roundedUnit(previousQuantity);
  const refunded = sum([...refunds.values()]);
  const invoiceRemaining = Math.max(0, currentNet - refunded);
  const maximumRefund = Math.min(allocation, Math.max(0, lineValue - (refunds.get(itemId) ?? 0)), invoiceRemaining);
  return { maximumRefund, invoiceRemaining, currentNet, originalNet, refunded, lineValue, returnedQuantity: previousQuantity, activeItemIds: [...items.keys()].filter(id => !outgoing.has(id)) };
}
