import type { SalesReport } from "./reportsHubDocuments";

const PAGE_SIZE = 500;
const MAX_ROWS = 10_000;
export type SalesExportRequest1218 = { startDate?: string; endDate?: string; exportPage: { offset: number; snapshot?: string; verifyOnly?: boolean } };
type FetchPage = (input: SalesExportRequest1218) => Promise<SalesReport>;

function fail(reason: string): never { throw new Error(`SALES_EXPORT_${reason}`); }
function aggregates(data: SalesReport) {
  return JSON.stringify({ range: data.range, summary: data.summary, bySeller: data.bySeller, topItems: data.topItems });
}

/** Recheck after rendering too: no success or saved file if data changed while
 * PDF canvases/Excel workbook were being prepared. No detail rows are fetched.
 */
export async function verifySalesExport1218(data: SalesReport, range: { startDate?: string; endDate?: string }, fetchPage: FetchPage): Promise<void> {
  const meta = data.exportPage;
  if (!meta || data.truncated || data.rows.length !== meta.rowCount) fail("INCOMPLETE");
  const verified = await fetchPage({ startDate: range.startDate, endDate: range.endDate, exportPage: { offset: 0, snapshot: meta.snapshot, verifyOnly: true } });
  const final = verified.exportPage;
  if (!final?.verified || final.snapshot !== meta.snapshot || final.rowCount !== meta.rowCount || final.offset !== 0 || final.pageSize !== PAGE_SIZE || final.nextOffset !== null || verified.truncated || verified.rows.length || aggregates(verified) !== aggregates(data)) fail("CHANGED");
}

/** Fresh RPC calls only, at most 20 detail pages + a final verification request.
 * The cached 1,000-row screen response is never used as export data. A partial
 * result is never returned, including on network/permission/render failures.
 */
export async function collectSalesExport1218(
  range: { startDate?: string; endDate?: string },
  fetchPage: FetchPage,
): Promise<SalesReport> {
  const rows: SalesReport["rows"] = [];
  const ids = new Set<string>();
  let first: SalesReport | undefined;
  let snapshot: string | undefined;
  let total = 0;
  let offset = 0;
  const selected = { startDate: range.startDate, endDate: range.endDate };
  for (let pageNumber = 0; pageNumber < MAX_ROWS / PAGE_SIZE; pageNumber += 1) {
    const page = await fetchPage({ ...selected, exportPage: { offset, ...(snapshot ? { snapshot } : {}) } });
    const meta = page.exportPage;
    if (!meta || meta.verified || meta.offset !== offset || meta.pageSize !== PAGE_SIZE || !/^[a-f0-9]{64}$/.test(meta.snapshot)) fail("INVALID_PAGE");
    if (!Number.isSafeInteger(meta.rowCount) || meta.rowCount < 0 || meta.rowCount > MAX_ROWS) fail("TOO_LARGE");
    if (page.range.startDate !== (selected.startDate ?? null) || page.range.endDate !== (selected.endDate ?? null)) fail("RANGE_CHANGED");
    if (!first) { first = page; snapshot = meta.snapshot; total = meta.rowCount; }
    if (meta.snapshot !== snapshot || meta.rowCount !== total || page.summary.salesCount !== total || aggregates(page) !== aggregates(first)) fail("CHANGED");
    const expectedLength = Math.min(PAGE_SIZE, Math.max(0, total - offset));
    const nextOffset = offset + expectedLength < total ? offset + PAGE_SIZE : null;
    if (!Array.isArray(page.rows) || page.rows.length !== expectedLength || meta.nextOffset !== nextOffset || page.truncated !== (nextOffset !== null)) fail("INCOMPLETE");
    for (const row of page.rows) {
      if (!row.id || ids.has(row.id)) fail("DUPLICATE_ROW");
      ids.add(row.id); rows.push(row);
    }
    if (nextOffset === null) {
      const complete = { ...first, rows, truncated: false };
      await verifySalesExport1218(complete, selected, fetchPage);
      return { ...complete, exportPage: { ...meta, verified: true } };
    }
    offset = nextOffset;
  }
  return fail("TOO_LARGE");
}
