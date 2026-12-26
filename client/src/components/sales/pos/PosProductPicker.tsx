import { useDisplayCopy } from "@/lib/displayCopy";
import { usePosPresentation } from "./PosPresentation";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
/**
 * "بحث مادة" (F4): stock picker for the cashier screen. Search by name, model,
 * colour, IMEI or barcode, filter by type, move with ↑/↓, Enter adds and
 * closes, double-click adds and keeps the window open.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import * as React from "react";
import { PosDialog } from "./PosDialog";
import { PosIcon } from "./posIcons";
import { PosThumb } from "./PosThumb";
import { displayName, formatIQD, maxSellable, type PosStockRow } from "./posLogic";

const TYPE_ORDER = ["all", "phone", "accessory", "spare_part", "other"] as const;
export const POS_PICKER_VISIBLE_ROWS = 50;

type PosProductPickerProps<T extends PosStockRow> = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rows: readonly T[];
  /** Parent owns RPC/cursor history and cart row retention, never merge all pages. */
  serverSearch?: {
    query: string; productType: string; page: number;
    onChange: (query: string, productType: string) => void;
    onNext: () => void; onPrevious: () => void;
    hasNext: boolean; hasPrevious: boolean;
  };
  /** Units of each inventory row already in the invoice. */
  selectedQuantities: ReadonlyMap<string, number>;
  /** Presentation state of the same available-stock query; never a new query. */
  isLoading?: boolean;
  isRefreshing?: boolean;
  isError?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
  /** Adds one unit; returns false when nothing was added (no stock left, phone already added). */
  onAdd: (row: T) => boolean;
  /** Stock balance block for the highlighted row (kept with the cart logic). */
  renderStock: (row: T, selectedQuantity: number) => React.ReactNode;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
};

