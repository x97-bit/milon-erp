import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "./db";
import { router, protectedProcedure } from "./trpc";
import { requirePermission, requireStoreAdmin } from "./permissionMiddleware";
import { auditTrail } from "./middleware/auditTrail";
import { sanitizeInput } from "./schemas";
import { createExistingStockBatch, findActiveImeiConflicts, previewExistingStockRows, voidExistingStockEntry } from "./existingStock";
import { EXISTING_STOCK_MAX_IMPORT_ROWS } from "../shared/existingStock";
import { normalizeImei } from "../shared/customerPurchase";

const cell = z.union([z.string().max(600), z.number().finite(), z.null()]).optional();
const rowSchema = z.object({
  productType: cell, name: cell, model: cell, color: cell, storage: cell, category: cell, imei: cell, quantity: cell,
  unitCost: cell, currency: cell, salePriceDinar: cell, condition: cell, reason: cell, reasonNote: cell, destination: cell,
}).strict();
const rowsSchema = z.array(rowSchema).min(1).max(EXISTING_STOCK_MAX_IMPORT_ROWS);

/**
 * Every procedure is manager-only (admin / store_admin / root) on the server and
 * takes the store from the session. Inputs are .strict(): a client storeId is rejected.
 */
const managerProcedure = protectedProcedure.use(requireStoreAdmin());

const auditCreate = auditTrail({
  resource: "inventoryExistingStock", action: "create",
  getResourceId: (_input, result) => result?.batchId,
  getDetails: (input, result) => ({ items: result?.itemCount, replayed: result?.replayed, origin: Array.isArray(input?.rows) ? "excel" : "single" }),
});
const auditVoid = auditTrail({
  resource: "inventoryExistingStock", action: "status_change",
  getResourceId: (input) => input?.entryId, getDetails: (input) => ({ action: "void", reason: input?.reason }),
});

export const existingStockRouter = router({
  /** Live IMEI warning for the form: is this IMEI already active in any store? Reveals only a boolean. */
  imeiCheck: managerProcedure.input(z.object({ imei: z.string().max(60) }).strict()).query(async ({ input }) => {
    const imei = normalizeImei(input.imei);
    if (!imei) return { imei, taken: false };
    const taken = await findActiveImeiConflicts(db, [imei]);
    return { imei, taken: taken.size > 0 };
  }),

  /** Badge data for the inventory list: which of these (store-scoped) inventory rows came from a manual add. Read-only, any inventory viewer. */
  manualFlags: protectedProcedure.use(requirePermission("inventoryView")).input(z.object({ inventoryIds: z.array(z.string().min(1).max(64)).max(200) }).strict()).query(async ({ input, ctx }) => {
    if (input.inventoryIds.length === 0) return {} as Record<string, string>;
    const rows = await db.select({ inventoryId: schema.inventoryManualEntries.inventoryId, source: schema.inventoryManualEntries.source })
      .from(schema.inventoryManualEntries)
      .where(and(eq(schema.inventoryManualEntries.storeId, ctx.user.storeId), eq(schema.inventoryManualEntries.status, "active"), inArray(schema.inventoryManualEntries.inventoryId, input.inventoryIds)));
    const map: Record<string, string> = {};
    for (const row of rows) if (row.inventoryId) map[row.inventoryId] = row.source;
    return map;
  }),
  /** Single add (a batch of one). */
  create: managerProcedure.use(auditCreate).input(z.object({ requestId: z.string().min(8).max(64), item: rowSchema }).strict())
    .mutation(async ({ input, ctx }) => createExistingStockBatch({
      storeId: ctx.user.storeId, actor: { userId: ctx.user.userId, name: ctx.user.name }, rows: [input.item], origin: "single", requestId: input.requestId,
    })),

  /** Excel preview: validation + one set-based duplicate query. Writes nothing. */
  previewImport: managerProcedure.input(z.object({ rows: rowsSchema }).strict()).mutation(async ({ input }) => {
    const prepared = await previewExistingStockRows(db, input.rows);
    const rows = prepared.map((row) => ({
      index: row.index, ok: row.issues.length === 0, issues: row.issues,
      summary: row.item ? { name: row.item.name, productType: row.item.productType, imei: row.item.imei, quantity: row.item.quantity, unitCost: row.item.unitCost, currency: row.item.currency } : null,
    }));
    return { total: rows.length, errors: rows.filter((row) => !row.ok).length, canCommit: rows.every((row) => row.ok), rows };
  }),

  /** Atomic save: re-validates inside one transaction; any error saves nothing. The file's content hash is the dedup key. */
  commitImport: managerProcedure.use(auditCreate).input(z.object({ rows: rowsSchema }).strict())
    .mutation(async ({ input, ctx }) => createExistingStockBatch({
      storeId: ctx.user.storeId, actor: { userId: ctx.user.userId, name: ctx.user.name }, rows: input.rows, origin: "excel",
    })),

  void: managerProcedure.use(auditVoid).input(z.object({
    entryId: z.string().min(1).max(64),
    reason: z.string().trim().min(3, "اكتب سبب الإلغاء").max(500).transform(sanitizeInput),
  }).strict()).mutation(async ({ input, ctx }) => voidExistingStockEntry({
    storeId: ctx.user.storeId, actor: { userId: ctx.user.userId, name: ctx.user.name }, entryId: input.entryId, reason: input.reason,
  })),

  list: managerProcedure.input(z.object({ limit: z.number().int().min(1).max(200).default(100), status: z.enum(["active", "voided"]).optional() }).strict().optional())
    .query(async ({ input, ctx }) => {
      const conditions = [eq(schema.inventoryManualEntries.storeId, ctx.user.storeId)];
      if (input?.status) conditions.push(eq(schema.inventoryManualEntries.status, input.status));
      return db.select().from(schema.inventoryManualEntries).where(and(...conditions))
        .orderBy(desc(schema.inventoryManualEntries.createdAt)).limit(input?.limit ?? 100);
    }),

  audit: managerProcedure.input(z.object({ limit: z.number().int().min(1).max(200).default(100) }).strict().optional())
    .query(async ({ input, ctx }) => db.select().from(schema.inventoryManualAudit)
      .where(eq(schema.inventoryManualAudit.storeId, ctx.user.storeId))
      .orderBy(desc(schema.inventoryManualAudit.createdAt)).limit(input?.limit ?? 100)),
});
