import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import * as React from "react";
import { AlertTriangle, LockKeyhole, PackageCheck } from "lucide-react";
import { cn } from "@/lib/utils";

type StockBalanceInput = {
  productType?: string | null;
  quantity?: number | null;
  reservedQuantity?: number | null;
  selectedQuantity?: number | null;
};

export type SaleStockBalanceResult = {
  totalStock: number;
  reservedStock: number;
  availableStock: number;
  selectedStock: number;
  remainingStock: number;
  exceedsAvailable: boolean;
  isFinalUnit: boolean;
  isLowStock: boolean;
  isSerialized: boolean;
};

export function calculateSaleStockBalance(input: StockBalanceInput): SaleStockBalanceResult {
  const isSerialized = (input.productType || "phone") === "phone";
  const rawTotal = Math.max(0, Math.trunc(Number(input.quantity) || 0));
  const totalStock = isSerialized ? (rawTotal > 0 ? 1 : 0) : rawTotal;
  const rawReserved = Math.max(0, Math.trunc(Number(input.reservedQuantity) || 0));
  const reservedStock = isSerialized ? 0 : Math.min(rawReserved, totalStock);
  const availableStock = Math.max(0, totalStock - reservedStock);
  const selectedStock = Math.max(0, Math.trunc(Number(input.selectedQuantity) || 0));
  const remainingStock = Math.max(0, availableStock - selectedStock);
  const exceedsAvailable = selectedStock > availableStock;

  return {
    totalStock,
    reservedStock,
    availableStock,
    selectedStock,
    remainingStock,
    exceedsAvailable,
    isFinalUnit: selectedStock > 0 && remainingStock === 0 && !exceedsAvailable,
    isLowStock: remainingStock > 0 && remainingStock <= 2,
    isSerialized,
  };
}

type SaleStockBalanceProps = StockBalanceInput & {
  compact?: boolean;
  className?: string;
};

export function SaleStockBalance({ compact = false, className, ...input }: SaleStockBalanceProps) {
  const { text } = useWorkspaceLanguage();
  const balance = calculateSaleStockBalance(input);
  const tone = balance.exceedsAvailable ? "pearl-stock-danger" : balance.isFinalUnit || balance.isLowStock ? "pearl-stock-warning" : "pearl-stock-success";
  return (
    <div
      className={cn("pearl-stock rounded-xl border p-2.5", tone, className)}
      role="status"
      aria-live="polite"
      data-stock-status={balance.exceedsAvailable ? "insufficient" : balance.isFinalUnit ? "final-unit" : balance.isLowStock ? "low" : "available"}
    >
      {compact ? (
        <dl className="space-y-0.5 text-[0.75rem]" data-layout="rows">
          {([
            [text("في المخزون", "In stock"), balance.totalStock],
            [text("محدد للبيع", "Selected"), balance.selectedStock],
            [text("يبقى بعد البيع", "After sale"), balance.remainingStock],
          ] as const).map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-2">
              <dt className="min-w-0 font-medium opacity-75">{label}</dt>
              <dd className="shrink-0 text-sm font-black tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div className="pearl-stock-grid grid grid-cols-3 gap-2">
          <div className="text-center px-1">
            <p className="text-[0.75rem] font-medium opacity-75">{text("في المخزون", "In stock")}</p>
            <p className="text-base font-black tabular-nums">{balance.totalStock}</p>
          </div>
          <div className="text-center px-1">
            <p className="text-[0.75rem] font-medium opacity-75">{text("محدد للبيع", "Selected")}</p>
            <p className="text-base font-black tabular-nums">{balance.selectedStock}</p>
          </div>
          <div className="text-center px-1">
            <p className="text-[0.75rem] font-medium opacity-75">{text("يبقى بعد البيع", "After sale")}</p>
            <p className="text-base font-black tabular-nums">{balance.remainingStock}</p>
          </div>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[0.75rem] font-semibold">
        <span className="inline-flex items-center gap-1">
          <PackageCheck className="h-3.5 w-3.5" />
          {text("متاح للبيع الآن:", "Available now:")} <bdi dir="ltr">{balance.availableStock}</bdi>
        </span>
        {balance.reservedStock > 0 && (
          <span className="inline-flex items-center gap-1 pearl-stock-warning">
            <LockKeyhole className="h-3.5 w-3.5" />
            {text("محجوز للصيانة:", "Reserved for maintenance:")} <bdi dir="ltr">{balance.reservedStock}</bdi>
          </span>
        )}
      </div>

      {(balance.exceedsAvailable || balance.isFinalUnit || balance.isLowStock || balance.isSerialized) && (
        <div className="mt-1.5 flex items-start gap-1.5 border-t border-current/15 pt-1.5 text-[0.75rem] font-semibold leading-4">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {balance.exceedsAvailable
              ? text("الكمية المختارة أكبر من الرصيد المتاح؛ لن يمكن تأكيد البيع.", "Selected quantity exceeds available stock; sale confirmation is blocked.")
              : balance.isSerialized
                ? (compact ? text("جهاز متسلسل: يباع كوحدة واحدة.", "Serialized device: sold as one unit.") : text("جهاز متسلسل: يباع كوحدة واحدة ويرتبط بهذه الفاتورة.", "Serialized device: one IMEI unit linked to this invoice."))
                : balance.isFinalUnit
                  ? text("هذه الكمية ستستهلك آخر رصيد متاح من الصنف.", "This quantity uses the item\u2019s last available stock.")
                  : text("سينخفض الرصيد بعد البيع؛ راجع المتبقي قبل التأكيد.", "Stock will be low after sale; check the remaining quantity before confirming.")}
          </span>
        </div>
      )}
    </div>
  );
}
