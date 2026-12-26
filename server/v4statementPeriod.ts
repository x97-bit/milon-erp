import { TRPCError } from "@trpc/server";
import { isDeepStrictEqual } from "node:util";

type Page = { entries: { id: string; currency?: string }[]; paging: { page: number; nextPage: number | null; incomplete: boolean; pageSize?: number }; periodTotalsByCurrency: { IQD: { entryCount: number }; USD: { entryCount: number } } };
const MAX_PAGES = 5000;
const PAGE_SIZE = 200;
const invalid = () => { throw new Error("STATEMENT_RESULT_INVALID"); };
function counts(value: Page) {
  const own = [value.periodTotalsByCurrency?.IQD?.entryCount, value.periodTotalsByCurrency?.USD?.entryCount];
  if (own.some(count => !Number.isSafeInteger(count) || count < 0)) invalid();
  const total = own[0] + own[1];
  if (!Number.isSafeInteger(total) || total > MAX_PAGES * PAGE_SIZE) invalid();
  return total;
}
function validate(value: Page, expectedPage: number) {
  const paging = value?.paging;
  if (!paging || paging.page !== expectedPage || !Number.isSafeInteger(paging.page) || paging.page < 0 || paging.page >= MAX_PAGES ||
      typeof paging.incomplete !== "boolean" || (paging.pageSize !== undefined && paging.pageSize !== PAGE_SIZE) ||
      (paging.nextPage !== null && (paging.nextPage !== paging.page + 1 || paging.nextPage >= MAX_PAGES)) ||
      !Array.isArray(value.entries) || value.entries.length > PAGE_SIZE ||
      (paging.nextPage !== null && (!value.entries.length || paging.incomplete))) invalid();
  counts(value);
}
function snapshot(value: Page) {
  // Clone before awaiting: mutated nested totals must not bypass drift checks.
  const { entries: _entries, paging: _paging, ...summary } = value;
  return structuredClone(summary);
}
/** Called only inside one caller-owned repeatable-read transaction. Subsequent
 * reads reuse aggregates from that same snapshot, never a cross-request cache.
 * Reject drift, gaps and caps before exposing an allegedly complete export. */
export async function collectStatementPeriod<T extends Page>(first: T, readNext: (page: number) => Promise<T>): Promise<T> {
  validate(first, 0);
  const expectedCount = counts(first), expectedSnapshot = snapshot(first);
  const entries: T["entries"] = [];
  const seen = new Set<string>();
  const currencies = { IQD: 0, USD: 0 };
  let allCurrencies = true;
  const append = (value: T) => {
    for (const row of value.entries) {
      if (typeof row?.id !== "string" || !row.id || seen.has(row.id)) invalid();
      if (row.currency !== undefined && row.currency !== "IQD" && row.currency !== "USD") invalid();
      if (row.currency === undefined) allCurrencies = false;
      else currencies[row.currency as "IQD" | "USD"]++;
      seen.add(row.id); entries.push(row);
      if (entries.length > expectedCount) invalid();
    }
  };
  append(first);
  let value = first;
  while (value.paging.nextPage !== null) {
    const expectedPage = value.paging.nextPage;
    value = await readNext(expectedPage);
    validate(value, expectedPage);
    if (!isDeepStrictEqual(snapshot(value), expectedSnapshot)) invalid();
    append(value);
  }
  if (value.paging.incomplete) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "STATEMENT_PERIOD_TOO_LARGE: ضيّق فترة الكشف" });
  if (entries.length !== expectedCount || (allCurrencies &&
      (currencies.IQD !== first.periodTotalsByCurrency.IQD.entryCount || currencies.USD !== first.periodTotalsByCurrency.USD.entryCount))) invalid();
  return { ...first, entries, paging: { ...first.paging, nextPage: null, incomplete: false } };
}
