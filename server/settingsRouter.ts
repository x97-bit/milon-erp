import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, sql, and, gte, lte, count } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { BRAND_LOGO_URL, resolveStoreLogoUrl } from "../shared/brand";

// ============ SETTINGS & MISC ROUTER ============

export const productCategoriesRouter = router({
  list: protectedProcedure.use(requirePermission("accessoriesView")).query(async ({ ctx }) => {
    return db.select().from(schema.productCategories)
      .where(eq(schema.productCategories.storeId, ctx.user.storeId))
      .orderBy(desc(schema.productCategories.createdAt));
  }),

  listByType: protectedProcedure.use(requirePermission("accessoriesView")).input(z.string()).query(async ({ input, ctx }) => {
    return db.select().from(schema.productCategories).where(eq(schema.productCategories.type, input));
  }),

  create: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
    name: z.string(),
    nameAr: z.string().optional(),
    type: z.enum(["accessory", "spare_part", "other"]),
    description: z.string().optional(),
    icon: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    await db.insert(schema.productCategories).values({
      id,
      name: input.name,
      nameAr: input.nameAr,
      type: input.type,
      description: input.description,
      icon: input.icon,
    });
    return { id };
  }),

  update: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
    id: z.string(),
    data: z.object({
      name: z.string().optional(),
      nameAr: z.string().optional(),
      type: z.enum(["accessory", "spare_part", "other"]).optional(),
      description: z.string().optional(),
      icon: z.string().optional(),
    }),
  })).mutation(async ({ input, ctx }) => {
    await db.update(schema.productCategories).set(input.data).where(eq(schema.productCategories.id, input.id));
    return { success: true };
  }),

  delete: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.string()).mutation(async ({ input, ctx }) => {
    await db.delete(schema.productCategories).where(eq(schema.productCategories.id, input));
    return { success: true };
  }),
});


export const settingsListRouter = router({
  get: protectedProcedure.use(requirePermission("settingsAccess")).input(z.string()).query(async ({ input, ctx }) => {
    const [setting] = await db.select().from(schema.settings).where(and(eq(schema.settings.key, input), eq(schema.settings.storeId, ctx.user.storeId)));
    return setting?.value || null;
  }),

  getAll: protectedProcedure.use(requirePermission("settingsAccess")).query(async ({ ctx }) => {
    const allSettings = await db.select().from(schema.settings).where(eq(schema.settings.storeId, ctx.user.storeId));
    const result: Record<string, string> = {};
    for (const s of allSettings) {
      result[s.key] = s.value || '';
    }
    return result;
  }),

  getStoreSettings: protectedProcedure.use(requirePermission("settingsAccess")).query(async ({ ctx }) => {
    const keys = ['storeNameArabic', 'storeNameEnglish', 'storeLogoUrl', 'storePhone', 'storeEmail', 'storeAddress', 'storeTagline', 'storeNumber'];
    const settings = await db.select().from(schema.settings).where(eq(schema.settings.storeId, ctx.user.storeId));
    const result: Record<string, string> = {
      storeNameArabic: 'متجر ميلون',
      storeNameEnglish: 'Milon Store',
      storeLogoUrl: BRAND_LOGO_URL,
      storePhone: '',
      storeEmail: '',
      storeAddress: '',
      storeTagline: '',
      storeNumber: '',
    };
    for (const s of settings) {
      if (keys.includes(s.key)) {
        result[s.key] = s.value || '';
      }
    }
    // Uploaded store logos are kept; empty or retired system logos resolve to the official logo.
    result.storeLogoUrl = resolveStoreLogoUrl(result.storeLogoUrl);
    return result;
  }),

  set: protectedProcedure.use(requirePermission("settingsAccess")).input(z.object({
    key: z.string().max(100),
    value: z.string().max(2000),
  })).mutation(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const [existing] = await db.select().from(schema.settings).where(and(eq(schema.settings.key, input.key), eq(schema.settings.storeId, storeId)));
    
    if (existing) {
      await db.update(schema.settings).set({ value: input.value }).where(and(eq(schema.settings.key, input.key), eq(schema.settings.storeId, storeId)));
    } else {
      await db.insert(schema.settings).values({
        id: nanoid(),
        key: input.key,
        value: input.value,
        storeId,
      });
    }
    
    return { success: true };
  }),

  getMultiple: protectedProcedure.use(requirePermission("settingsAccess")).input(z.object({ keys: z.array(z.string().max(100)).max(50) })).query(async ({ input, ctx }) => {
    const settings = await db.select().from(schema.settings).where(eq(schema.settings.storeId, ctx.user.storeId));
    return settings.filter(s => input.keys.includes(s.key)).map(s => ({ key: s.key, value: s.value || '' }));
  }),

  setMultiple: protectedProcedure.use(requirePermission("settingsAccess")).input(z.record(z.string().max(100), z.string().max(2000))).mutation(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    // Limit number of keys to prevent abuse
    const entries = Object.entries(input);
    if (entries.length > 50) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'عدد الإعدادات كبير جداً (الحد الأقصى 50)' });
    }
    for (const [key, value] of entries) {
      const [existing] = await db.select().from(schema.settings).where(and(eq(schema.settings.key, key), eq(schema.settings.storeId, storeId)));
      
      if (existing) {
        await db.update(schema.settings).set({ value }).where(and(eq(schema.settings.key, key), eq(schema.settings.storeId, storeId)));
      } else {
        await db.insert(schema.settings).values({
          id: nanoid(),
          key,
          value,
          storeId,
        });
      }
    }
    
    return { success: true };
  }),
});


