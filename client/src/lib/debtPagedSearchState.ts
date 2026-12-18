export interface DebtSearchPagination { key: string; page: number }

/** Changing filters/sort resets synchronously, before a query can request the old page. */
export function debtSearchPageForKey(pagination: DebtSearchPagination, key: string): number {
  return pagination.key === key ? pagination.page : 1;
}
