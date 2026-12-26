import { z } from "zod";
import { db, schema } from "./db";
import { lockStoreFinance } from "./storeFinanceLock";
import { eq, desc, sql, and, gte, lte, like, or, count, inArray, getTableColumns } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure, adminProcedure } from "./trpc";
import { restoreSupplierReceipt } from "./supplierReceiptCorrection";
import { requirePermission, requireStoreAdmin, userHasPermission } from "./permissionMiddleware";
import { exportRateLimit, bulkOperationRateLimit } from "./middleware/trpcRateLimit";
import { auditBackupExport, auditBackupImport } from "./middleware/auditTrail";
import { logAuditEvent } from "./auth";
import { restoreInventoryTrash } from "./inventoryTrashRestore";
import { collectMissingParents, collectRelationshipShapeProblems, describeRelationshipProblems, unresolvedRelations } from "./backupRelationships";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { ACTIVE_INVENTORY_STATUSES, ACTIVE_PURCHASE_STATUSES, assertImeisAvailable, assertImportedImeisAvailable, collectImportedActiveImeis, normalizeImei } from "./imeiGuard";
import { assertStoreClearableForPortableImport } from "./backupClearGuard";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { assertPortableCustomerDirectoryPayload, CUSTOMER_DIRECTORY_BACKUP_VERSION, PORTABLE_CUSTOMER_COLUMNS, readCustomerDirectoryBackupShape } from "./backupCustomerDirectory";
import { customerProfileBackupColumns } from "./customerFinancialSchema";
import { assertPortablePartyPayload, readPartyBackupShape } from "./backupPartyDirectory";
import { assertPortableFinancialClosure, assertPortableRowValues, assertPortableComposites } from "./backupValidation";
import { operationRequestId, withOperation } from "./operationReceipt";

// ============ BACKUP, TRASH & AUDIT LOG ROUTER ============

type BackupRow = Record<string, unknown>;

const UNSAFE_BACKUP_KEYS = new Set(["__proto__", "prototype", "constructor"]);

/**
 * Downloadable backups are portable operational exports, not an identity
 * recovery mechanism: their import schema has never accepted users. Keep a
 * second redaction boundary here so a future change to the user projection
 * cannot accidentally publish a password field.
 */
export function redactBackupUserCredentials<T extends object>(user: T): Omit<T, "password" | "passwordHash"> {
  const { password: _password, passwordHash: _passwordHash, ...safeUser } = user as T & {
    password?: unknown;
    passwordHash?: unknown;
  };
  return safeUser;
}

/** The downloadable backup user contract intentionally excludes credentials. */
export const BACKUP_USER_EXPORT_COLUMNS = {
  id: schema.users.id,
  openId: schema.users.openId,
  storeId: schema.users.storeId,
  employeeId: schema.users.employeeId,
  name: schema.users.name,
  email: schema.users.email,
  loginMethod: schema.users.loginMethod,
  role: schema.users.role,
  createdAt: schema.users.createdAt,
  updatedAt: schema.users.updatedAt,
  lastSignedIn: schema.users.lastSignedIn,
  username: schema.users.username,
  displayName: schema.users.displayName,
  isActive: schema.users.isActive,
  lastLogin: schema.users.lastLogin,
  storeName: schema.users.storeName,
  logoUrl: schema.users.logoUrl,
};

/**
 * Backups are imported as untrusted JSON. Keep this deliberately conservative:
 * only JSON-like values and plain objects are accepted, and pollution keys or
 * accessors are never read or copied into Drizzle values.
 */
function isSafeBackupValue(value: unknown, seen = new WeakSet<object>(), depth = 0): boolean {
  if (depth > 32) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);

  if (Array.isArray(value)) {
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key === "string" && UNSAFE_BACKUP_KEYS.has(key)) return false;
    }
    return value.every((item) => isSafeBackupValue(item, seen, depth + 1));
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;

  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || UNSAFE_BACKUP_KEYS.has(key)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return false;
    if (!isSafeBackupValue(descriptor.value, seen, depth + 1)) return false;
  }

  return true;
}

function isSafeBackupRow(value: unknown): value is BackupRow {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) && isSafeBackupValue(value);
}

function withCallerStoreId(row: unknown, storeId: string): BackupRow {
  if (!isSafeBackupRow(row)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "بيانات النسخة الاحتياطية غير صالحة" });
  }
  // This assignment is intentionally last: supplied storeId values are never trusted.
  return { ...row, storeId };
}

