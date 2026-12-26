type Complete = {
  range: { startDate: string | null; endDate: string | null };
  completeExport?: { snapshot: string; maxRowsPerSource: number };
  truncated: boolean;
  itemsTruncated?: boolean; maintenanceTruncated?: boolean; slowTruncated?: boolean;
  returnsTruncated?: boolean; exchangesTruncated?: boolean;
  productType?: string; source?: string;
};
type Scope = { startDate?: string; endDate?: string; productType?: string; source?: string };
function requireComplete(data: Complete, scope: Scope) {
  if (data.truncated !== false || data.itemsTruncated || data.maintenanceTruncated || data.slowTruncated || data.returnsTruncated || data.exchangesTruncated || !data.completeExport || !/^[a-f0-9]{64}$/.test(data.completeExport.snapshot) || data.completeExport.maxRowsPerSource !== 10_000) throw new Error("REPORT_EXPORT_INCOMPLETE");
  if (!data.range || data.range.startDate !== (scope.startDate ?? null) || data.range.endDate !== (scope.endDate ?? null)) throw new Error("REPORT_EXPORT_RANGE_CHANGED");
  // Stock echoes both filters, including the explicit all-source defaults.
  if (("productType" in data && data.productType !== (scope.productType ?? "all")) || ("source" in data && data.source !== (scope.source ?? "all"))) throw new Error("REPORT_EXPORT_FILTER_CHANGED");
}
/** Fresh, bounded server snapshot; never export a cached/truncated screen response.
 * The optional guard runs on both sides of every await (cancel/session/filter changes).
 */
export async function collectCompleteReport<T extends Complete, S extends Scope>(scope: S, fetchReport: (input: S & { completeExport: { snapshot?: string } }) => Promise<T>, guard: () => void = () => {}) {
  guard();
  const data = await fetchReport({ ...scope, completeExport: {} });
  guard(); requireComplete(data, scope);
  return data;
}
/** Called immediately before download, after workbook/PDF rendering. */
export async function verifyCompleteReport<T extends Complete, S extends Scope>(data: T, scope: S, fetchReport: (input: S & { completeExport: { snapshot?: string } }) => Promise<T>, guard: () => void = () => {}) {
  guard(); requireComplete(data, scope);
  const current = await fetchReport({ ...scope, completeExport: { snapshot: data.completeExport!.snapshot } });
  guard(); requireComplete(current, scope);
  if (JSON.stringify(current) !== JSON.stringify(data)) throw new Error("REPORT_EXPORT_CHANGED");
}