export const inventoryMovementsRouter = router({
  list: protectedProcedure.use(requirePermission("inventoryView")).input(z.object({
    limit: z.number().default(50),
    offset: z.number().default(0),
    movementType: z.string().optional(),
    inventoryItemId: z.string().optional(),
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const filters: any[] = [eq(schema.inventoryMovements.storeId, ctx.user.storeId)];
    if (input?.movementType) filters.push(eq(schema.inventoryMovements.movementType, input.movementType));
    if (input?.inventoryItemId) filters.push(eq(schema.inventoryMovements.inventoryItemId, input.inventoryItemId));
    if (input?.dateFrom) filters.push(gte(schema.inventoryMovements.movementDate, input.dateFrom));
    if (input?.dateTo) filters.push(lte(schema.inventoryMovements.movementDate, input.dateTo));
    
    const movements = await db.select().from(schema.inventoryMovements)
      .where(and(...filters))
      .orderBy(desc(schema.inventoryMovements.createdAt))
      .limit(input?.limit || 50)
      .offset(input?.offset || 0);
    return movements;
  }),

  create: protectedProcedure.use(requirePermission("inventoryManage")).input(z.object({
    inventoryItemId: z.string().optional(),
    movementType: z.string(),
    quantity: z.number().default(1),
    productName: z.string(),
    productType: z.string().optional(),
    imei: z.string().optional(),
    source: z.string().optional(),
    destination: z.string().optional(),
    referenceType: z.string().optional(),
    referenceId: z.string().optional(),
    notes: z.string().optional(),
    movementDate: z.string(),
  })).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    await db.insert(schema.inventoryMovements).values({
      id,
      storeId: ctx.user.storeId,
      inventoryItemId: input.inventoryItemId,
      movementType: input.movementType,
      quantity: input.quantity,
      productName: input.productName,
      productType: input.productType,
      imei: input.imei,
      source: input.source,
      destination: input.destination,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      performedBy: ctx.user.name || ctx.user.userId,
      notes: input.notes,
      movementDate: input.movementDate,
    });
    return { id, success: true };
  }),

  stats: protectedProcedure.use(requirePermission("inventoryView")).query(async ({ ctx }) => {
    const today = new Date().toISOString().split("T")[0];
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    
    const [totalIn] = await db.select({ count: count() }).from(schema.inventoryMovements)
      .where(and(
        eq(schema.inventoryMovements.storeId, ctx.user.storeId),
        eq(schema.inventoryMovements.movementType, "in"),
        gte(schema.inventoryMovements.movementDate, weekAgo)
      ));
    const [totalOut] = await db.select({ count: count() }).from(schema.inventoryMovements)
      .where(and(
        eq(schema.inventoryMovements.storeId, ctx.user.storeId),
        eq(schema.inventoryMovements.movementType, "out"),
        gte(schema.inventoryMovements.movementDate, weekAgo)
      ));
    
    return {
      weeklyIn: totalIn?.count || 0,
      weeklyOut: totalOut?.count || 0,
    };
  }),
});


export const lowStockAlertsRouter = router({
  list: protectedProcedure.use(requirePermission("inventoryView")).query(async ({ ctx }) => {
    // Get all in-stock items where quantity <= minQuantity and minQuantity > 0
    const items = await db.select().from(schema.inventory)
      .where(and(
        eq(schema.inventory.storeId, ctx.user.storeId),
        eq(schema.inventory.status, "in_stock"),
        sql`${schema.inventory.minQuantity} > 0`,
        sql`${schema.inventory.quantity} <= ${schema.inventory.minQuantity}`
      ))
      .orderBy(schema.inventory.quantity);
    return items;
  }),

  count: protectedProcedure.use(requirePermission("inventoryView")).query(async ({ ctx }) => {
    const [result] = await db.select({ count: count() }).from(schema.inventory)
      .where(and(
        eq(schema.inventory.storeId, ctx.user.storeId),
        eq(schema.inventory.status, "in_stock"),
        sql`${schema.inventory.minQuantity} > 0`,
        sql`${schema.inventory.quantity} <= ${schema.inventory.minQuantity}`
      ));
    return result?.count || 0;
  }),
});
