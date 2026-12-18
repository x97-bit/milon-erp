/**
 * «إضافة مخزون موجود» — stock the store already owns, entered without a
 * purchase, supplier, debt or cash movement (opening balance, count surplus…).
 *
 * The rows still live in supplier_purchases + inventory so sales, returns,
 * exchanges, maintenance and cost-of-goods flows work unchanged. The purchase
 * row carries this reserved marker instead of a supplier; it never matches a
 * suppliers row, never changes a supplier balance and is hidden from purchase
 * lists and reports.
 *
 * Everything here is pure (no I/O) so the server, the Excel preview and the
 * unit tests share one definition of "valid row".
 */
import { isPlausibleImei, normalizeImei } from "./customerPurchase";

export const EXISTING_STOCK_SUPPLIER_ID = "__existing_stock__";
export const EXISTING_STOCK_MAX_IMPORT_ROWS = 500;
export const EXISTING_STOCK_MAX_QUANTITY = 100_000;
export const EXISTING_STOCK_JOURNAL_TYPE = "inventory_opening";
export const EXISTING_STOCK_VOID_JOURNAL_TYPE = "inventory_opening_void";
export const EXISTING_STOCK_JOURNAL_PARTY = "رصيد افتتاحي";
/** Statuses that mean "this device physically exists now" (a duplicate IMEI must be refused). */
export const EXISTING_STOCK_ACTIVE_INVENTORY_STATUSES = ["in_stock", "available", "reserved", "in_maintenance"] as const;
export const EXISTING_STOCK_ACTIVE_PURCHASE_STATUSES = ["in_stock", "in_maintenance", "pending_maintenance"] as const;

export function isExistingStockSupplierId(value: string | null | undefined): boolean {
  return value === EXISTING_STOCK_SUPPLIER_ID;
}

export const EXISTING_STOCK_PRODUCT_TYPES = ["phone", "accessory", "spare_part", "other"] as const;
export type ExistingStockProductType = (typeof EXISTING_STOCK_PRODUCT_TYPES)[number];
export const EXISTING_STOCK_CONDITIONS = ["new", "used", "needs_inspection"] as const;
export type ExistingStockCondition = (typeof EXISTING_STOCK_CONDITIONS)[number];
export const EXISTING_STOCK_REASONS = ["opening_balance", "inventory_surplus", "prior_ownership", "transfer", "other"] as const;
export type ExistingStockReason = (typeof EXISTING_STOCK_REASONS)[number];
export const EXISTING_STOCK_DESTINATIONS = ["inventory", "maintenance"] as const;
export type ExistingStockDestination = (typeof EXISTING_STOCK_DESTINATIONS)[number];
export const EXISTING_STOCK_CURRENCIES = ["IQD", "USD"] as const;
export type ExistingStockCurrency = (typeof EXISTING_STOCK_CURRENCIES)[number];

/** Distinguishing source stored on every entry (report filter + audit). */
export const EXISTING_STOCK_SOURCES = [
  "manual_opening", "stock_count_surplus", "manual_prior_ownership", "manual_transfer", "manual_other",
] as const;
export type ExistingStockSource = (typeof EXISTING_STOCK_SOURCES)[number];
export const EXISTING_STOCK_REASON_TO_SOURCE: Record<ExistingStockReason, ExistingStockSource> = {
  opening_balance: "manual_opening",
  inventory_surplus: "stock_count_surplus",
  prior_ownership: "manual_prior_ownership",
  transfer: "manual_transfer",
  other: "manual_other",
};