function parseTrashPayload(serialized: string, field: string): unknown {
  try {
    const parsed = JSON.parse(serialized);
    if (!isSafeBackupValue(parsed)) {
      throw new Error("unsafe payload");
    }
    return parsed;
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: `بيانات ${field} غير صالحة` });
  }
}

const backupImportInputSchema = z.unknown().superRefine((value, issueCtx) => {
  if (!isSafeBackupRow(value)) {
    issueCtx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "بيانات النسخة الاحتياطية يجب أن تكون كائنات عادية وآمنة",
    });
  }
  if (isSafeBackupRow(value)) {
    try { assertPortableCustomerDirectoryPayload(value); assertPortablePartyPayload(value); }
    catch {
      issueCtx.addIssue({ code: z.ZodIssueCode.custom,
        message: "نسخة غير مدعومة أو تحتوي ملفات عملاء وأطراف وروابط حسابات لا يحفظها الاستيراد المحمول؛ استخدم الاستعادة الكاملة المشفرة" });
    }
  }
  if (isSafeBackupRow(value) && isSafeBackupRow(value.data) && Object.keys(value.data).some(key => [
    "debts", "debtpayments", "debttransactions", "installments", "installmentpayments", "installmenttransactions", "deliverytransactions", "deliverycompanies", "cashregistertransactions", "cashregistersessions", "journalentries", "financialreversals", "xmoperationreceipts", "operationreceipts",
  ].includes(key.replace(/[_-]/g, "").toLowerCase()))) {
    issueCtx.addIssue({ code: z.ZodIssueCode.custom, message: "أدلة التمويل والنقد وإيصالات العمليات لا يستعيدها العقد المحمول؛ استخدم الاستعادة الكاملة" });
  }
  // Portable backups are an intentionally partial operational format. A
  // correction needs its complete raw-attendance sources, so reject both
  // serialized naming conventions during input validation, before import can
  // enter its transaction or honor clearExisting.
  if (isSafeBackupRow(value) && isSafeBackupRow(value.data) &&
      Object.keys(value.data).some(key => [
        "attendance_checkout_corrections", "attendanceCheckoutCorrections",
        "attendance_full_day_approvals", "attendanceFullDayApprovals",
      ].includes(key))) {
    issueCtx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "تصحيحات البصمة تحتاج مصادر الحضور كاملة؛ استخدم النسخة الكاملة لاستعادتها دون فقد الأثر",
    });
  }
}).pipe(z.object({
  data: z.object({
    suppliers: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
    supplierPurchases: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
    supplierPayments: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
    customerPurchases: z.array(z.record(z.string(), z.unknown())).max(5000).optional(),
    purchasePaymentTerms: z.array(z.record(z.string(), z.unknown())).max(20000).optional(),
    inventory: z.array(z.record(z.string(), z.unknown())).max(5000).optional(),
    maintenance: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
    sales: z.array(z.record(z.string(), z.unknown())).max(5000).optional(),
    saleItems: z.array(z.record(z.string(), z.unknown())).max(10000).optional(),
    externalMaintenance: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
    returns: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
    exchanges: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
    settings: z.array(z.record(z.string(), z.unknown())).max(200).optional(),
  }),
  clearExisting: z.boolean().default(false),
  requestId: operationRequestId.optional(),
}));