export function PosProductPicker<T extends PosStockRow>({
  open,
  onOpenChange,
  rows,
  serverSearch,
  selectedQuantities,
  isLoading = false,
  isRefreshing = false,
  isError = false,
  errorMessage,
  onRetry,
  onAdd,
  renderStock,
  returnFocusRef,
}: PosProductPickerProps<T>) {
  const uiCopy = useDisplayCopy();
  const { text, locale } = useWorkspaceLanguage();
  const { productTypeLabel, searchWindow } = usePosPresentation();
  const [query, setQuery] = useState("");
  const [type, setType] = useState<(typeof TYPE_ORDER)[number]>("all");
  const [page, setPage] = useState(0);
  // Preserve the product identity on refresh, not an index that may now name
  // another product. A different search/type/page starts at its first result.
  const [selection, setSelection] = useState<{ window: string; id: string } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Array<HTMLTableRowElement | null>>([]);
  const resultsId = useId();
  const staleSearch = !!serverSearch && (serverSearch.query !== query || serverSearch.productType !== type);
  const stockBlocked = isLoading || isRefreshing || isError || staleSearch;

  const counts = useMemo(() => {
    const result: Record<string, number> = { all: rows.length };
    for (const row of rows) {
      const key = row.productType || "phone";
      result[key] = (result[key] || 0) + 1;
    }
    return result;
  }, [rows]);

  const window = useMemo(() => serverSearch
    ? { rows: rows.slice(0, POS_PICKER_VISIBLE_ROWS), total: rows.length }
    : searchWindow(rows, query, page * POS_PICKER_VISIBLE_ROWS, POS_PICKER_VISIBLE_ROWS, type),
  [rows, query, type, page, locale, serverSearch]);
  const list = window.rows;
  const selectionWindow = JSON.stringify([query, type, serverSearch?.page ?? page]);
  const safeActive = selection?.window === selectionWindow
    ? Math.max(0, list.findIndex(row => row.id === selection.id)) : 0;
  const setActive = (index: number) => setSelection(list[index] ? { window: selectionWindow, id: list[index].id } : null);
  const current = list[safeActive];
  const hasPrevious = serverSearch ? serverSearch.hasPrevious : page > 0;
  const hasNext = serverSearch ? serverSearch.hasNext : (page + 1) * POS_PICKER_VISIBLE_ROWS < window.total;

  useEffect(() => { setSelection(null); setPage(0); }, [query, type]);
  useEffect(() => {
    if (!open || !serverSearch || !staleSearch) return;
    const timer = setTimeout(() => serverSearch.onChange(query, type), 180);
    return () => clearTimeout(timer);
  }, [open, query, type, serverSearch, staleSearch]);
  useEffect(() => { if (!serverSearch && page > 0 && !list.length) setPage(0); }, [serverSearch, page, list.length]);
  useEffect(() => {
    const row = open ? rowRefs.current[safeActive] : null;
    const scroller = row?.closest<HTMLElement>(".pick-scroll");
    if (row && scroller) {
      const top = Math.max(0, row.offsetTop - row.clientHeight);
      if (top < scroller.scrollTop || row.offsetTop + row.clientHeight > scroller.scrollTop + scroller.clientHeight) scroller.scrollTo?.({ top });
    }
  }, [open, safeActive, current?.id]);

  const left = (row: T) => Math.max(0, maxSellable(row) - (selectedQuantities.get(row.id) || 0));

  const add = (row: T | undefined, keepOpen: boolean) => {
    if (!open || stockBlocked || !row || left(row) <= 0) return;
    const added = onAdd(row);
    if (added && !keepOpen) onOpenChange(false);
  };

  const changePage = (direction: -1 | 1) => {
    if (stockBlocked || (direction === 1 ? !hasNext : !hasPrevious)) return;
    setSelection(null);
    if (serverSearch) direction === 1 ? serverSearch.onNext() : serverSearch.onPrevious();
    else setPage(value => Math.max(0, value + direction));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!open || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey) return;
    // Native radio arrows must stay native. Only search/results own row navigation.
    const target = event.target as HTMLElement;
    if (target !== searchRef.current && !target.closest(".pick-scroll")) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!list.length || stockBlocked) return;
      event.preventDefault();
      setActive(Math.max(0, Math.min(list.length - 1, safeActive + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Home" || event.key === "End") {
      // Home/End in the input continue to move its caret; result focus owns them.
      if (target === searchRef.current || !list.length || stockBlocked) return;
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : list.length - 1);
    } else if (event.key === "PageDown" || event.key === "PageUp") {
      event.preventDefault();
      if (!event.repeat) changePage(event.key === "PageDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) add(current, event.shiftKey);
    }
  };

  return (
    <PosDialog
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={text("بحث مادة — المخزون المتاح للبيع", "Find item \u2014 available stock")}
      bodyClassName="pick-body"
      initialFocusRef={searchRef}
      returnFocusRef={returnFocusRef}
      testId="pos-product-picker"
      footer={(
        <>
          <button type="button" className="btn t-green" aria-describedby="pos-pick-state" onClick={() => add(current, false)} disabled={stockBlocked || !current || left(current) <= 0}>
            <PosIcon name="add" size={24} />{text("إضافة إلى الفاتورة ", "Add to invoice ")}<span className="kbd">Enter</span>
          </button>
          <button type="button" className="btn" onClick={() => onOpenChange(false)}>{text("إغلاق ", "Close ")}<span className="kbd">Esc</span></button>
        </>
      )}
    >
      <div onKeyDown={onKeyDown} className="contents">
        <div className="pick-tools">
          <label className="lbl" htmlFor="pos-pick-q">{text("بحث", "Search")}</label>
          <input
            id="pos-pick-q"
            ref={searchRef}
            type="search"
            autoComplete="off"
            maxLength={255}
            role="combobox"
            aria-expanded={open}
            aria-haspopup="grid"
            aria-controls={resultsId}
            aria-autocomplete="list"
            aria-describedby="pos-pick-state"
            aria-keyshortcuts="ArrowDown ArrowUp PageDown PageUp Enter Shift+Enter"
            aria-activedescendant={!stockBlocked && current ? `${resultsId}-row-${safeActive}` : undefined}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={text("الاسم أو الموديل أو IMEI أو الباركود", "Name, model, IMEI or barcode")}
          />
          <div className="radios" role="radiogroup" aria-label={text("نوع الصنف", "Item type")}>
            {TYPE_ORDER.map((key) => (
              <label key={key}>
                <input type="radio" name="pos-pick-type" value={key} checked={type === key} onChange={() => setType(key)} />
                {key === "all" ? text("الكل", "All") : productTypeLabel(key)} {!serverSearch ? <span className="c">({counts[key] || 0})</span> : null}
              </label>
            ))}
          </div>
        </div>
        <div id="pos-pick-state" className="milon-v8-state px-4 py-3" role={isError ? "alert" : "status"} aria-live="polite">
          {isLoading ? text("جارٍ تحميل المخزون المتاح للبيع…", "Loading available stock…")
            : isError ? <>
              <p className="t-red">{errorMessage || text("تعذر تحميل المخزون؛ أعد المحاولة قبل الإضافة.", "Could not load stock; retry before adding an item.")}</p>
              {onRetry ? <button type="button" className="btn" onClick={onRetry}>{text("إعادة المحاولة", "Retry")}</button> : null}
            </>
              : isRefreshing || staleSearch ? text("جارٍ تحديث المخزون؛ انتظر التحقق قبل الإضافة. القيم المعروضة آخر قراءة معروفة.", "Refreshing stock; wait for verification before adding. Displayed values are the last known reading.")
                : rows.length === 0 ? text("لا توجد أصناف متاحة للبيع في المخزون.", "No stock is currently available for sale.")
                  : list.length === 0 ? text("لا توجد أصناف مطابقة للبحث أو النوع المحدد.", "No items match the search or selected type.")
                    : current ? <>{text("الصنف المحدد:", "Selected item:")} <bdi dir="auto">{displayName(current)}</bdi> · {left(current) > 0 ? text(uiCopy`المتاح للإضافة ${left(current)}`, `${left(current)} available to add`) : text("لا توجد كمية متاحة للإضافة من هذا الصنف.", "No additional units of this item are available.")}</> : null}
        </div>
        <div className="pick-scroll milon-v8-scroll" role="region" tabIndex={0} aria-label={text("نتائج المخزون؛ مرّر لعرض الأعمدة واستخدم الأسهم للاختيار", "Stock results; scroll to view columns and use arrow keys to select")}>
          <table id={resultsId} className="pick" role="grid" aria-label={text("أصناف المخزون المتاحة", "Available stock items")} aria-busy={isLoading || isRefreshing || staleSearch}>
            <thead>
              <tr>
                <th scope="col" style={{ textAlign: "start" }}>{text("الصنف", "Item")}</th>
                <th scope="col" className="h-type">{text("النوع", "Type")}</th>
                <th scope="col">{text("اللون", "Color")}</th>
                <th scope="col" className="h-code">{text("IMEI / الباركود", "IMEI / Barcode")}</th>
                <th scope="col">{text("المتاح", "Available")}</th>
                <th scope="col">{text("السعر", "Price")}</th>
              </tr>
            </thead>
            <tbody>
              {isLoading || isError || list.length === 0 ? (
                <tr><td colSpan={6} style={{ height: 120, color: "var(--text2)" }}>{isLoading ? text("بانتظار المخزون…", "Waiting for stock…") : isError ? text("نتائج المخزون غير متاحة حالياً.", "Stock results are currently unavailable.") : rows.length === 0 ? text("المخزون المتاح فارغ", "Available stock is empty") : text("لا توجد أصناف مطابقة", "No matching items")}</td></tr>
              ) : list.map((row, index) => {
                const available = left(row);
                return (
                  <tr
                    key={row.id}
                    id={`${resultsId}-row-${index}`}
                    ref={(node) => { rowRefs.current[index] = node; }}
                    className={available <= 0 ? "out" : undefined}
                    aria-selected={index === safeActive}
                    data-picker-row={row.id}
                    onClick={() => setActive(index)}
                    onDoubleClick={() => { setActive(index); add(row, true); }}
                  >
                    <td className="n"><span className="n-cell"><PosThumb imageUrl={row.imageUrl} productType={row.productType} /><span dir="auto">{displayName(row)}</span></span></td>
                    <td className="h-type">{productTypeLabel(row.productType || "phone") || "—"}</td>
                    <td>{row.color || "—"}</td>
                    <td className="h-code num">{row.imei || row.barcode || "—"}</td>
                    <td className="num">{available > 0 ? available : text("نفد", "Out of stock")}</td>
                    <td className="num">{formatIQD(row.salePriceDinar || 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <nav className="pick-tools" aria-label={text("صفحات الأصناف", "Item pages")}>
          <button type="button" className="btn" disabled={!hasPrevious || stockBlocked} onClick={() => changePage(-1)}>{text("السابق", "Previous")}</button>
          <span role="status">{text("الصفحة", "Page")} {(serverSearch?.page ?? page) + 1} · {list.length} {text("صنف معروض", "items shown")}</span>
          <button type="button" className="btn" disabled={!hasNext || stockBlocked} onClick={() => changePage(1)}>{text("التالي", "Next")}</button>
        </nav>
        {current && !isLoading && !isError ? (
          <div className="pick-preview" aria-label={text("رصيد الصنف المحدد", "Selected item stock balance")}>
            <PosThumb imageUrl={current.imageUrl} productType={current.productType} name={displayName(current)} size="lg" eager />
            <div className="pv-txt">
              <div className="nm" dir="auto">{displayName(current)}</div>
              <div className="hint">{text("انقر مرتين أو اضغط Shift+Enter للإضافة والبقاء؛ PageUp/PageDown لتغيير الصفحة", "Double-click or Shift+Enter to add and stay; PageUp/PageDown to change page")}</div>
            </div>
            {renderStock(current, selectedQuantities.get(current.id) || 0)}
          </div>
        ) : null}
      </div>
    </PosDialog>
  );
}