type Label = { ar: string; en: string };
export const EXISTING_STOCK_PRODUCT_TYPE_LABELS: Record<ExistingStockProductType, Label> = {
  phone: { ar: "هاتف", en: "Phone" },
  accessory: { ar: "اكسسوار", en: "Accessory" },
  spare_part: { ar: "قطعة غيار", en: "Spare part" },
  other: { ar: "أخرى", en: "Other" },
};
export const EXISTING_STOCK_CONDITION_LABELS: Record<ExistingStockCondition, Label> = {
  new: { ar: "جديد", en: "New" },
  used: { ar: "مستعمل", en: "Used" },
  needs_inspection: { ar: "يحتاج فحص", en: "Needs inspection" },
};
export const EXISTING_STOCK_REASON_LABELS: Record<ExistingStockReason, Label> = {
  opening_balance: { ar: "رصيد افتتاحي", en: "Opening balance" },
  inventory_surplus: { ar: "زيادة جرد", en: "Count surplus" },
  prior_ownership: { ar: "ملكية سابقة", en: "Prior ownership" },
  transfer: { ar: "نقل", en: "Transfer" },
  other: { ar: "أخرى", en: "Other" },
};
export const EXISTING_STOCK_DESTINATION_LABELS: Record<ExistingStockDestination, Label> = {
  inventory: { ar: "المخزن", en: "Warehouse" },
  maintenance: { ar: "الصيانة بعد التقييم", en: "Maintenance after assessment" },
};
export const EXISTING_STOCK_SOURCE_LABELS: Record<ExistingStockSource, Label> = {
  manual_opening: { ar: "إضافة يدوية — رصيد افتتاحي", en: "Manual — opening balance" },
  stock_count_surplus: { ar: "إضافة يدوية — زيادة جرد", en: "Manual — count surplus" },
  manual_prior_ownership: { ar: "إضافة يدوية — ملكية سابقة", en: "Manual — prior ownership" },
  manual_transfer: { ar: "إضافة يدوية — نقل", en: "Manual — transfer" },
  manual_other: { ar: "إضافة يدوية — أخرى", en: "Manual — other" },
};
export const EXISTING_STOCK_BADGE_LABEL: Label = { ar: "إضافة يدوية", en: "Manual entry" };

/** The inventory item_status a condition maps to (same vocabulary the purchase flow uses). */
export const EXISTING_STOCK_CONDITION_TO_ITEM_STATUS: Record<ExistingStockCondition, string> = {
  new: "new",
  used: "ready",
  needs_inspection: "needs_maintenance",
};

/** A validated item, ready to be posted. */
export type ExistingStockItem = {
  productType: ExistingStockProductType;
  name: string;
  model: string | null;
  color: string | null;
  storage: string | null;
  category: string | null;
  imei: string | null;
  quantity: number;
  unitCost: number;
  currency: ExistingStockCurrency;
  salePriceDinar: number;
  condition: ExistingStockCondition;
  reason: ExistingStockReason;
  reasonNote: string | null;
  destination: ExistingStockDestination;
};

/** Raw, untrusted values (form or Excel cells). */
export type ExistingStockRawRow = Partial<Record<
  "productType" | "name" | "model" | "color" | "storage" | "category" | "imei" | "quantity" | "unitCost" | "currency" |
  "salePriceDinar" | "condition" | "reason" | "reasonNote" | "destination",
  string | number | null
>>;

export type ExistingStockRowIssue = { field: string; message: string };
export type ExistingStockNormalized =
  | { ok: true; item: ExistingStockItem }
  | { ok: false; issues: ExistingStockRowIssue[] };

const fold = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/[\s_\-ـ]+/g, " ");

function buildLookup<T extends string>(labels: Record<T, Label>, extra: Record<string, T> = {}) {
  const map = new Map<string, T>();
  for (const key of Object.keys(labels) as T[]) {
    map.set(fold(key), key);
    map.set(fold(labels[key].ar), key);
    map.set(fold(labels[key].en), key);
  }
  for (const [alias, key] of Object.entries(extra)) map.set(fold(alias), key);
  return map;
}
const TYPE_LOOKUP = buildLookup(EXISTING_STOCK_PRODUCT_TYPE_LABELS, { "موبايل": "phone", "جوال": "phone", "تلفون": "phone", "قطع غيار": "spare_part", "اكسسوارات": "accessory", "إكسسوار": "accessory" });
const CONDITION_LOOKUP = buildLookup(EXISTING_STOCK_CONDITION_LABELS, { "يحتاج فحص": "needs_inspection", "needs inspection": "needs_inspection" });
const REASON_LOOKUP = buildLookup(EXISTING_STOCK_REASON_LABELS, { "اخرى": "other", "زيادة الجرد": "inventory_surplus", "رصيد افتتاحى": "opening_balance" });
const DESTINATION_LOOKUP = buildLookup(EXISTING_STOCK_DESTINATION_LABELS, { "مخزن": "inventory", "المخزون": "inventory", "صيانة": "maintenance", "الصيانة": "maintenance" });
const CURRENCY_LOOKUP = new Map<string, ExistingStockCurrency>([
  ["iqd", "IQD"], ["دينار", "IQD"], ["د.ع", "IQD"], ["usd", "USD"], ["دولار", "USD"], ["$", "USD"],
]);

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
function cleanText(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > max ? text.slice(0, max) : text;
}
function rawText(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}
function parseNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = rawText(value).replace(/[,٬\s]/g, "").replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
  if (!text || !/^-?\d+(\.\d+)?$/.test(text)) return null;
  return Number(text);
}
const hasValue = (value: unknown) => value !== null && value !== undefined && String(value).trim() !== "";

