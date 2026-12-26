import { TRPCError } from "@trpc/server";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

/** Read-only adapter. Caller must authorize inventoryView before invoking it. */
export const POS_STOCK_PAGE_SIZE = 50;
const productType = z.enum(["phone", "accessory", "spare_part", "other"]);
export const posInventorySearchInput = z.object({
  query: z.string().trim().max(255).default(""),
  productType: productType.optional(),
  cursor: z.object({ rank: z.number().int().min(0).max(3), id: z.string().min(1).max(64) }).strict().optional(),
}).strict();
export const posInventoryExactInput = z.object({ code: z.string().trim().min(1).max(100) }).strict();
export type PosInventorySearchInput = z.infer<typeof posInventorySearchInput>;
export type PosInventoryResultRow = {
  id: string; name: string; model: string | null; color: string | null;
  imei: string | null; barcode: string | null; sku: string | null; storage: string | null;
  productType: string; quantity: number; reservedQuantity: number;
  salePriceDinar: number; purchasePriceDinar: number; totalCostDinar: number;
  imageUrl: string | null;
};
type Executor = { execute: (query: SQL) => PromiseLike<unknown> };
const rowsOf = (result: unknown): Record<string, unknown>[] => {
  if (!Array.isArray(result)) throw new Error("POS_STOCK_RESULT_INVALID");
  return (Array.isArray(result[0]) ? result[0] : result) as Record<string, unknown>[];
};
function storeScope(storeId: string) {
  if (!storeId || storeId !== storeId.trim() || storeId === "default") throw new TRPCError({ code: "FORBIDDEN", message: "اختر متجراً فعّالاً" });
  return sql`i.store_id = ${storeId} AND i.status = 'in_stock'
    AND GREATEST(0, COALESCE(i.quantity, 0) - COALESCE(i.reserved_quantity, 0)) > 0
    AND (CASE WHEN i.product_type = 'phone' OR COALESCE(i.imei,'') <> '' THEN i.quantity = 1 AND i.reserved_quantity = 0 ELSE TRUE END)
    AND COALESCE(i.item_status,'') NOT IN ('in_maintenance','needs_maintenance')
    AND NOT EXISTS (SELECT 1 FROM maintenance m WHERE m.store_id = i.store_id
      AND (m.purchase_id = i.purchase_id OR m.inventory_id = i.id) AND m.status NOT IN ('completed', 'cancelled'))`;
}
export function normalizePosSearch(value: string): string {
  return value.trim().toLowerCase().replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0));
}
function normalized(column: string): SQL {
  // Identifiers are compile-time literals only; user text is always bound.
  let expression = sql`LOWER(TRIM(COALESCE(${sql.raw(column)}, '')))`;
  for (const digits of ["٠١٢٣٤٥٦٧٨٩", "۰۱۲۳۴۵۶۷۸۹"]) {
    [...digits].forEach((digit, index) => { expression = sql`REPLACE(${expression}, ${digit}, ${String(index)})`; });
  }
  return expression;
}
const projection = sql.raw(`i.id, i.name, i.model, i.color, i.imei, i.barcode, i.sku, i.storage,
  i.product_type AS productType, i.quantity, i.reserved_quantity AS reservedQuantity,
  i.sale_price_dinar AS salePriceDinar, i.purchase_price_dinar AS purchasePriceDinar,
  i.total_cost_dinar AS totalCostDinar, i.image_url AS imageUrl`);
