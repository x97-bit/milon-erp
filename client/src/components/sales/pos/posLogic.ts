/**
 * Pure logic for the cashier-style "new sale" screen (no React, fully testable).
 * Money rules mirror the server (salesRouter): line total = unit price × quantity,
 * percentage discounts round to the dinar, a fixed discount never exceeds the subtotal.
 */
import { calculateSaleStockBalance } from "@/components/sales/SaleStockBalance";

export type PosDiscountType = "percentage" | "fixed";
export type PosSaleType = "cash" | "credit" | "partial" | "installment" | "delivery";
export type PosPaymentMethod = "cash" | "electronic";

export const PRODUCT_TYPE_LABELS: Record<string, string> = {
  phone: "هاتف",
  accessory: "إكسسوار",
  spare_part: "قطع غيار",
  other: "أخرى",
};

export const SALE_TYPE_LABELS: Record<PosSaleType, string> = {
  cash: "نقدي",
  credit: "بالأجل (دين)",
  partial: "جزئي",
  installment: "أقساط",
  delivery: "توصيل",
};

// ───────────────────────────────────────────────────────────── totals

export type PosLine = { priceDinar: number; quantity?: number | null };
export type PosTotals = { subtotal: number; units: number; discount: number; net: number };

export function computeSaleTotals(lines: readonly PosLine[], discountType: PosDiscountType, discountValue: number): PosTotals {
  let subtotal = 0;
  let units = 0;
  for (const line of lines) {
    const quantity = line.quantity || 1;
    subtotal += (line.priceDinar || 0) * quantity;
    units += quantity;
  }
  let discount = 0;
  if (discountValue > 0) {
    discount = discountType === "percentage"
      ? Math.round((subtotal * Math.min(discountValue, 100)) / 100)
      : Math.min(discountValue, subtotal);
  }
  return { subtotal, units, discount, net: subtotal - discount };
}

/** Change to hand back for a cash sale, or the shortfall when too little was received. */
export function cashChange(net: number, received: number | null): { kind: "none" } | { kind: "change"; amount: number } | { kind: "short"; amount: number } {
  if (received === null || !Number.isFinite(received)) return { kind: "none" };
  if (received >= net) return { kind: "change", amount: received - net };
  return { kind: "short", amount: net - received };
}

/** Monthly instalment the server will create: ceil((net − down) / months). */
export function installmentMonthly(net: number, downPayment: number, months: number): number | null {
  if (!(months > 0)) return null;
  const remaining = Math.max(0, net - Math.max(0, downPayment));
  return Math.ceil(remaining / months);
}

// ───────────────────────────────────────────────────────────── stock

export type PosStockRow = {
  id: string;
  name?: string | null;
  model?: string | null;
  color?: string | null;
  imei?: string | null;
  barcode?: string | null;
  storage?: string | null;
  productType?: string | null;
  quantity?: number | null;
  reservedQuantity?: number | null;
  salePriceDinar?: number | null;
  purchasePriceDinar?: number | null;
  totalCostDinar?: number | null;
  imageUrl?: string | null;
};

/**
 * Product photo address safe to put in <img src>: same-origin paths, http(s),
 * inline image data or blob previews. Anything else (empty, javascript:, junk)
 * returns null so the screen falls back to the product-type icon.
 */
export function productImageSrc(url: string | null | undefined): string | null {
  const value = (url || "").trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value) || (value.startsWith("/") && !value.startsWith("//"))) return value;
  if (/^data:image\/(png|jpe?g|webp|gif|avif);/i.test(value) || value.startsWith("blob:")) return value;
  return null;
}

/** Most units of this row one sale may take (phones are serialised: one unit). */
export function maxSellable(row: PosStockRow | undefined | null): number {
  if (!row) return 0;
  return calculateSaleStockBalance({ productType: row.productType, quantity: row.quantity, reservedQuantity: row.reservedQuantity }).availableStock;
}

/** Unit cost used for the below-cost warning (landed cost first, then purchase price). */
export function unitCost(row: PosStockRow | undefined | null): number {
  return (row?.totalCostDinar || row?.purchasePriceDinar || 0);
}

export function displayName(row: { name?: string | null; model?: string | null } | undefined | null): string {
  return row?.name || row?.model || "-";
}

