import { buildPurchasesDocument, buildReturnsDocument, buildSalesDocument, buildStockDocument, type DocumentContext, type PurchasesReport, type ReturnsReport, type SalesReport, type StockReport, type ReportKey } from "./reportsHubDocuments";
import { collectCompleteReport, verifyCompleteReport } from "./reportsCompleteExport";
import { collectSalesExport1218, verifySalesExport1218, type SalesExportRequest1218 } from "./reportsSalesExport1218";
import type { ReportDocument } from "./reportsHubExports";

export type ReportExportRange = { startDate?: string; endDate?: string };
export type ReportExportStockScope = ReportExportRange & { productType?: "phone" | "accessory" | "spare_part" | "other"; source?: "manual" | "regular" };
type CompleteRequest<S> = S & { completeExport: { snapshot?: string } };
export type ReportExportReaders = {
  sales: (request: SalesExportRequest1218) => Promise<SalesReport>;
  purchases: (request: CompleteRequest<ReportExportRange>) => Promise<PurchasesReport>;
  returns: (request: CompleteRequest<ReportExportRange>) => Promise<ReturnsReport>;
  stock: (request: CompleteRequest<ReportExportStockScope>) => Promise<StockReport>;
};
function count(rows: unknown[], expected: number) {
  if (!Number.isSafeInteger(expected) || expected < 0 || expected > 10_000 || rows.length !== expected) throw new Error("REPORT_EXPORT_SOURCE_ROWS_INCOMPLETE");
}
/** One fresh source assembly for both real exporters. Screen slices never enter
 * this function. Source counts, not snapshot strings alone, prove completeness.
 */
export async function assembleReportExport(key: ReportKey, range: ReportExportRange, stockScope: ReportExportStockScope, ctx: DocumentContext, readers: ReportExportReaders, guard: () => void): Promise<{ document: ReportDocument; beforeDownload: () => Promise<void> }> {
  guard();
  if (key === "sales") {
    const read = async (request: SalesExportRequest1218) => { guard(); const result = await readers.sales(request); guard(); return result; };
    const data = await collectSalesExport1218(range, read);
    return { document: buildSalesDocument(data, ctx), beforeDownload: async () => { guard(); await verifySalesExport1218(data, range, read); guard(); } };
  }
  if (key === "purchases") {
    const data = await collectCompleteReport(range, readers.purchases, guard);
    count(data.rows, data.summary.purchasesCount);
    if (data.summary.correctionCount !== undefined) count(data.corrections, data.summary.correctionCount);
    return { document: buildPurchasesDocument(data, ctx), beforeDownload: () => verifyCompleteReport(data, range, readers.purchases, guard) };
  }
  if (key === "returns") {
    const data = await collectCompleteReport(range, readers.returns, guard);
    count(data.returns, data.summary.returnsCount); count(data.exchanges, data.summary.exchangesCount);
    return { document: buildReturnsDocument(data, ctx), beforeDownload: () => verifyCompleteReport(data, range, readers.returns, guard) };
  }
  const data = await collectCompleteReport(stockScope, readers.stock, guard);
  count(data.items, data.summary.itemsCount); count(data.slowItems, data.summary.slowCount); count(data.counts, data.summary.countsCount);
  return { document: buildStockDocument(data, ctx), beforeDownload: () => verifyCompleteReport(data, stockScope, readers.stock, guard) };
}

/** Monotonic revision prevents an A → B → A filter change from reviving an
 * in-flight export. Identity remains a local hint; server permissions still apply.
 */
export class ReportExportScopeRevision {
  private key: string | undefined;
  private revision = 0;
  update(key: string) { if (key !== this.key) { this.key = key; this.revision += 1; } return this.revision; }
  assert(revision: number) { if (revision !== this.revision) throw new Error("REPORT_EXPORT_FILTER_CHANGED"); }
}