const types: Record<string, string> = { phone: "phone", هاتف: "phone", مۆبایل: "phone", accessory: "accessory", إكسسوار: "accessory", "ئێکسسوارات": "accessory", spare_part: "spare_part", "spare part": "spare_part", "قطع غيار": "spare_part", "پارچەی یەدەگ": "spare_part", other: "other", أخرى: "other", "هی تر": "other" };
export function buildPosInventorySearchSql(storeId: string, input: PosInventorySearchInput): SQL {
  const parsed = posInventorySearchInput.parse(input);
  const q = normalizePosSearch(parsed.query);
  const codes = ["i.imei", "i.barcode", "i.sku"].map(normalized);
  const names = ["i.name", "i.model"].map(normalized);
  const fields = [...names, ...["i.color", "i.storage", "i.product_type", "i.category"].map(normalized)];
  const any = (parts: SQL[]) => sql`(${sql.join(parts, sql` OR `)})`;
  const exact = any(codes.map(column => sql`${column} = ${q}`));
  const prefix = any(names.map(column => sql`LEFT(${column}, CHAR_LENGTH(${q})) = ${q}`));
  const text = any([...fields.map(column => sql`LOCATE(${q}, ${column}) > 0`), ...(types[q] ? [sql`i.product_type = ${types[q]}`] : [])]);
  const codePart = any(codes.map(column => sql`LOCATE(${q}, ${column}) > 0`));
  const rank = q ? sql`CASE WHEN ${exact} THEN 0 WHEN ${prefix} THEN 1 WHEN ${text} THEN 2 ELSE 3 END` : sql`0`;
  const match = q ? sql`AND (${exact} OR ${text} OR ${codePart})` : sql``;
  const type = parsed.productType ? sql`AND i.product_type = ${parsed.productType}` : sql``;
  const cursor = parsed.cursor ? sql`WHERE (page.searchRank > ${parsed.cursor.rank} OR (page.searchRank = ${parsed.cursor.rank} AND page.id > ${parsed.cursor.id}))` : sql``;
  return sql`SELECT * FROM (SELECT ${projection}, ${rank} AS searchRank FROM inventory i
    WHERE ${storeScope(storeId)} ${type} ${match}) page ${cursor}
    ORDER BY page.searchRank ASC, page.id ASC LIMIT ${sql.raw(String(POS_STOCK_PAGE_SIZE + 1))}`;
}
function dto(row: Record<string, unknown>): PosInventoryResultRow {
  const text = (key: string) => row[key] == null ? null : String(row[key]);
  const number = (key: string) => {
    const value = Number(row[key]);
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("POS_STOCK_RESULT_INVALID");
    return value;
  };
  return { id: String(row.id), name: String(row.name), model: text("model"), color: text("color"),
    imei: text("imei"), barcode: text("barcode"), sku: text("sku"), storage: text("storage"),
    productType: String(row.productType), quantity: number("quantity"), reservedQuantity: number("reservedQuantity"),
    salePriceDinar: number("salePriceDinar"), purchasePriceDinar: number("purchasePriceDinar"), totalCostDinar: number("totalCostDinar"), imageUrl: text("imageUrl") };
}
export async function searchPosInventory(executor: Executor, storeId: string, input: PosInventorySearchInput) {
  const raw = rowsOf(await executor.execute(buildPosInventorySearchSql(storeId, input)));
  if (raw.length > POS_STOCK_PAGE_SIZE + 1) throw new Error("POS_STOCK_RESULT_INVALID");
  const selected = raw.slice(0, POS_STOCK_PAGE_SIZE);
  const tail = selected.at(-1);
  return { rows: selected.map(dto), nextCursor: raw.length > POS_STOCK_PAGE_SIZE && tail
    ? { rank: Number(tail.searchRank), id: String(tail.id) } : null };
}
export async function findPosInventoryExact(executor: Executor, storeId: string, input: z.infer<typeof posInventoryExactInput>) {
  const { code } = posInventoryExactInput.parse(input);
  const wanted = normalizePosSearch(code);
  const matches = ["i.imei", "i.barcode", "i.sku"].map(column => sql`${normalized(column)} = ${wanted}`);
  const raw = rowsOf(await executor.execute(sql`SELECT ${projection} FROM inventory i WHERE ${storeScope(storeId)}
    AND (${sql.join(matches, sql` OR `)}) ORDER BY i.id ASC LIMIT 2`));
  if (raw.length > 1) throw new TRPCError({ code: "CONFLICT", message: "الرمز يطابق أكثر من صنف؛ اختر الصنف من البحث" });
  return raw.length ? dto(raw[0]) : null;
}

export const posCartInput=z.object({ids:z.array(z.string().min(1).max(64)).min(1).max(200)}).strict();
export async function readPosCart(executor:Executor,storeId:string,input:z.infer<typeof posCartInput>){
  const ids=[...new Set(posCartInput.parse(input).ids)];
  const result=await executor.execute(sql`SELECT ${projection} FROM inventory i WHERE ${storeScope(storeId)}
    AND i.id IN (${sql.join(ids.map(id=>sql`${id}`),sql`, `)}) LIMIT 200`);
  return rowsOf(result).map(dto);
}
