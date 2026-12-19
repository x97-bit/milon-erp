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

type PosProductPickerProps<T extends PosStockRow> = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rows: readonly T[];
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
  const { text, language } = useWorkspaceLanguage();
  const { productTypeLabel, searchRows } = usePosPresentation();
  const [query, setQuery] = useState("");
  const [type, setType] = useState<(typeof TYPE_ORDER)[number]>("all");
  const [active, setActive] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Array<HTMLTableRowElement | null>>([]);
  const resultsId = useId();
  const stockBlocked = isLoading || isRefreshing || isError;

  const counts = useMemo(() => {
    const result: Record<string, number> = { all: rows.length };
    for (const row of rows) {
      const key = row.productType || "phone";
      result[key] = (result[key] || 0) + 1;
    }
    return result;
  }, [rows]);

  const list = useMemo(() => searchRows(rows, query, rows.length, type), [rows, query, type, language]);
  const safeActive = Math.min(active, Math.max(0, list.length - 1));
  const current = list[safeActive];

  useEffect(() => { setActive(0); }, [query, type]);
  useEffect(() => {
    const row = open ? rowRefs.current[safeActive] : null;
    if (row && typeof row.scrollIntoView === "function") row.parentElement?.parentElement?.parentElement?.scrollTo?.({ top: Math.max(0, row.offsetTop - row.clientHeight) });
  }, [open, safeActive]);

  const left = (row: T) => maxSellable(row) - (selectedQuantities.get(row.id) || 0);

  const add = (row: T | undefined, keepOpen: boolean) => {
    if (stockBlocked || !row || left(row) <= 0) return;
    const added = onAdd(row);
    if (added && !keepOpen) onOpenChange(false);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Native radio arrows must stay native. Only search/results own row navigation.
    const target = event.target as HTMLElement;
    if (target !== searchRef.current && !target.closest(".pick-scroll")) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!list.length) return;
      event.preventDefault();
      setActive((value) => Math.max(0, Math.min(list.length - 1, value + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter") {
      event.preventDefault();
      add(current, false);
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
            role="combobox"
            aria-expanded={open}
            aria-haspopup="grid"
            aria-controls={resultsId}
            aria-autocomplete="list"
            aria-describedby="pos-pick-state"
            aria-activedescendant={!isLoading && !isError && current ? `${resultsId}-row-${safeActive}` : undefined}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={text("الاسم أو الموديل أو IMEI أو الباركود", "Name, model, IMEI or barcode")}
          />
          <div className="radios" role="radiogroup" aria-label={text("نوع الصنف", "Item type")}>
            {TYPE_ORDER.map((key) => (
              <label key={key}>
                <input type="radio" name="pos-pick-type" value={key} checked={type === key} onChange={() => setType(key)} />
                {key === "all" ? text("الكل", "All") : productTypeLabel(key)} <span className="c">({counts[key] || 0})</span>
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
              : isRefreshing ? text("جارٍ تحديث المخزون؛ انتظر التحقق قبل الإضافة. القيم المعروضة آخر قراءة معروفة.", "Refreshing stock; wait for verification before adding. Displayed values are the last known reading.")
                : rows.length === 0 ? text("لا توجد أصناف متاحة للبيع في المخزون.", "No stock is currently available for sale.")
                  : list.length === 0 ? text("لا توجد أصناف مطابقة للبحث أو النوع المحدد.", "No items match the search or selected type.")
                    : current ? <>{text("الصنف المحدد:", "Selected item:")} <bdi dir="auto">{displayName(current)}</bdi> · {left(current) > 0 ? text(uiCopy`المتاح للإضافة ${left(current)}`, `${left(current)} available to add`) : text("لا توجد كمية متاحة للإضافة من هذا الصنف.", "No additional units of this item are available.")}</> : null}
        </div>
        <div className="pick-scroll milon-v8-scroll" role="region" tabIndex={0} aria-label={text("نتائج المخزون؛ مرّر لعرض الأعمدة واستخدم الأسهم للاختيار", "Stock results; scroll to view columns and use arrow keys to select")}>
          <table id={resultsId} className="pick" role="grid" aria-label={text("أصناف المخزون المتاحة", "Available stock items")} aria-busy={isLoading || isRefreshing}>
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
        {current && !isLoading && !isError ? (
          <div className="pick-preview" aria-label={text("رصيد الصنف المحدد", "Selected item stock balance")}>
            <PosThumb imageUrl={current.imageUrl} productType={current.productType} name={displayName(current)} size="lg" eager />
            <div className="pv-txt">
              <div className="nm" dir="auto">{displayName(current)}</div>
              <div className="hint">{text("انقر مرتين لإضافة قطعة والبقاء في النافذة", "Double-click to add one unit and keep this dialog open")}</div>
            </div>
            {renderStock(current, selectedQuantities.get(current.id) || 0)}
          </div>
        ) : null}
      </div>
    </PosDialog>
  );
}