/** Spreadsheet-safe: a text cell must not start a formula. */
const FORMULA_START = /^[=+\-@]/;

export function normalizeExistingStockRow(raw: ExistingStockRawRow): ExistingStockNormalized {
  const issues: ExistingStockRowIssue[] = [];
  const fail = (field: string, message: string) => { issues.push({ field, message }); };

  // ---- type
  let productType: ExistingStockProductType = "phone";
  if (hasValue(raw.productType)) {
    const mapped = TYPE_LOOKUP.get(fold(rawText(raw.productType)));
    if (!mapped) fail("productType", `نوع غير معروف: «${cleanText(raw.productType, 40)}»`);
    else productType = mapped;
  } else fail("productType", "النوع مطلوب");

  // ---- name / model
  const model = cleanText(raw.model, 255);
  const name = cleanText(raw.name, 255) || model;
  if (!name) fail("name", "اسم المنتج أو الموديل مطلوب");
  for (const [field, value] of [["name", name], ["model", model]] as const) {
    if (value && FORMULA_START.test(value) && value !== name) fail(field, "النص لا يبدأ بـ = أو + أو - أو @");
  }
  if (name && FORMULA_START.test(name)) fail("name", "النص لا يبدأ بـ = أو + أو - أو @");

  // ---- IMEI
  const imeiText = normalizeImei(hasValue(raw.imei) ? String(raw.imei) : "");
  if (productType === "phone" && !imeiText) fail("imei", "IMEI / SN إلزامي للهاتف");
  if (imeiText && !isPlausibleImei(imeiText)) fail("imei", "IMEI / SN غير صالح (8–20 حرفاً أو رقماً)");

  // ---- quantity
  let quantity = 1;
  if (productType === "phone") {
    if (hasValue(raw.quantity) && parseNumber(raw.quantity) !== 1) fail("quantity", "كمية الهاتف دائماً 1");
  } else if (hasValue(raw.quantity)) {
    const parsed = parseNumber(raw.quantity);
    if (parsed === null || !Number.isInteger(parsed) || parsed < 1 || parsed > EXISTING_STOCK_MAX_QUANTITY) {
      fail("quantity", "الكمية يجب أن تكون عدداً صحيحاً موجباً");
    } else quantity = parsed;
  } else fail("quantity", "الكمية مطلوبة لغير الهواتف");

  // ---- currency + cost
  let currency: ExistingStockCurrency = "IQD";
  if (hasValue(raw.currency)) {
    const mapped = CURRENCY_LOOKUP.get(fold(rawText(raw.currency)));
    if (!mapped) fail("currency", "العملة يجب أن تكون IQD أو USD");
    else currency = mapped;
  }
  let unitCost = 0;
  if (!hasValue(raw.unitCost)) fail("unitCost", "الكلفة إلزامية");
  else {
    const parsed = parseNumber(raw.unitCost);
    if (parsed === null || parsed <= 0) fail("unitCost", "الكلفة يجب أن تكون رقماً موجباً");
    else if (parsed > 9_999_999_999) fail("unitCost", "الكلفة كبيرة جداً");
    else if (currency === "IQD" && !Number.isInteger(parsed)) fail("unitCost", "كلفة الدينار عدد صحيح بلا كسور");
    else if (currency === "USD" && Math.abs(parsed * 100 - Math.round(parsed * 100)) > 1e-8) fail("unitCost", "كلفة الدولار بمنزلتين عشريتين كحد أقصى");
    else unitCost = parsed;
  }

  // ---- sale price (optional, IQD whole dinars)
  let salePriceDinar = 0;
  if (hasValue(raw.salePriceDinar)) {
    const parsed = parseNumber(raw.salePriceDinar);
    if (parsed === null || parsed < 0 || !Number.isInteger(parsed) || parsed > 9_999_999_999) fail("salePriceDinar", "سعر البيع المقترح عدد صحيح غير سالب بالدينار");
    else salePriceDinar = parsed;
  }

  // ---- condition
  let condition: ExistingStockCondition = "used";
  if (!hasValue(raw.condition)) fail("condition", "الحالة مطلوبة");
  else {
    const mapped = CONDITION_LOOKUP.get(fold(rawText(raw.condition)));
    if (!mapped) fail("condition", `حالة غير معروفة: «${cleanText(raw.condition, 40)}»`);
    else condition = mapped;
  }

  // ---- reason
  let reason: ExistingStockReason = "opening_balance";
  if (!hasValue(raw.reason)) fail("reason", "السبب إلزامي");
  else {
    const mapped = REASON_LOOKUP.get(fold(rawText(raw.reason)));
    if (!mapped) fail("reason", `سبب غير معروف: «${cleanText(raw.reason, 40)}»`);
    else reason = mapped;
  }
  const reasonNote = cleanText(raw.reasonNote, 500);
  if (reason === "other" && (!reasonNote || reasonNote.length < 3)) fail("reasonNote", "السبب «أخرى» يتطلب ملاحظة");

  // ---- destination
  let destination: ExistingStockDestination = "inventory";
  if (hasValue(raw.destination)) {
    const mapped = DESTINATION_LOOKUP.get(fold(rawText(raw.destination)));
    if (!mapped) fail("destination", "التوجيه يجب أن يكون المخزن أو الصيانة");
    else destination = mapped;
  }
  if (destination === "maintenance" && productType !== "phone") fail("destination", "الصيانة الداخلية للهواتف فقط");

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    item: {
      productType, name: name as string, model, color: cleanText(raw.color, 100), storage: cleanText(raw.storage, 50),
      category: productType === "phone" ? null : cleanText(raw.category, 100),
      imei: imeiText || null, quantity, unitCost, currency, salePriceDinar, condition, reason, reasonNote, destination,
    },
  };
}

