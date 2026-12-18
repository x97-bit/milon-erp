import { useCallback, useReducer, type SetStateAction } from "react";
import type { SalesRegisterSaleType1218, SalesRegisterSortField1218 } from "@shared/salesRegister1218";

type DateRange = { from: string | null; to: string | null };
export interface SalesRegisterControlsState1218 {
  page: number;
  searchQuery: string;
  saleTypeFilter: SalesRegisterSaleType1218;
  dateRange: DateRange;
  sortBy: SalesRegisterSortField1218;
  sortDirection: "asc" | "desc";
}
export const initialSalesRegisterControls1218: SalesRegisterControlsState1218 = {
  page: 1, searchQuery: "", saleTypeFilter: "all", dateRange: { from: null, to: null }, sortBy: "createdAt", sortDirection: "desc",
};
export type SalesRegisterControlsAction1218 =
  | { type: "page"; value: number }
  | { type: "search"; value: string }
  | { type: "saleType"; value: SalesRegisterSaleType1218 }
  | { type: "dateRange"; value: SetStateAction<DateRange> }
  | { type: "sortBy"; value: SalesRegisterSortField1218 }
  | { type: "sortDirection"; value: "asc" | "desc" }
  | { type: "reset" };

export function salesRegisterControlsReducer1218(state: SalesRegisterControlsState1218, action: SalesRegisterControlsAction1218): SalesRegisterControlsState1218 {
  switch (action.type) {
    case "page": return { ...state, page: Math.max(1, action.value) };
    case "search": return { ...state, page: 1, searchQuery: action.value };
    case "saleType": return { ...state, page: 1, saleTypeFilter: action.value };
    case "dateRange": return { ...state, page: 1, dateRange: typeof action.value === "function" ? action.value(state.dateRange) : action.value };
    case "sortBy": return { ...state, page: 1, sortBy: action.value };
    case "sortDirection": return { ...state, page: 1, sortDirection: action.value };
    case "reset": return { ...initialSalesRegisterControls1218, dateRange: { from: null, to: null } };
  }
}

/** Filter and page changes share one update: never request new filters with an old offset. */
export function useSalesRegisterControls1218() {
  const [state, dispatch] = useReducer(salesRegisterControlsReducer1218, initialSalesRegisterControls1218);
  const setSalesPage = useCallback((value: number) => dispatch({ type: "page", value }), []);
  const setSearchQuery = useCallback((value: string) => dispatch({ type: "search", value }), []);
  const setSaleTypeFilter = useCallback((value: SalesRegisterSaleType1218) => dispatch({ type: "saleType", value }), []);
  const setDateRange = useCallback((value: SetStateAction<DateRange>) => dispatch({ type: "dateRange", value }), []);
  const setSortBy = useCallback((value: SalesRegisterSortField1218) => dispatch({ type: "sortBy", value }), []);
  const setSortDirection = useCallback((value: "asc" | "desc") => dispatch({ type: "sortDirection", value }), []);
  const resetSalesFilters = useCallback(() => dispatch({ type: "reset" }), []);
  return { ...state, salesPage: state.page, setSalesPage, setSearchQuery, setSaleTypeFilter, setDateRange, setSortBy, setSortDirection, resetSalesFilters };
}
