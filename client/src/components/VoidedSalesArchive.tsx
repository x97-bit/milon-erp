import { useDisplayCopy } from "@/lib/displayCopy";
import {
  ArchiveX,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  FileX2,
  Loader2,
  SearchX,
  UserRoundX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

interface ArchiveSaleItem {
  id: string;
  name: string;
  quantity?: number | null;
}
export interface VoidedSaleRecord {
  id: string;
  invoiceNumber: string;
  customerName: string;
  sellerName: string;
  totalPriceDinar?: number | null;
  totalPriceUSD?: number | null;
  voidedTotalDinar?: number | null;
  voidedTotalUSD?: number | null;
  voidReason?: string | null;
  voidedAt?: Date | string | null;
  voidedByName: string;
  items: ArchiveSaleItem[];
}
interface VoidedSalesArchiveProps {
  items: VoidedSaleRecord[];
  isLoading: boolean;
  isError: boolean;
  hasActiveFilters: boolean;
  page: number;
  totalPages: number;
  total: number;
  onRetry: () => void;
  onResetFilters: () => void;
  onPageChange: (page: number) => void;
}
function formatVoidDate(
  value: Date | string | null | undefined,
  language: "ar" | "en" | "ckb"
) {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(language === "en" ? "en-GB" : language === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : "ar-IQ-u-nu-latn", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function formatItems(items: ArchiveSaleItem[], language: "ar" | "en") {
  if (items.length === 0) return "—";
  return items
    .map(
      item =>
        `${item.name}${(item.quantity || 1) > 1 ? ` × ${item.quantity}` : ""}`
    )
    .join(language === "ar" ? "، " : ", ");
}
function VoidedAmounts({ sale }: { sale: VoidedSaleRecord }) {
  // Display the existing stored values independently: no cross-currency total.
  const dinar = sale.voidedTotalDinar ?? sale.totalPriceDinar ?? 0;
  const usd = sale.voidedTotalUSD ?? sale.totalPriceUSD ?? 0;
  return (
    <div className="milon-v8-number space-y-1 font-bold">
      {(dinar !== 0 || usd === 0) && (
        <bdi dir="ltr" className="block whitespace-nowrap">
          {dinar.toLocaleString("en-US")} IQD
        </bdi>
      )}
      {usd !== 0 && (
        <bdi dir="ltr" className="block whitespace-nowrap">
          {usd.toLocaleString("en-US")} USD
        </bdi>
      )}
    </div>
  );
}

export function VoidedSalesArchive({
  items,
  isLoading,
  isError,
  hasActiveFilters,
  page,
  totalPages,
  total,
  onRetry,
  onResetFilters,
  onPageChange,
}: VoidedSalesArchiveProps) {
  const uiCopy = useDisplayCopy();
  const { text, language, locale: dateLanguage, isRtl } = useWorkspaceLanguage();
  if (isLoading)
    return (
      <div
        className="milon-v8-panel milon-v8-state flex min-h-72 items-center justify-center rounded-xl p-6"
        role="status"
        aria-live="polite"
      >
        <div className="text-center">
          <Loader2
            className="mx-auto h-7 w-7 animate-spin text-[var(--milon-action)]"
            aria-hidden="true"
          />
          <p className="milon-v8-muted mt-3 text-base">
            {text(
              "جارٍ تحميل أرشيف الفواتير الملغاة…",
              "Loading cancelled invoice archive…"
            )}
          </p>
        </div>
      </div>
    );
  if (isError)
    return (
      <div
        className="milon-v8-panel milon-v8-state flex min-h-72 flex-col items-center justify-center rounded-xl p-6 text-center"
        role="alert"
      >
        <FileX2
          className="milon-v8-status--danger h-9 w-9"
          aria-hidden="true"
        />
        <h3 className="milon-v8-section-title mt-3">
          {text("تعذر تحميل الأرشيف", "Unable to load the archive")}
        </h3>
        <p className="milon-v8-muted mt-2 max-w-md text-base leading-7">
          {text(
            "لم نتمكن من قراءة سجل الإلغاءات الآن. لم تتغير أي فاتورة أو قيمة محاسبية.",
            "The cancellation register could not be read now. No invoice or accounting value has changed."
          )}
        </p>
        <Button variant="outline" onClick={onRetry} className="mt-4 min-h-12">
          {text("إعادة المحاولة", "Retry")}
        </Button>
      </div>
    );
  if (items.length === 0)
    return (
      <div className="milon-v8-panel milon-v8-state flex min-h-72 flex-col items-center justify-center rounded-xl p-6 text-center">
        {hasActiveFilters ? (
          <SearchX className="milon-v8-muted h-10 w-10" aria-hidden="true" />
        ) : (
          <ArchiveX className="milon-v8-muted h-10 w-10" aria-hidden="true" />
        )}
        <h3 className="milon-v8-section-title mt-3">
          {hasActiveFilters
            ? text("لا توجد نتائج مطابقة", "No matching results")
            : text("لا توجد فواتير ملغاة", "No cancelled invoices")}
        </h3>
        <p className="milon-v8-muted mt-2 max-w-md text-base leading-7">
          {hasActiveFilters
            ? text(
                "جرّب تغيير السبب أو الموظف أو نطاق التاريخ.",
                "Try changing the reason, employee or date range."
              )
            : text(
                "ستظهر هنا الفواتير الملغاة فقط مع سبب الإلغاء ومنفّذه.",
                "Only cancelled invoices appear here, with their cancellation reason and operator."
              )}
        </p>
        {hasActiveFilters && (
          <Button
            variant="outline"
            onClick={onResetFilters}
            className="mt-4 min-h-12"
          >
            {text("مسح الفلاتر", "Clear filters")}
          </Button>
        )}
      </div>
    );
  return (
    <div className="space-y-4" dir={isRtl ? "rtl" : "ltr"}>
      <div className="milon-v8-panel flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
        <div>
          <p className="font-semibold">
            {text("الفواتير الملغاة", "Cancelled invoices")}
          </p>
          <p className="milon-v8-muted text-base">
            {text(
              uiCopy`${total.toLocaleString("en-US")} سجل تدقيق محفوظ`,
              `${total.toLocaleString("en-US")} preserved audit records`
            )}
          </p>
        </div>
        <span className="milon-v8-status--danger rounded-lg px-3 py-1 font-bold">
          {text("أرشيف فقط", "Archive only")}
        </span>
      </div>
      <div className="space-y-3 md:hidden">
        {items.map(sale => (
          <article key={sale.id} className="milon-v8-panel rounded-xl p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="break-words font-bold">
                  <bdi dir="ltr">#{sale.invoiceNumber}</bdi>
                </p>
                <p className="milon-v8-muted mt-1 break-words" dir="auto">
                  {sale.customerName || text("زبون نقدي", "Cash customer")}
                </p>
              </div>
              <VoidedAmounts sale={sale} />
            </div>
            <p
              className="milon-v8-muted mt-3 break-words text-base leading-7"
              dir="auto"
            >
              {formatItems(sale.items, language)}
            </p>
            <div className="mt-3 rounded-xl border border-[var(--milon-line)] p-3">
              <p className="milon-v8-status--danger font-semibold">
                {text("سبب الإلغاء", "Cancellation reason")}
              </p>
              <p
                className="mt-1 break-words text-base font-medium leading-7"
                dir="auto"
              >
                {sale.voidReason || text("لم يُسجل سبب", "No reason recorded")}
              </p>
            </div>
            <div className="milon-v8-muted mt-3 flex flex-wrap items-start justify-between gap-3 text-base">
              <span className="flex min-w-0 items-start gap-2">
                <UserRoundX
                  className="mt-1 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <bdi className="break-words">{sale.voidedByName}</bdi>
              </span>
              <span className="flex items-start gap-2">
                <CalendarClock
                  className="mt-1 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <bdi>{formatVoidDate(sale.voidedAt, dateLanguage ?? language)}</bdi>
              </span>
            </div>
          </article>
        ))}
      </div>
      <div className="milon-v8-panel hidden rounded-xl border border-[var(--milon-line)] md:block">
        <div
          className="milon-v8-scroll overflow-x-auto rounded-xl"
          tabIndex={0}
          role="region"
          aria-label={text(
            "جدول أرشيف الفواتير الملغاة — قابل للتمرير",
            "Cancelled invoice archive table — scrollable"
          )}
        >
          <table className="w-full min-w-[920px] text-start text-base">
            <caption className="sr-only">
              {text(
                "سجل الفواتير الملغاة: الهوية والمبالغ وأسباب الإلغاء ومنفّذه وتاريخه.",
                "Cancelled invoice records: identity, amounts, cancellation reasons, operator and date."
              )}
            </caption>
            <thead className="border-b border-[var(--milon-line)] bg-[var(--milon-header)]">
              <tr className="text-sm font-semibold">
                <th scope="col" className="px-4 py-4">
                  {text("الفاتورة", "Invoice")}
                </th>
                <th scope="col" className="px-4 py-4">
                  {text("الزبون / الأصناف", "Customer / Items")}
                </th>
                <th scope="col" className="px-4 py-4">
                  {text("المبلغ", "Amount")}
                </th>
                <th scope="col" className="px-4 py-4">
                  {text("سبب الإلغاء", "Cancellation reason")}
                </th>
                <th scope="col" className="px-4 py-4">
                  {text("نفّذ الإلغاء", "Cancelled by")}
                </th>
                <th scope="col" className="px-4 py-4">
                  {text("تاريخ الإلغاء", "Cancellation date")}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map(sale => (
                <tr
                  key={sale.id}
                  className="border-b border-[var(--milon-line)] align-top hover:bg-[var(--milon-hover)]"
                >
                  <td className="px-4 py-4 font-bold">
                    <bdi dir="ltr">#{sale.invoiceNumber}</bdi>
                  </td>
                  <td className="max-w-64 px-4 py-4">
                    <p className="break-words font-semibold" dir="auto">
                      {sale.customerName || text("زبون نقدي", "Cash customer")}
                    </p>
                    <p
                      className="milon-v8-muted mt-1 break-words leading-7"
                      dir="auto"
                    >
                      {formatItems(sale.items, language)}
                    </p>
                  </td>
                  <td className="px-4 py-4">
                    <VoidedAmounts sale={sale} />
                  </td>
                  <td className="max-w-72 px-4 py-4">
                    <p className="break-words leading-7" dir="auto">
                      {sale.voidReason ||
                        text("لم يُسجل سبب", "No reason recorded")}
                    </p>
                  </td>
                  <td className="px-4 py-4">
                    <bdi>{sale.voidedByName}</bdi>
                  </td>
                  <td className="milon-v8-muted whitespace-nowrap px-4 py-4">
                    <bdi>{formatVoidDate(sale.voidedAt, dateLanguage ?? language)}</bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {totalPages > 1 && (
        <nav
          className="flex flex-wrap items-center justify-center gap-3"
          aria-label={text(
            "صفحات أرشيف الفواتير الملغاة",
            "Cancelled invoice archive pages"
          )}
        >
          <Button
            variant="outline"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            className="min-h-11"
          >
            {isRtl ? (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            )}
            {text("السابق", "Previous")}
          </Button>
          <span className="milon-v8-muted text-base">
            {text(
              uiCopy`صفحة ${page.toLocaleString("en-US")} من ${totalPages.toLocaleString("en-US")}`,
              `Page ${page.toLocaleString("en-US")} of ${totalPages.toLocaleString("en-US")}`
            )}
          </span>
          <Button
            variant="outline"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            className="min-h-11"
          >
            {text("التالي", "Next")}
            {isRtl ? (
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </nav>
      )}
    </div>
  );
}