/** Stable text for hashing / duplicate-batch detection (order matters, whitespace does not). */
export function canonicalExistingStockItems(items: readonly ExistingStockItem[]): string {
  return JSON.stringify(items.map((item) => [
    item.productType, item.name, item.model, item.color, item.storage, item.category, item.imei, item.quantity,
    item.unitCost, item.currency, item.salePriceDinar, item.condition, item.reason, item.reasonNote, item.destination,
  ]));
}

/** Total cost per currency (never mixed). */
export function sumExistingStockCost(items: readonly Pick<ExistingStockItem, "quantity" | "unitCost" | "currency">[]) {
  let iqd = 0;
  let usdCents = 0;
  for (const item of items) {
    if (item.currency === "USD") usdCents += Math.round(item.unitCost * 100) * item.quantity;
    else iqd += item.unitCost * item.quantity;
  }
  return { iqd, usd: usdCents / 100 };
}

/** Header names used by the downloadable Excel template (Arabic first, English in the second row note). */
export const EXISTING_STOCK_TEMPLATE_COLUMNS: ReadonlyArray<{ key: keyof ExistingStockRawRow; ar: string; en: string; width: number }> = [
  { key: "productType", ar: "النوع", en: "type", width: 14 },
  { key: "name", ar: "الاسم", en: "name", width: 24 },
  { key: "model", ar: "الموديل", en: "model", width: 22 },
  { key: "color", ar: "اللون", en: "color", width: 12 },
  { key: "storage", ar: "السعة", en: "storage", width: 10 },
  { key: "category", ar: "الفئة", en: "category", width: 14 },
  { key: "imei", ar: "IMEI أو SN", en: "imei", width: 20 },
  { key: "quantity", ar: "الكمية", en: "quantity", width: 9 },
  { key: "unitCost", ar: "الكلفة", en: "cost", width: 12 },
  { key: "currency", ar: "العملة", en: "currency", width: 9 },
  { key: "salePriceDinar", ar: "سعر البيع المقترح", en: "sale price", width: 16 },
  { key: "condition", ar: "الحالة", en: "condition", width: 14 },
  { key: "reason", ar: "السبب", en: "reason", width: 14 },
  { key: "reasonNote", ar: "ملاحظة السبب", en: "reason note", width: 24 },
  { key: "destination", ar: "التوجيه", en: "destination", width: 12 },
];

/** Maps an Excel header (Arabic or English, any case) to a raw-row key. */
export function existingStockColumnKey(header: string): keyof ExistingStockRawRow | null {
  const wanted = fold(header);
  for (const column of EXISTING_STOCK_TEMPLATE_COLUMNS) {
    if (fold(column.ar) === wanted || fold(column.en) === wanted || fold(String(column.key)) === wanted) return column.key;
  }
  return null;
}