export const trashRouter = router({
  list: protectedProcedure.use(requirePermission("trashAccess")).query(async ({ input, ctx }) => {
    const items = await db.select().from(schema.trash)
      .where(eq(schema.trash.storeId, ctx.user.storeId))
      .orderBy(desc(schema.trash.deletedAt));
    
    return items.map(item => ({
      ...item,
      itemData: JSON.parse(item.itemData),
      // A trash listing does not need supplier payment references or the full stock graph.
      relatedData: item.itemType !== "supplier_purchase" && item.relatedData ? JSON.parse(item.relatedData) : null,
    }));
  }),

  stats: protectedProcedure.use(requirePermission("trashAccess")).query(async ({ input, ctx }) => {
    const items = await db.select().from(schema.trash)
      .where(eq(schema.trash.storeId, ctx.user.storeId));
    
    const inventoryCount = items.filter(i => i.itemType === "inventory").length;
    const purchaseCount = items.filter(i => i.itemType === "supplier_purchase").length;
    const maintenanceCount = items.filter(i => i.itemType === "maintenance").length;
    
    return {
      total: items.length,
      inventory: inventoryCount,
      purchases: purchaseCount,
      maintenance: maintenanceCount,
    };
  }),

  restore: protectedProcedure.use(requirePermission("trashAccess")).input(z.object({
    trashId: z.string(),
    userId: z.string(),
  })).mutation(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    return db.transaction(async (tx) => {
      // Lock order (storeFinanceLock.ts): the store lock comes before the trash row and every business row it restores.
      await lockStoreFinance(storeId, tx);
      const [trashItem] = await tx.select().from(schema.trash)
        .where(and(eq(schema.trash.id, input.trashId), eq(schema.trash.storeId, storeId)))
        .limit(1)
        .for("update"); // two concurrent restores of one trash row serialize; the second sees NOT_FOUND
      if (!trashItem) {
        throw new TRPCError({ code: "NOT_FOUND", message: "العنصر غير موجود في سلة المحذوفات" });
      }

      const itemData = withCallerStoreId(parseTrashPayload(trashItem.itemData, "العنصر"), storeId);
      const relatedData = trashItem.relatedData ? parseTrashPayload(trashItem.relatedData, "العناصر المرتبطة") : null;

      // A restored device must not duplicate an identity the store holds now (PUR-03). Sold or voided rows never conflict.
      const restoredImeis = new Set<string>();
      const collectImei = (row: any, active: readonly string[]) => {
        const imei = normalizeImei(typeof row?.imei === "string" ? row.imei : "");
        if (imei && active.includes(String(row?.status ?? "in_stock"))) restoredImeis.add(imei);
      };
      if (trashItem.itemType === "inventory") collectImei(itemData, ACTIVE_INVENTORY_STATUSES);
      if (trashItem.itemType === "supplier_purchase") {
        collectImei(itemData, ACTIVE_PURCHASE_STATUSES);
        if (relatedData && isSafeBackupRow(relatedData) && Array.isArray(relatedData.inventory)) {
          for (const inv of relatedData.inventory) collectImei(inv, ACTIVE_INVENTORY_STATUSES);
        }
      }
      await assertImeisAvailable(tx, storeId, Array.from(restoredImeis));
      if (trashItem.itemType === "inventory") {
        const attribution = await resolveOperationalAttribution({ storeId, userId: ctx.user.userId, executor: tx });
        await restoreInventoryTrash(tx, {
          actor: { storeId, performedBy: ctx.user.name || ctx.user.userId, userId: attribution.userId, employeeId: attribution.employeeId },
          item: itemData,
          related: relatedData,
        });
      } else if (trashItem.itemType === "supplier_purchase") {
        if (!(await userHasPermission(ctx.user, "purchasesManage"))) {
          throw new TRPCError({ code: "FORBIDDEN", message: "استعادة الشراء تتطلب صلاحية إدارة المشتريات" });
        }
        await restoreSupplierReceipt(tx, trashItem, storeId, relatedData, ctx.user.userId, ctx.req);
      } else if (trashItem.itemType === "maintenance") {
        if (typeof itemData.id !== "string" || !itemData.id || trashItem.originalId !== itemData.id) {
          throw new TRPCError({ code: "CONFLICT", message: "تعذر التحقق من هوية الصيانة المؤرشفة" });
        }
        // Current cancellation retains the original row and returns stock. Never
        // insert it again, reactivate it, or replay archived part consumption.
        const [retained] = await tx.select().from(schema.maintenance).where(and(
          eq(schema.maintenance.id, itemData.id), eq(schema.maintenance.storeId, storeId),
        )).for("update").limit(1);
        if (retained) throw new TRPCError({ code: "CONFLICT", message: "سجل الصيانة محفوظ؛ الإلغاء أعاد القطع للمخزون ولا يمكن عكسه من السلة" });
        if (relatedData !== null && (!isSafeBackupRow(relatedData) ||
            Object.keys(relatedData).some(key => key !== "parts") ||
            relatedData.parts !== undefined && (!Array.isArray(relatedData.parts) || relatedData.parts.length > 0))) {
          throw new TRPCError({ code: "CONFLICT", message: "الصيانة المؤرشفة ذات قطع تحتاج استعادة كاملة مثبتة؛ لم يتغير المخزون" });
        }
        const [purchase] = typeof itemData.purchaseId === "string" && itemData.purchaseId
          ? await tx.select().from(schema.supplierPurchases).where(and(eq(schema.supplierPurchases.id, itemData.purchaseId), eq(schema.supplierPurchases.storeId, storeId))).for("update").limit(1)
          : [];
        if (!purchase || !["pending_maintenance", "in_maintenance"].includes(purchase.status as string) || itemData.inventoryId) {
          throw new TRPCError({ code: "CONFLICT", message: "تعذر إثبات عهدة شراء الصيانة؛ استخدم الاستعادة الكاملة" });
        }
        const [active] = await tx.select().from(schema.maintenance).where(and(eq(schema.maintenance.purchaseId, itemData.purchaseId as string), eq(schema.maintenance.storeId, storeId), sql`${schema.maintenance.status} NOT IN ('cancelled', 'completed')`)).for("update").limit(1);
        if (active) throw new TRPCError({ code: "CONFLICT", message: "الشراء مرتبط بصيانة قائمة" });
        await tx.insert(schema.maintenance).values(itemData as any);
        if (typeof itemData.purchaseId === "string" && itemData.purchaseId) {
          await tx.update(schema.supplierPurchases)
            .set({ status: "in_maintenance" })
            .where(and(
              eq(schema.supplierPurchases.id, itemData.purchaseId),
              eq(schema.supplierPurchases.storeId, storeId),
            ));
        }
      }
      
      // Delete only after every restored write has succeeded, so a failure rolls back intact.
      await tx.delete(schema.trash).where(and(eq(schema.trash.id, input.trashId), eq(schema.trash.storeId, storeId)));
      return { success: true, itemType: trashItem.itemType, message: undefined as string | undefined };
    });
  }),

  permanentDelete: protectedProcedure.use(requirePermission("trashAccess")).input(z.string()).mutation(async ({ input, ctx }) => {
    const [trashItem] = await db.select().from(schema.trash)
      .where(and(eq(schema.trash.id, input), eq(schema.trash.storeId, ctx.user.storeId)))
      .limit(1);
    if (!trashItem) {
      throw new TRPCError({ code: "NOT_FOUND", message: "العنصر غير موجود في سلة المحذوفات" });
    }
    await db.delete(schema.trash).where(and(eq(schema.trash.id, input), eq(schema.trash.storeId, ctx.user.storeId)));
    return { success: true };
  }),

  emptyAll: protectedProcedure.use(requirePermission("trashAccess")).mutation(async ({ input, ctx }) => {
    await db.delete(schema.trash).where(eq(schema.trash.storeId, ctx.user.storeId));
    return { success: true };
  }),

  cleanupExpired: protectedProcedure.use(requirePermission("trashAccess")).mutation(async ({ ctx }) => {
    const now = new Date();
    await db.delete(schema.trash).where(and(
      eq(schema.trash.storeId, ctx.user.storeId),
      sql`expires_at < ${now}`,
    ));
    return { success: true };
  }),
});