/** Second line under a product name: colour, storage and the IMEI tail or type. */
export function productDetail(row: PosStockRow): string {
  const parts: string[] = [];
  if (row.color) parts.push(row.color);
  if (row.storage) parts.push(row.storage);
  if ((row.productType || "phone") === "phone" && row.imei) parts.push(`IMEI …${row.imei.slice(-6)}`);
  else parts.push(PRODUCT_TYPE_LABELS[row.productType || "other"] || "");
  return parts.filter(Boolean).join(" · ");
}

const norm = (value: string | null | undefined) => (value || "").trim().toLowerCase();

/** Scanner / typed code that equals a row's IMEI or barcode exactly. */
export function findByExactCode<T extends PosStockRow>(rows: readonly T[], code: string): T | undefined {
  const wanted = norm(code);
  if (!wanted) return undefined;
  return rows.find((row) => norm(row.imei) === wanted || norm(row.barcode) === wanted);
}

/**
 * Search the sellable stock by name, model, colour, IMEI, barcode or type.
 * Exact codes first, then names that start with the query, then other matches.
 */
export function searchStock<T extends PosStockRow>(rows: readonly T[], query: string, limit = 8, type: string = "all"): T[] {
  return searchStockWithTypeLabels(rows, query, {}, limit, type);
}

/** Presentation aliases only; rows, ranking, filters and scanner data stay unchanged. */
export function searchStockWithTypeLabels<T extends PosStockRow>(rows: readonly T[], query: string, labels: Readonly<Record<string, string>>, limit = 8, type: string = "all"): T[] {
  const q = norm(query);
  const pool = type === "all" ? rows : rows.filter((row) => (row.productType || "phone") === type);
  if (!q) return pool.slice(0, limit);
  const scored: { row: T; score: number; index: number }[] = [];
  pool.forEach((row, index) => {
    const name = norm(row.name);
    const model = norm(row.model);
    const codes = [norm(row.imei), norm(row.barcode)];
    let score = -1;
    if (codes.includes(q)) score = 0;
    else if (name.startsWith(q) || model.startsWith(q)) score = 1;
    else if ([name, model, norm(row.color), norm(row.storage), PRODUCT_TYPE_LABELS[row.productType || ""] || "", norm(labels[row.productType || "phone"])].some((v) => v.includes(q))) score = 2;
    else if (codes.some((c) => c && c.includes(q))) score = 3;
    if (score >= 0) scored.push({ row, score, index });
  });
  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  return scored.slice(0, limit).map((s) => s.row);
}

// ───────────────────────────────────────────────────────────── keypad

export const KEYPAD_MAX_DIGITS = 10;

export type MoneyTextRejection = "negative" | "fraction" | "grouping";
const MINUS_SIGNS = /[-\u2010-\u2015\u2212\uFE63\uFF0D]/;
const GROUP_SEPARATORS = /[,\u066C\u060C]/g;
const DECIMAL_SEPARATORS = /[.\u066B]/g;

/**
 * Parse pasted or typed monetary text into whole-unit digits (UIX-04, Batch 8).
 * Arabic-Indic (٠-٩) and Persian (۰-۹) digits are normalised first. A thousands separator is accepted only
 * in a recognised grouping (12,500 / ١٢٬٥٠٠). A decimal separator is accepted only when every digit after it
 * is zero (100.00). Anything that would change the amount is REJECTED instead of being rewritten:
 * "100.50" is not 10050, and "-500" is not 500. Letters and spaces are ignored, as before.
 */
export function parseMoneyDigits(value: string): { digits: string } | { rejected: MoneyTextRejection } {
  let text = (value || "")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s\u00A0\u202F'\u2019]/g, "");
  if (MINUS_SIGNS.test(text)) return { rejected: "negative" };
  text = text.replace(/[^0-9,.\u066B\u066C\u060C]/g, "");
  const decimals = text.match(DECIMAL_SEPARATORS) || [];
  let whole = text;
  if (decimals.length) {
    if (decimals.length > 1) return { rejected: "fraction" };
    const [head, tail] = text.split(/[.\u066B]/);
    if (!/^0*$/.test(tail || "")) return { rejected: "fraction" };
    whole = head;
  }
  if (/[,\u066C\u060C]/.test(whole)) {
    if (!/^\d{1,3}(?:[,\u066C\u060C]\d{3})+$/.test(whole)) return { rejected: "grouping" };
    whole = whole.replace(GROUP_SEPARATORS, "");
  }
  return { digits: whole.replace(/^0+(?=\d)/, "") };
}

