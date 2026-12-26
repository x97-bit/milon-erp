export function v4statementFixture<T extends { entries: any[] }>(value: T, supplier?: any) {
  const entries = value.entries.map(row => ({ currency: "IQD", ...row }));
  const totalsByCurrency = (value as any).totalsByCurrency ?? { IQD: { opening: 0, closing: 0, current: 0 }, USD: { opening: 0, closing: 0, current: 0 } };
  const zero = { increases: 0, decreases: 0, entryCount: 0, purchaseQuantity: 0, purchases: 0, payments: 0, reversals: 0, purchaseCount: 0, paymentCount: 0, netCorrections: 0 };
  const periodTotalsByCurrency = { IQD: { ...zero }, USD: { ...zero } };
  for (const row of entries) {
    const c = row.currency === "USD" ? "USD" : "IQD", sum = periodTotalsByCurrency[c];
    sum.entryCount++; sum.increases += row.debit ?? 0; sum.decreases += row.credit ?? 0;
    if (row.type === "purchase") { sum.purchaseCount++; sum.purchases += row.debit ?? 0; sum.purchaseQuantity += row.quantity ?? 0; }
    if (row.type === "payment") { sum.paymentCount++; sum.payments += row.credit ?? 0; }
  }
  return { ...value, entries, totalsByCurrency, periodTotalsByCurrency, paging: { page: 0, nextPage: null, incomplete: false, pageSize: 200 }, ...(supplier ? { supplier } : {}) };
}