export const backupDataRouter = router({
  export: protectedProcedure.use(requirePermission("backupAccess")).use(exportRateLimit).use(auditBackupExport).query(async ({ ctx }) => {
    const storeId = ctx.user!.storeId;
    // Read-only schema detection is independent of rollout: installed data is
    // preserved when creation is disabled, while old schemas omit new columns.
    const directory = await readCustomerDirectoryBackupShape(db, customerDirectoryEnabled());
    const party = await readPartyBackupShape(db);
    const legacySalesColumns = Object.fromEntries(Object.entries(getTableColumns(schema.sales))
      .filter(([name]) => name !== "customerProfileId"));
    const legacyMaintenanceColumns = Object.fromEntries(Object.entries(getTableColumns(schema.externalMaintenance))
      .filter(([name]) => name !== "customerProfileId"));
    const [salesData, saleItemsData, suppliersData, purchasesData, paymentsData, inventoryData, maintenanceData, externalMaintenanceData, returnsData, exchangesData, settingsData, usersData, permissionsData, customerPurchasesData, purchasePaymentTermsData] = await Promise.all([
      db.select(directory.installed ? customerProfileBackupColumns(schema.sales) : legacySalesColumns).from(schema.sales).where(eq(schema.sales.storeId, storeId)),
      db.select().from(schema.saleItems).where(eq(schema.saleItems.storeId, storeId)),
      db.select().from(schema.suppliers).where(eq(schema.suppliers.storeId, storeId)),
      db.select().from(schema.supplierPurchases).where(eq(schema.supplierPurchases.storeId, storeId)),
      db.select().from(schema.supplierPayments).where(eq(schema.supplierPayments.storeId, storeId)),
      db.select().from(schema.inventory).where(eq(schema.inventory.storeId, storeId)),
      db.select().from(schema.maintenance).where(eq(schema.maintenance.storeId, storeId)),
      db.select(directory.externalMaintenanceInstalled ? customerProfileBackupColumns(schema.externalMaintenance) : legacyMaintenanceColumns)
        .from(schema.externalMaintenance).where(eq(schema.externalMaintenance.storeId, storeId)),
      db.select().from(schema.returns).where(eq(schema.returns.storeId, storeId)),
      db.select().from(schema.exchanges).where(eq(schema.exchanges.storeId, storeId)),
      db.select().from(schema.settings).where(eq(schema.settings.storeId, storeId)),
      // A portable backup import does not import users or permissions. Select
      // only non-secret identity metadata so password hashes never leave via
      // the downloadable backup endpoint.
      db.select(BACKUP_USER_EXPORT_COLUMNS).from(schema.users).where(eq(schema.users.storeId, storeId)),
      // SECURITY: Scope permissions to only this store's users (prevents cross-tenant data leak)
      db.select().from(schema.userPermissions).where(
        inArray(schema.userPermissions.userId,
          db.select({ openId: schema.users.openId }).from(schema.users).where(eq(schema.users.storeId, storeId))
        )
      ),
      db.select().from(schema.customerPurchases).where(eq(schema.customerPurchases.storeId, storeId)),
      db.select().from(schema.purchasePaymentTerms).where(eq(schema.purchasePaymentTerms.storeId, storeId)),
    ]);
    const [profiles, debtProfileLinks] = directory.installed ? await Promise.all([
      db.select(PORTABLE_CUSTOMER_COLUMNS).from(storeCustomers).where(eq(storeCustomers.storeId, storeId)),
      // The portable format does not restore debts; carry only tracked linkage,
      // not additional debt details or account balances.
      db.select({ id: schema.debts.id, storeId: schema.debts.storeId, customerProfileId: schema.debts.customerProfileId })
        .from(schema.debts).where(eq(schema.debts.storeId, storeId)),
    ]) : [[], []];

    return {
      exportDate: new Date().toISOString(),
      version: directory.installed ? CUSTOMER_DIRECTORY_BACKUP_VERSION : "2.0",
      ...(directory.installed ? { customerDirectoryRestore: "complete-encrypted-backup-required" as const } : {}),
      ...(party.directory ? { partyDirectoryRestore: "complete-encrypted-backup-required" as const } : {}),
      data: {
        ...(directory.installed ? { storeCustomers: profiles, debtProfileLinks } : {}),
        sales: salesData,
        saleItems: saleItemsData,
        suppliers: suppliersData,
        supplierPurchases: purchasesData,
        supplierPayments: paymentsData,
        // Seller ID photos are private objects: the portable file never carries their keys.
        customerPurchases: customerPurchasesData.map((row) => ({ ...row, idPhotoKey: null })),
        purchasePaymentTerms: purchasePaymentTermsData,
        inventory: inventoryData,
        maintenance: maintenanceData,
        externalMaintenance: externalMaintenanceData,
        returns: returnsData,
        exchanges: exchangesData,
        settings: settingsData,
        users: usersData.map(redactBackupUserCredentials),
        userPermissions: permissionsData,
      },
    };
  }),

  import: protectedProcedure.use(requireStoreAdmin()).use(bulkOperationRateLimit).use(auditBackupImport).input(backupImportInputSchema).mutation(async ({ input, ctx }) => {
    const { data, clearExisting } = input;

    try {
      const storeId = ctx.user!.storeId;
      // Reject incomplete financial sources before receipt or business writes.
      assertPortableFinancialClosure(data);
      assertPortableRowValues(data);
      const imported = await db.transaction(async (tx) => withOperation(tx, ctx.user, "backup.import", input, async () => {
        // Same serialization boundary as normal finance writers; all preflight reads
        // and eventual inserts belong to this transaction, never a stale outer read.
        await lockStoreFinance(storeId, tx);
        // TEN-02: every relationship id in the file must resolve to a parent in the same file or, when
        // existing data is kept, to a parent already stored for THIS store. Checked before any write.
        const relationData = data as unknown as Record<string, Array<Record<string, unknown>> | undefined>;
        const shapeProblems = collectRelationshipShapeProblems(relationData);
        if (shapeProblems.length > 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `ملف النسخة الاحتياطية يحتوي علاقات غير صالحة: ${describeRelationshipProblems(shapeProblems)}` });
        }
        if (!clearExisting && data.externalMaintenance?.some(row => typeof row.linkedDebtId === "string" && row.linkedDebtId)) {
          // Keep the checked debt/profile owner stable through the repair insert.
          await lockStoreFinance(storeId, tx);
        }
        const parentTables: Record<string, any> = {
          suppliers: schema.suppliers, supplierPurchases: schema.supplierPurchases, inventory: schema.inventory,
          sales: schema.sales, saleItems: schema.saleItems, debts: schema.debts,
          supplierPayments: schema.supplierPayments,
        };
        const resolvedInStore = new Map<string, Set<string>>();
        if (!clearExisting) {
          for (const [parentKey, ids] of collectMissingParents(relationData)) {
            const table = parentTables[parentKey];
            const found = new Set<string>();
            const wanted = Array.from(ids);
            const debtDirectory = parentKey === "debts" ? await readCustomerDirectoryBackupShape(tx, customerDirectoryEnabled()).catch(() => {
              throw new TRPCError({ code: "PRECONDITION_FAILED", message: "تعذر التحقق من ملكية دين الصيانة؛ لم تتم استعادة البيانات" });
            }) : undefined;
            for (let i = 0; table && i < wanted.length; i += 500) {
              const where = and(eq(table.storeId, storeId), inArray(table.id, wanted.slice(i, i + 500)));
              const rows = debtDirectory?.installed
                ? await tx.select({ id: table.id, customerProfileId: table.customerProfileId }).from(table).where(where)
                : await tx.select({ id: table.id }).from(table).where(where);
              for (const row of rows as Array<{ id: string; customerProfileId?: unknown }>) {
                // Portable rows are profile-free by policy. Linking them to a profiled debt
                // would silently mismatch ownership even if the debt belongs to this store.
                if (!debtDirectory?.installed || row.customerProfileId === null) found.add(row.id);
              }
            }
            resolvedInStore.set(parentKey, found);
          }
        }
        const unresolved = unresolvedRelations(relationData, resolvedInStore);
        if (unresolved.length > 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `ملف النسخة الاحتياطية يشير إلى سجلات غير موجودة في الملف أو في هذا المتجر: ${describeRelationshipProblems(unresolved)}` });
        }
        const relatedIds = Array.from(new Set([
          ...(data.saleItems || []).map(row => row.id), ...(data.returns || []).map(row => row.saleItemId),
          ...(data.exchanges || []).flatMap(row => [row.originalItemId, row.newItemId]),
        ].filter((id): id is string => typeof id === "string" && !!id)));
        const retainedItems: BackupRow[] = [], retainedReturns: BackupRow[] = [];
        if (!clearExisting && ((data.returns?.length || 0) + (data.exchanges?.length || 0) > 0)) {
          for (let offset = 0; offset < relatedIds.length; offset += 500) {
            const ids = relatedIds.slice(offset, offset + 500);
            retainedItems.push(...await tx.select().from(schema.saleItems).where(and(eq(schema.saleItems.storeId, storeId), inArray(schema.saleItems.id, ids))).for("update"));
            retainedReturns.push(...await tx.select().from(schema.returns).where(and(eq(schema.returns.storeId, storeId), inArray(schema.returns.saleItemId, ids))).for("update"));
          }
        }
        assertPortableComposites(data, { saleItems: retainedItems, returns: retainedReturns });
        if (clearExisting) {
          // No complete profile/link portable restore exists. A clear on an
          // installed directory is refused even when the supplied file is old.
          // Serialize this check with financial/profile-aware business writers.
          await lockStoreFinance(storeId, tx);
          const party = await readPartyBackupShape(tx).catch(() => {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "تعذر التحقق من مخطط الأطراف؛ لم يتم مسح البيانات" });
          });
          if (party.directory || party.vouchers) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "لا يمكن مسح متجر لديه مخطط أطراف باستيراد محمول قد يفقد الأدلة وروابط المتجر؛ استخدم الاستعادة الكاملة المشفرة" });
          }
          const directory = await readCustomerDirectoryBackupShape(tx, customerDirectoryEnabled()).catch(() => {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "تعذر التحقق من توافق مخطط ملفات العملاء؛ لم يتم مسح البيانات" });
          });
          if (directory.installed) {
            throw new TRPCError({ code: "PRECONDITION_FAILED",
              message: "لا يمكن مسح متجر لديه مخطط ملفات العملاء باستيراد محمول قد يفقد روابط الحسابات؛ استخدم الاستعادة الكاملة المشفرة" });
          }
          // DBP-10: never delete operational sources in a store whose posted money evidence the portable file cannot carry.
          await assertStoreClearableForPortableImport(tx, storeId);
          await tx.delete(schema.saleItems).where(eq(schema.saleItems.storeId, storeId));
          await tx.delete(schema.sales).where(eq(schema.sales.storeId, storeId));
          await tx.delete(schema.supplierPayments).where(eq(schema.supplierPayments.storeId, storeId));
          await tx.delete(schema.purchasePaymentTerms).where(eq(schema.purchasePaymentTerms.storeId, storeId));
          await tx.delete(schema.customerPurchases).where(eq(schema.customerPurchases.storeId, storeId));
          await tx.delete(schema.supplierPurchases).where(eq(schema.supplierPurchases.storeId, storeId));
          await tx.delete(schema.suppliers).where(eq(schema.suppliers.storeId, storeId));
          await tx.delete(schema.maintenance).where(eq(schema.maintenance.storeId, storeId));
          await tx.delete(schema.inventory).where(eq(schema.inventory.storeId, storeId));
          await tx.delete(schema.externalMaintenance).where(eq(schema.externalMaintenance.storeId, storeId));
          await tx.delete(schema.returns).where(eq(schema.returns.storeId, storeId));
          await tx.delete(schema.exchanges).where(eq(schema.exchanges.storeId, storeId));
          await tx.delete(schema.settings).where(eq(schema.settings.storeId, storeId));
        }

        // PUR-03: the bulk insert below bypasses the per-row guard, so the file and the stored rows are checked here.
        await assertImportedImeisAvailable(tx, storeId, collectImportedActiveImeis(data.inventory as any, data.supplierPurchases as any));
        const counts = {
          suppliers: 0, purchases: 0, payments: 0, customerPurchases: 0, purchasePaymentTerms: 0, inventory: 0,
          maintenance: 0, sales: 0, saleItems: 0, externalMaintenance: 0,
          returns: 0, exchanges: 0, settings: 0,
        };
        const importRows = async (table: any, rows: BackupRow[] | undefined, increment: () => void) => {
          for (const row of rows || []) {
            await tx.insert(table).values(withCallerStoreId(row, storeId) as any);
            increment();
          }
        };

        // Relationship ids were validated by the TEN-02 preflight above; storeId rewrite plus this
        // transaction guarantee tenant isolation and all-or-nothing persistence.
        await importRows(schema.suppliers, data.suppliers, () => { counts.suppliers++; });
        await importRows(schema.supplierPurchases, data.supplierPurchases, () => { counts.purchases++; });
        await importRows(schema.supplierPayments, data.supplierPayments, () => { counts.payments++; });
        await importRows(schema.customerPurchases, (data.customerPurchases || []).map((row) => ({ ...row, idPhotoKey: null })), () => { counts.customerPurchases++; });
        await importRows(schema.purchasePaymentTerms, data.purchasePaymentTerms, () => { counts.purchasePaymentTerms++; });
        await importRows(schema.inventory, data.inventory, () => { counts.inventory++; });
        await importRows(schema.maintenance, data.maintenance, () => { counts.maintenance++; });
        await importRows(schema.sales, data.sales, () => { counts.sales++; });
        await importRows(schema.saleItems, data.saleItems, () => { counts.saleItems++; });
        await importRows(schema.externalMaintenance, data.externalMaintenance, () => { counts.externalMaintenance++; });
        await importRows(schema.returns, data.returns, () => { counts.returns++; });
        await importRows(schema.exchanges, data.exchanges, () => { counts.exchanges++; });
        await importRows(schema.settings, data.settings, () => { counts.settings++; });
        return { success: true, imported: counts };
      }));

      return { ...imported, message: undefined as string | undefined };
    } catch (error: any) {
      if (error instanceof TRPCError) throw error;
      // Driver errors can contain full SQL values, names and phone numbers.
      console.error("Error importing backup: validation or storage error");
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "فشل استيراد النسخة الاحتياطية" });
    }
  }),

  stats: protectedProcedure.use(requirePermission("reportsView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    // OPTIMIZED: Parallel queries with storeId filter (prevents cross-store data leakage)
    const [salesCount, inventoryCount, suppliersCount, purchasesCount, maintenanceCount, usersCount] = await Promise.all([
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.sales).where(eq(schema.sales.storeId, storeId)),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.inventory).where(eq(schema.inventory.storeId, storeId)),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.suppliers).where(eq(schema.suppliers.storeId, storeId)),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.supplierPurchases).where(eq(schema.supplierPurchases.storeId, storeId)),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.maintenance).where(eq(schema.maintenance.storeId, storeId)),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.users).where(eq(schema.users.storeId, storeId)),
    ]);

    return {
      sales: salesCount?.[0]?.count || 0,
      inventory: inventoryCount?.[0]?.count || 0,
      suppliers: suppliersCount?.[0]?.count || 0,
      purchases: purchasesCount?.[0]?.count || 0,
      maintenance: maintenanceCount?.[0]?.count || 0,
      users: usersCount?.[0]?.count || 0,
    };
  }),
});