/**
 * Whole-number field filter. Returns the cleaned digits, or `previous` when the text would change the
 * amount (negative, fractional or malformed grouping), so a bad paste never alters the value silently.
 */
export function digitsOnly(value: string, maxLength = KEYPAD_MAX_DIGITS, previous = ""): string {
  const parsed = parseMoneyDigits(value);
  if ("rejected" in parsed) return previous;
  return parsed.digits.slice(0, maxLength);
}
/** Highest unit price the server accepts (saleItemSchema.priceDinar max). */
export const MAX_UNIT_PRICE_IQD = 2_000_000_000;

/** Number-entry buffer used by the on-screen keypad and the keyboard digits. */
export function applyKeypadKey(entry: string, key: string): string {
  if (/^\d$/.test(key)) {
    const base = entry === "0" ? "" : entry;
    return base.length >= KEYPAD_MAX_DIGITS ? entry : base + key;
  }
  if (key === "000") return entry && entry.length + 3 <= KEYPAD_MAX_DIGITS ? entry + "000" : entry;
  if (key === "back") return entry.slice(0, -1);
  if (key === "clear") return "";
  return entry;
}

// ───────────────────────────────────────────────────────────── Arabic wording

export const formatIQD = (value: number) => Math.round(value || 0).toLocaleString("en-US");

function countWord(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  const r = n % 100;
  return `${n} ${r >= 3 && r <= 10 ? few : many}`;
}
/** "صنف واحد", "صنفان", "3 أصناف", "12 صنفاً". */
export const arabicLines = (n: number) => countWord(n, "صنف واحد", "صنفان", "أصناف", "صنفاً");
/** "قطعة واحدة", "قطعتان", "3 قطع", "12 قطعة". */
export const arabicUnits = (n: number) => countWord(n, "قطعة واحدة", "قطعتان", "قطع", "قطعة");

const ONES = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة"];
const TEENS = ["عشرة", "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر", "خمسة عشر", "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر"];
const TENS = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const HUNDREDS = ["", "مائة", "مئتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة"];
const SCALES = [
  { value: 1e9, one: "مليار", two: "ملياران", many: "مليارات" },
  { value: 1e6, one: "مليون", two: "مليونان", many: "ملايين" },
  { value: 1e3, one: "ألف", two: "ألفان", many: "آلاف" },
];

function belowHundred(n: number): string {
  if (n < 10) return ONES[n];
  if (n < 20) return TEENS[n - 10];
  const unit = n % 10;
  return unit ? `${ONES[unit]} و${TENS[Math.floor(n / 10)]}` : TENS[Math.floor(n / 10)];
}
function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(HUNDREDS[h]);
  if (r) parts.push(belowHundred(r));
  return parts.join(" و");
}
function scaleCount(count: number, scale: (typeof SCALES)[number]): string {
  if (count === 1) return scale.one;
  if (count === 2) return scale.two;
  const h = Math.floor(count / 100);
  const r = count % 100;
  // "مئتا ألف" (construct state), "ثلاثمائة ألف".
  if (r === 0) return `${h === 2 ? "مئتا" : HUNDREDS[h]} ${scale.one}`;
  // Cheque wording: "مائة وواحد ألف", "مئتان واثنان ألف".
  if (h && (r === 1 || r === 2)) return `${HUNDREDS[h]} و${ONES[r]} ${scale.one}`;
  if (r >= 3 && r <= 10) return `${belowThousand(count)} ${scale.many}`;
  return `${belowThousand(count)} ${scale.one}`;
}

/** Iraqi cheque wording: 25000 → "خمسة وعشرون ألف دينار عراقي فقط لا غير". */
export function amountInWords(amount: number): string {
  let n = Math.round(Math.abs(amount || 0));
  if (!n) return "صفر دينار عراقي";
  const parts: string[] = [];
  for (const scale of SCALES) {
    const count = Math.floor(n / scale.value);
    if (!count) continue;
    n -= count * scale.value;
    parts.push(scaleCount(count, scale));
  }
  if (n) parts.push(belowThousand(n));
  return `${parts.join(" و")} دينار عراقي فقط لا غير`;
}
