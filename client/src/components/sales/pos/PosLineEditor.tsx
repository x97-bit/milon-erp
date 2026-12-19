import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
/**
 * Edit one invoice line: quantity (non-serialised items only) and unit price,
 * with the live stock balance and a below-cost note. Saving never bypasses the
 * checkout rules; the loss confirmation still runs at "إتمام البيع".
 */
import { useEffect, useRef, useState } from "react";
import * as React from "react";
import { PosDialog } from "./PosDialog";
import { PosIcon } from "./posIcons";
import { PosThumb } from "./PosThumb";
import { KEYPAD_MAX_DIGITS, MAX_UNIT_PRICE_IQD, digitsOnly, formatIQD } from "./posLogic";

export type PosLineDraft = {
  key: string;
  name: string;
  detail: string;
  isPhone: boolean;
  productType?: string | null;
  imageUrl?: string | null;
  quantity: number;
  priceDinar: number;
  maxQuantity: number;
  unitCost: number;
};

type PosLineEditorProps = {
  line: PosLineDraft | null;
  onClose: () => void;
  onSave: (next: { quantity: number; priceDinar: number }) => void;
  onRemove: () => void;
  renderStock: (quantity: number) => React.ReactNode;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
};

export function PosLineEditor({ line, onClose, onSave, onRemove, renderStock, returnFocusRef }: PosLineEditorProps) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const [qty, setQty] = useState("1");
  const [price, setPrice] = useState("0");
  const [error, setError] = useState<string | null>(null);
  const priceRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!line) return;
    setQty(String(line.quantity));
    setPrice(String(line.priceDinar));
    setError(null);
  }, [line]);

  if (!line) return null;
  const quantity = Math.max(0, Number(qty) || 0);
  const unitPrice = Number(price) || 0;
  const below = unitPrice < line.unitCost;

  const step = (delta: number) => {
    const next = Math.min(line.maxQuantity, Math.max(1, quantity + delta));
    setQty(String(next));
    setError(null);
  };

  const save = () => {
    if (quantity < 1) return setError(text("أقل كمية 1؛ استخدم «حذف السطر» لإزالة الصنف", "Minimum quantity is 1; use Remove line to remove the item"));
    if (quantity > line.maxQuantity) {
      return setError(line.isPhone ? text("الهاتف قطعة واحدة بـ IMEI خاص", "A phone is one unit with its own IMEI") : text(uiCopy`الكمية أكبر من المتاح للبيع (${line.maxQuantity})`, `Quantity exceeds available stock (${line.maxQuantity})`));
    }
    if (unitPrice > MAX_UNIT_PRICE_IQD) return setError(text("السعر أكبر من الحد المسموح", "Price exceeds the permitted limit"));
    onSave({ quantity, priceDinar: unitPrice });
  };

  return (
    <PosDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={text("تعديل سطر الفاتورة", "Edit invoice line")}
      initialFocusRef={priceRef}
      returnFocusRef={returnFocusRef}
      testId="pos-line-editor"
      footer={(
        <>
          <button type="button" className="btn t-green" onClick={save}><PosIcon name="done" size={24} />{text("حفظ ", "Save ")}<span className="kbd">Enter</span></button>
          <button type="button" className="btn t-red" onClick={onRemove}><PosIcon name="close" size={22} />{text("حذف السطر", "Remove line")}</button>
          <button type="button" className="btn" onClick={onClose}>{text("إلغاء ", "Cancel ")}<span className="kbd">Esc</span></button>
        </>
      )}
    >
      <form
        onSubmit={(event) => { event.preventDefault(); save(); }}
        noValidate
      >
        <div className="line-head">
          <PosThumb imageUrl={line.imageUrl} productType={line.productType} name={line.name} size="md" eager />
          <div className="txt">
            <p className="nm" dir="auto">{line.name}</p>
            {line.detail ? <p className="hint">{line.detail}</p> : null}
          </div>
        </div>
        {renderStock(quantity || 1)}
        <div className="line-grid">
          <label className="lbl" htmlFor="pos-line-qty">{text("الكمية", "Quantity")}</label>
          <div className="stepper">
            <button type="button" className="btn t-red" aria-label={text("إنقاص الكمية", "Decrease quantity")} onClick={() => step(-1)} disabled={line.isPhone || quantity <= 1}>−</button>
            <input
              id="pos-line-qty"
              className="num"
              inputMode="numeric"
              value={qty}
              disabled={line.isPhone}
              aria-invalid={Boolean(error) && (quantity < 1 || quantity > line.maxQuantity)}
              aria-describedby={error && (quantity < 1 || quantity > line.maxQuantity) ? "pos-line-error" : undefined}
              onChange={(event) => { setQty(digitsOnly(event.target.value, 6, qty)); setError(null); }}
            />
            <button type="button" className="btn t-green" aria-label={text("زيادة الكمية", "Increase quantity")} onClick={() => step(1)} disabled={line.isPhone || quantity >= line.maxQuantity}>+</button>
          </div>
          <label className="lbl" htmlFor="pos-line-price">{text("سعر الوحدة", "Unit price")}</label>
          <input
            id="pos-line-price"
            ref={priceRef}
            className="price num"
            inputMode="numeric"
            value={price}
            aria-invalid={Boolean(error) && unitPrice > MAX_UNIT_PRICE_IQD || undefined}
            aria-describedby={error && unitPrice > MAX_UNIT_PRICE_IQD ? "pos-line-error" : undefined}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => { setPrice(digitsOnly(event.target.value, KEYPAD_MAX_DIGITS, price)); setError(null); }}
          />
          <span className="lbl">{text("المجموع", "Line total")}</span>
          <b className="num" style={{ fontSize: 20 }}>{formatIQD(unitPrice * (quantity || 0))} {text("د.ع", "IQD")}</b>
        </div>
        {line.isPhone ? <p className="hint">{text("الهاتف يُباع قطعة واحدة لأن لكل جهاز IMEI خاصاً.", "A phone is sold as one unit because each device has its own IMEI.")}</p> : null}
        {below ? (
          <p className="t-red" role="note" style={{ fontWeight: 800 }}>
            {unitPrice === 0 ? text("السعر صفر (بيع مجاني)", "Zero price (free sale)") : text("السعر أقل من تكلفة الوحدة", "Price is below unit cost")}: {text("سيُطلب تأكيد عند إتمام البيع.", "Confirmation is required before saving.")}
          </p>
        ) : null}
        {error ? <p id="pos-line-error" className="t-red" role="alert" style={{ fontWeight: 800 }}>{error}</p> : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </PosDialog>
  );
}