export const auditLogRouter = router({
  list: adminProcedure
    .input(
      z.object({
        action: z.string().optional(),
        resource: z.string().optional(),
        userId: z.string().optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        search: z.string().optional(),
        page: z.number().default(1),
        limit: z.number().default(30),
      }).optional()
    )
    .query(async ({ input, ctx }) => {
      const { action, resource, userId, startDate, endDate, search, page, limit } = input || { page: 1, limit: 30 };
      const offset = ((page || 1) - 1) * (limit || 30);
      const storeId = ctx.user.storeId;

      let conditions: any[] = [eq(schema.auditLog.storeId, storeId)];
      if (action) conditions.push(eq(schema.auditLog.action, action));
      if (resource) conditions.push(eq(schema.auditLog.resource, resource));
      if (userId) conditions.push(eq(schema.auditLog.userId, userId));
      if (startDate) conditions.push(gte(schema.auditLog.createdAt, new Date(startDate)));
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        conditions.push(lte(schema.auditLog.createdAt, end));
      }
      if (search) {
        conditions.push(
          or(
            like(schema.auditLog.action, `%${search}%`),
            like(schema.auditLog.resource, `%${search}%`),
            like(schema.auditLog.details, `%${search}%`),
            like(schema.auditLog.ipAddress, `%${search}%`)
          )
        );
      }

      const whereClause = and(...conditions);

      const [logs, [totalCount]] = await Promise.all([
        db
          .select()
          .from(schema.auditLog)
          .where(whereClause)
          .orderBy(desc(schema.auditLog.createdAt))
          .limit(limit || 30)
          .offset(offset),
        db
          .select({ count: sql<number>`COUNT(*)` })
          .from(schema.auditLog)
          .where(whereClause),
      ]);

      return {
        logs,
        total: totalCount?.count || 0,
        page: page || 1,
        limit: limit || 30,
        totalPages: Math.ceil((totalCount?.count || 0) / (limit || 30)),
      };
    }),

  getActions: adminProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const actions = await db
      .selectDistinct({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.storeId, storeId))
      .orderBy(schema.auditLog.action);
    return actions.map(a => a.action);
  }),

  getResources: adminProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const resources = await db
      .selectDistinct({ resource: schema.auditLog.resource })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), sql`${schema.auditLog.resource} IS NOT NULL`))
      .orderBy(schema.auditLog.resource);
    return resources.map(r => r.resource).filter(Boolean);
  }),

  getUsers: adminProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const userIds = await db
      .selectDistinct({ userId: schema.auditLog.userId })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), sql`${schema.auditLog.userId} IS NOT NULL`));

    // Get user details for each userId
    const userIdList = userIds.map(u => u.userId).filter(Boolean) as string[];
    if (userIdList.length === 0) return [];

    const users = await db
      .select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName })
      .from(schema.users)
      .where(inArray(schema.users.openId, userIdList));

    return users;
  }),

  getStats: adminProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);

    const [totalCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.storeId, storeId));

    const [todayCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), gte(schema.auditLog.createdAt, today)));

    const [weekCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), gte(schema.auditLog.createdAt, weekAgo)));

    // Get top actions this week
    const topActions = await db
      .select({
        action: schema.auditLog.action,
        count: sql<number>`COUNT(*)`,
      })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), gte(schema.auditLog.createdAt, weekAgo)))
      .groupBy(schema.auditLog.action)
      .orderBy(desc(sql`COUNT(*)`))
      .limit(5);

    return {
      total: totalCount?.count || 0,
      today: todayCount?.count || 0,
      thisWeek: weekCount?.count || 0,
      topActions,
    };
  }),
});
