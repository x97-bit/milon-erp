import { TRPCError } from "@trpc/server";
import { SALES_EXPORT_MAX_ROWS_1218, SALES_EXPORT_PAGE_SIZE_1218, requireSalesExportSnapshot1218,
  salesExportPageInput1218, type SalesExportPageInput1218 } from "./reportsSalesExport1218";

type Range = { startDate?: string; endDate?: string };
type Snapshot = { snapshot: string; rowCount: number };
/** No financial results are reused across store, principal, period or source version.
 * Source validation remains mandatory on EVERY request, including verifyOnly.
 * Caller runs the entire operation in its existing repeatable-read transaction
 * after reportsView + salesView checks. A cache miss simply recomputes aggregates.
 */
export class SalesExportAggregateCache {
  private readonly entries = new Map<string, { expires: number; bytes: number; json: string }>();
  private bytes = 0;
  constructor(private readonly now: () => number = Date.now, private readonly ttlMs = 120_000,
    private readonly maxEntries = 8, private readonly maxBytes = 1_048_576) {}
  private key(storeId: string, principalId: string, range: Range, snapshot: string) {
    if (!storeId.trim() || storeId === "default" || !principalId.trim()) throw new Error("SALES_EXPORT_SCOPE_REQUIRED");
    return JSON.stringify([storeId, principalId, range.startDate ?? null, range.endDate ?? null, snapshot]);
  }
  private remove(key: string) {
    const entry = this.entries.get(key);
    if (entry) this.bytes -= entry.bytes;
    this.entries.delete(key);
  }
  async get<T>(storeId: string, principalId: string, range: Range, snapshot: string, load: () => Promise<T>): Promise<T> {
    const key = this.key(storeId, principalId, range, snapshot);
    for (const [entryKey, entry] of this.entries) if (entry.expires <= this.now()) this.remove(entryKey);
    const found = this.entries.get(key);
    if (found) return JSON.parse(found.json) as T;
    const data = await load();
    const json = JSON.stringify(data);
    if (typeof json !== "string") throw new Error("SALES_EXPORT_AGGREGATES_INVALID");
    const bytes = Buffer.byteLength(json, "utf8");
    if (bytes <= this.maxBytes && this.maxEntries > 0) {
      while (this.entries.size >= this.maxEntries || this.bytes + bytes > this.maxBytes) {
        const oldest = this.entries.keys().next().value;
        if (oldest === undefined) break;
        this.remove(oldest);
      }
      // A racing cache load can replace the same key; account for it exactly once.
      this.remove(key);
      this.entries.set(key, { json, bytes, expires: this.now() + this.ttlMs });
      this.bytes += bytes;
    }
    // Return a private JSON-safe copy even on the initial load.
    return JSON.parse(json) as T;
  }
}
export const salesExportAggregateCache = new SalesExportAggregateCache();
export async function readVersionedSalesExport<A, R>(options: {
  storeId: string; principalId: string; range: Range; page: SalesExportPageInput1218;
  /** Must use the same transaction snapshot as readAggregates/readDetails. */
  readSnapshot: () => Promise<Snapshot>;
  readAggregates: () => Promise<A>;
  /** Query MUST be SQL limited to limit rows, not an in-memory full report. */
  readDetails: (offset: number, limit: number) => Promise<R[]>;
  cache?: SalesExportAggregateCache;
}) {
  const page = salesExportPageInput1218.parse(options.page);
  const state = await options.readSnapshot();
  if (!/^[a-f0-9]{64}$/.test(state.snapshot) || !Number.isSafeInteger(state.rowCount) || state.rowCount < 0) throw new Error("SALES_EXPORT_SNAPSHOT_INVALID");
  if (state.rowCount > SALES_EXPORT_MAX_ROWS_1218) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "SALES_EXPORT_TOO_LARGE" });
  requireSalesExportSnapshot1218(page.snapshot, state.snapshot);
  if (page.offset > state.rowCount) throw new Error("SALES_EXPORT_INCOMPLETE");
  const aggregates = await (options.cache ?? salesExportAggregateCache).get(options.storeId, options.principalId,
    options.range, state.snapshot, options.readAggregates);
  const details = page.verifyOnly ? [] : await options.readDetails(page.offset, SALES_EXPORT_PAGE_SIZE_1218 + 1);
  const expected = page.verifyOnly ? 0 : Math.min(SALES_EXPORT_PAGE_SIZE_1218 + 1, state.rowCount - page.offset);
  if (details.length !== expected) throw new Error("SALES_EXPORT_INCOMPLETE");
  const hasMore = !page.verifyOnly && details.length > SALES_EXPORT_PAGE_SIZE_1218;
  return { aggregates, rows: details.slice(0, SALES_EXPORT_PAGE_SIZE_1218), truncated: hasMore,
    exportPage: { ...state, offset: page.offset, pageSize: SALES_EXPORT_PAGE_SIZE_1218,
      nextOffset: hasMore ? page.offset + SALES_EXPORT_PAGE_SIZE_1218 : null, verified: Boolean(page.verifyOnly) } };
}
