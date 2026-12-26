import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { sorani } from "@/lib/sorani";
import { describeQueryFailure } from "@shared/sessionExpiry";
import { amountInWords, arabicLines, arabicUnits, PRODUCT_TYPE_LABELS, SALE_TYPE_LABELS, productDetail, searchStock, searchStockWindow, searchStockWithTypeLabels, type PosSaleType, type PosStockRow } from "./posLogic";
import { soraniAmountInWords, soraniLines, soraniUnits } from "./ckbNumbers";

const PRODUCT_EN: Record<string, string> = { phone: "Phone", accessory: "Accessory", spare_part: "Spare part", other: "Other" };
const SALE_EN: Record<PosSaleType, string> = { cash: "Cash", credit: "Credit (debt)", partial: "Partial", installment: "Installment", delivery: "Delivery" };
const UNDER_TWENTY = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** Spells the already-computed integer display value. Never calculates a price,
 * discount, exchange rate, balance, rounding rule, or financial payload. */
export function spellEnglishInteger(value: string): string {
  const number = Number(value.replaceAll(",", ""));
  if (!Number.isSafeInteger(number) || number < 0) return value;
  const spell = (n: number): string => {
    if (n < 20) return UNDER_TWENTY[n];
    if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${UNDER_TWENTY[n % 10]}` : "");
    if (n < 1000) return `${UNDER_TWENTY[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${spell(n % 100)}` : ""}`;
    for (const [scale, label] of [[1_000_000_000_000, "trillion"], [1_000_000_000, "billion"], [1_000_000, "million"], [1000, "thousand"]] as const) {
      if (n >= scale) return `${spell(Math.floor(n / scale))} ${label}${n % scale ? `${n % scale < 100 ? " and " : " "}${spell(n % scale)}` : ""}`;
    }
    return String(n);
  };
  const result = spell(number);
  return result[0].toUpperCase() + result.slice(1);
}
export function usePosPresentation() {
  const { locale, language, text } = useWorkspaceLanguage();
  const productTypeLabel = (type: string) => text(PRODUCT_TYPE_LABELS[type] || "—", PRODUCT_EN[type] || type);
  const searchRows = <T extends PosStockRow,>(rows: readonly T[], query: string, limit = 8, type = "all"): T[] => {
    if (locale === "ckb") {
      const labels = Object.fromEntries(Object.entries(PRODUCT_TYPE_LABELS).map(([key, label]) => [key, sorani(label)]));
      return searchStockWithTypeLabels(rows, query, labels, limit, type);
    }
    const alias = language === "en" ? Object.entries(PRODUCT_EN).find(([, label]) => label.toLowerCase() === query.trim().toLowerCase())?.[0] : undefined;
    return searchStock(rows, alias ? PRODUCT_TYPE_LABELS[alias] : query, limit, type);
  };
  return {
    searchRows,
    searchWindow: <T extends PosStockRow,>(rows: readonly T[], query: string, offset: number, limit: number, type = "all") => {
      const labels = locale === "ckb"
        ? Object.fromEntries(Object.entries(PRODUCT_TYPE_LABELS).map(([key, label]) => [key, sorani(label)]))
        : language === "en" ? PRODUCT_EN : {};
      return searchStockWindow(rows, query, labels, offset, limit, type);
    },
    lineCount: (n: number) => locale === "ckb" ? soraniLines(n) : text(arabicLines(n), `${n} ${n === 1 ? "item" : "items"}`),
    unitCount: (n: number) => locale === "ckb" ? soraniUnits(n) : text(arabicUnits(n), `${n} ${n === 1 ? "unit" : "units"}`),
    saleTypeLabel: (type: PosSaleType) => text(SALE_TYPE_LABELS[type], SALE_EN[type]),
    productTypeLabel,
    detail: (row: PosStockRow) => {
      const original = productDetail(row);
      if (locale === "ckb") {
        // Translate only the generated enum label, not product attributes.
        const parts = [row.color, row.storage].filter(Boolean);
        if ((row.productType || "phone") === "phone" && row.imei) parts.push(`IMEI …${row.imei.slice(-6)}`);
        else if (PRODUCT_TYPE_LABELS[row.productType || "other"]) parts.push(productTypeLabel(row.productType || "other"));
        return parts.join(" · ");
      }
      const type = row.productType || "phone";
      if (language === "ar") return original;
      const label = PRODUCT_TYPE_LABELS[type];
      return label ? original.split(" · ").map((part) => part === label ? PRODUCT_EN[type] || part : part).join(" · ") : original;
    },
    words: (n: number) => locale === "ckb" ? soraniAmountInWords(n) : language === "ar" ? amountInWords(n) : `${spellEnglishInteger(new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n))} Iraqi dinars`,
    queryFailure: (error: unknown, fallback: string) => {
      const result = describeQueryFailure(error, fallback);
      if (locale === "ckb") return sorani(result);
      if (language === "ar") return result;
      if (result === "الخادم غير متاح مؤقتاً. أعد المحاولة بعد لحظات.") return "The server is temporarily unavailable. Try again shortly.";
      if (result === "انقطع الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.") return "Connection lost. Check your internet connection before retrying.";
      const code = (error as { data?: { code?: string } })?.data?.code;
      if (code === "FORBIDDEN") return "Access denied by the server. Check your permission before retrying.";
      if (code === "TOO_MANY_REQUESTS") return "Too many requests. Wait before retrying.";
      return result;
    },
  };
}
