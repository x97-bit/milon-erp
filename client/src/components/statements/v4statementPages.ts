import { useState } from "react";

type Movement = { id: string };
type StatementPage = { entries: Movement[]; paging?: { page: number; nextPage: number | null; incomplete: boolean }; totalsByCurrency: unknown; periodTotalsByCurrency?: { IQD: { entryCount: number }; USD: { entryCount: number } }; warnings?: unknown; auditStatus?: unknown; openingProofId?: unknown; supplier?: unknown; timeline?: { currency: string; runningBalance: number; runningBalanceUSD: number; runningBalanceIQD: number }[] };
export function statementPageSignature(value: StatementPage) {
  return JSON.stringify([value.totalsByCurrency, value.periodTotalsByCurrency, value.warnings, value.auditStatus, value.openingProofId, value.supplier]);
}
export function joinStatementPages<T extends StatementPage>(previous: readonly T[], value: T | undefined, identityValid: boolean): { data: T | undefined; valid: boolean; complete: boolean } {
  if (!value || !identityValid) return { data: undefined, valid: false, complete: false };
  const pages = [...previous, value];
  const entries = pages.flatMap(page => page.entries);
  const ids = new Set(entries.map(row => row.id));
  const paging = value.paging;
  const valid = !!paging && paging.page === previous.length &&
    (paging.nextPage === null || paging.nextPage === paging.page + 1) &&
    previous.every((page, index) => page.paging?.page === index && page.paging.nextPage === index + 1 && statementPageSignature(page) === statementPageSignature(value)) && ids.size === entries.length;
  const count = value.periodTotalsByCurrency;
  const complete = valid && !paging.incomplete && paging.nextPage === null &&
    !!count && Number.isSafeInteger(count.IQD.entryCount) && Number.isSafeInteger(count.USD.entryCount) &&
    count.IQD.entryCount >= 0 && count.USD.entryCount >= 0 && entries.length === count.IQD.entryCount + count.USD.entryCount;
  let data = valid ? { ...value, entries } as T : undefined;
  if (data && value.timeline) {
    const totals = value.totalsByCurrency as { IQD: { opening: number }; USD: { opening: number } };
    let iqd = totals.IQD.opening, usd = totals.USD.opening;
    data = { ...data, timeline: pages.flatMap((page, index) => (page.timeline ?? []).map(row => {
      if (!index) { usd = row.runningBalanceUSD; iqd = row.runningBalanceIQD; return row; }
      if (row.currency === "USD") usd = row.runningBalance; else iqd = row.runningBalance;
      return { ...row, runningBalanceUSD: usd, runningBalanceIQD: iqd };
    })) } as T;
  }
  return { data, valid, complete };
}
function activeStore() { try { return sessionStorage.getItem("currentStoreId") || ""; } catch { return ""; } }
/** Scope participates in local state as well as the query key: changing party,
 * period or store cannot append an in-flight response to another statement. */
export function useStatementPages<T extends StatementPage>(scope: string) {
  const store = activeStore();
  const [initialStore] = useState(store);
  const key = JSON.stringify([store, scope]);
  const [state, setState] = useState<{ key: string; pages: T[] }>({ key, pages: [] });
  const pages = state.key === key ? state.pages : [];
  const page = pages.length;
  return {
    page,
    result: (value: T | undefined, identityValid: boolean) => joinStatementPages(pages, value, identityValid && initialStore === store),
    next: (value: T) => {
      const joined = joinStatementPages(pages, value, activeStore() === store);
      if (joined.valid && value.paging?.nextPage === page + 1) setState(previous => previous.key === key && previous.pages.length !== page ? previous : { key, pages: [...pages, value] });
    },
    restart: () => setState({ key, pages: [] }),
  };
}
