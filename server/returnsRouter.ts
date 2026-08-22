import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, sql, and } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";

// ============ RETURNS & EXCHANGES ROUTER ============

export const returnsRouter = router({
  list: protectedProcedure.use(requirePermission("returnsView")).query(async ({ ctx }) => {
    return db.select().from(schema.returns)
      .where(eq(schema.returns.storeId, ctx.user.storeId))
      .orderBy(desc(schema.returns.createdAt));
  }),

  listBySale: protectedProcedure.use(requirePermission("returnsView")).input(z.string()).query(async ({ input, ctx }) => {
    return db.select().from(schema.returns)
      .where(and(eq(schema.returns.saleId, input), eq(schema.returns.storeId, ctx.user.storeId)));
  }),

  create: protectedProcedure.use(requirePermission("returnsManage")).input(z.object({
    saleId: z.string(),
    saleItemId: z.string(),
    returnDate: z.string(),
    reason: z.string().optional(),
    refundAmountDinar: z.number().default(0),
    refundAmountUSD: z.number().default(0),
    quantity: z.number().default(1),
    notes: z.string().optional(),
    status: z.enum(["pending", "completed", "cancelled"]).default("completed"),
  })).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    
    await db.insert(schema.returns).values({
      id,
      storeId: ctx.user.storeId,
      ...input,
    });
    
    // If status is completed, restore inventory immediately
    if (input.status === "completed") {
      const [saleItem] = await db.select().from(schema.saleItems).where(eq(schema.saleItems.id, input.saleItemId));
      
      if (saleItem?.inventoryId) {
        if (saleItem.productType === "phone") {
          // Phone: restore to in_stock, clear saleId
          await db.update(schema.inventory)
            .set({ status: "in_stock", saleId: null, itemStatus: "in_stock" })
            .where(eq(schema.inventory.id, saleItem.inventoryId));
        } else {
          // Accessory/Spare Part/Other: add returned quantity back
          const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, saleItem.inventoryId));
          if (invItem) {
            const newQuantity = (invItem.quantity || 0) + (input.quantity || 1);
            await db.update(schema.inventory)
              .set({ quantity: newQuantity, status: "in_stock" })
              .where(eq(schema.inventory.id, saleItem.inventoryId));
          }
        }
        
        // Also restore supplier_purchases status if linked
        const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, saleItem.inventoryId));
        if (invItem?.purchaseId) {
          await db.update(schema.supplierPurchases)
            .set({ status: "in_stock" })
            .where(eq(schema.supplierPurchases.id, invItem.purchaseId));
        }
        
        // Log inventory movement (return = item coming back in)
        await db.insert(schema.inventoryMovements).values({
          id: nanoid(),
          storeId: ctx.user.storeId,
          inventoryItemId: saleItem.inventoryId,
          movementType: "in",
          quantity: input.quantity || 1,
          productName: saleItem.name || saleItem.model || "منتج",
          productType: saleItem.productType || "phone",
          imei: saleItem.imei,
          source: "return",
          destination: "inventory",
          referenceType: "return",
          referenceId: id,
          performedBy: ctx.user.userId,
          notes: `إرجاع من فاتورة - ${input.reason || 'بدون سبب'}`,
          movementDate: input.returnDate,
        });
      }
      
      // Mark sale item as returned
      await db.update(schema.saleItems)
        .set({ status: "returned" })
        .where(eq(schema.saleItems.id, input.saleItemId));
      
      // Recalculate sale totals (exclude returned items)
      const remainingItems = await db.select().from(schema.saleItems)
        .where(and(eq(schema.saleItems.saleId, input.saleId), sql`${schema.saleItems.status} != 'returned'`));
      const totalDinar = remainingItems.reduce((sum, item) => sum + (item.priceDinar || 0), 0);
      const totalUSD = remainingItems.reduce((sum, item) => sum + (item.priceUSD || 0), 0);
      await db.update(schema.sales).set({
        totalPriceDinar: totalDinar,
        totalPriceUSD: totalUSD,
      }).where(eq(schema.sales.id, input.saleId));
    }
    
    return { id };
  }),

  updateStatus: protectedProcedure.use(requirePermission("returnsManage")).input(z.object({
    id: z.string(),
    status: z.enum(["pending", "completed", "cancelled"]),
  })).mutation(async ({ input, ctx }) => {
    const [returnRecord] = await db.select().from(schema.returns).where(eq(schema.returns.id, input.id));
    if (!returnRecord) throw new Error("Return record not found");
    
    const oldStatus = returnRecord.status;
    
    await db.update(schema.returns)
      .set({ status: input.status })
      .where(eq(schema.returns.id, input.id));
    
    if (input.status === "completed" && oldStatus !== "completed") {
      const [saleItem] = await db.select().from(schema.saleItems).where(eq(schema.saleItems.id, returnRecord.saleItemId));
      
      if (saleItem?.inventoryId) {
        if (saleItem.productType === "phone") {
          await db.update(schema.inventory)
            .set({ status: "in_stock", saleId: null })
            .where(eq(schema.inventory.id, saleItem.inventoryId));
        } else {
          const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, saleItem.inventoryId));
          if (invItem) {
            const newQuantity = (invItem.quantity || 0) + (returnRecord.quantity || 1);
            await db.update(schema.inventory)
              .set({ quantity: newQuantity, status: "in_stock" })
              .where(eq(schema.inventory.id, saleItem.inventoryId));
          }
        }
      }
      
      await db.update(schema.saleItems)
        .set({ status: "returned" })
        .where(eq(schema.saleItems.id, returnRecord.saleItemId));
    } else if (input.status === "cancelled" && oldStatus === "completed") {
      const [saleItem] = await db.select().from(schema.saleItems).where(eq(schema.saleItems.id, returnRecord.saleItemId));
      
      if (saleItem?.inventoryId) {
        if (saleItem.productType === "phone") {
          await db.update(schema.inventory)
            .set({ status: "sold", saleId: returnRecord.saleId })
            .where(eq(schema.inventory.id, saleItem.inventoryId));
        } else {
          const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, saleItem.inventoryId));
          if (invItem) {
            const newQuantity = Math.max(0, (invItem.quantity || 0) - (returnRecord.quantity || 1));
            const newStatus = newQuantity <= 0 ? "sold" : "in_stock";
            await db.update(schema.inventory)
              .set({ quantity: newQuantity, status: newStatus })
              .where(eq(schema.inventory.id, saleItem.inventoryId));
          }
        }
      }
      
      await db.update(schema.saleItems)
        .set({ status: "sold" })
        .where(eq(schema.saleItems.id, returnRecord.saleItemId));
    }
    
    return { success: true };
  }),

  delete: protectedProcedure.use(requirePermission("returnsManage")).input(z.string()).mutation(async ({ input, ctx }) => {
    await db.delete(schema.returns).where(eq(schema.returns.id, input));
    return { success: true };
  }),
});


export const exchangesRouter = router({
  list: protectedProcedure.use(requirePermission("salesView")).query(async ({ ctx }) => {
    return db.select().from(schema.exchanges)
      .where(eq(schema.exchanges.storeId, ctx.user.storeId))
      .orderBy(desc(schema.exchanges.createdAt));
  }),

  listBySale: protectedProcedure.use(requirePermission("salesView")).input(z.string()).query(async ({ input, ctx }) => {
    return db.select().from(schema.exchanges).where(eq(schema.exchanges.saleId, input));
  }),

  create: protectedProcedure.use(requirePermission("salesEdit")).input(z.object({
    saleId: z.string(),
    originalItemId: z.string(),
    newInventoryId: z.string().optional(),
    exchangeDate: z.string(),
    reason: z.string().optional(),
    priceDifferenceDinar: z.number().default(0),
    priceDifferenceUSD: z.number().default(0),
    notes: z.string().optional(),
    status: z.enum(["pending", "completed", "cancelled"]).default("pending"),
  })).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    
    const [originalItem] = await db.select().from(schema.saleItems).where(eq(schema.saleItems.id, input.originalItemId));
    
    // Restore original inventory item to stock
    if (originalItem?.inventoryId) {
      if (originalItem.productType === "phone") {
        await db.update(schema.inventory)
          .set({ status: "in_stock", saleId: null, itemStatus: "in_stock" })
          .where(eq(schema.inventory.id, originalItem.inventoryId));
      } else {
        // Quantity-based: add quantity back
        const [origInvItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, originalItem.inventoryId));
        if (origInvItem) {
          const newQuantity = (origInvItem.quantity || 0) + (originalItem.quantity || 1);
          await db.update(schema.inventory)
            .set({ quantity: newQuantity, status: "in_stock" })
            .where(eq(schema.inventory.id, originalItem.inventoryId));
        }
      }
      
      // Log movement: original item returned to inventory
      await db.insert(schema.inventoryMovements).values({
        id: nanoid(),
        storeId: ctx.user.storeId,
        inventoryItemId: originalItem.inventoryId,
        movementType: "in",
        quantity: originalItem.quantity || 1,
        productName: originalItem.name || originalItem.model || "منتج",
        productType: originalItem.productType || "phone",
        imei: originalItem.imei,
        source: "exchange_return",
        destination: "inventory",
        referenceType: "exchange",
        referenceId: id,
        performedBy: ctx.user.userId,
        notes: `تبديل - إرجاع المنتج الأصلي`,
        movementDate: input.exchangeDate,
      });
    }
    
    let newItemId = null;
    
    if (input.newInventoryId) {
      const [newInvItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, input.newInventoryId));
      
      if (newInvItem) {
        newItemId = nanoid();
        await db.insert(schema.saleItems).values({
          id: newItemId,
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          saleId: input.saleId,
          inventoryId: input.newInventoryId,
          productType: newInvItem.productType || "phone",
          name: newInvItem.name || newInvItem.model || "",
          model: newInvItem.model,
          color: newInvItem.color,
          imei: newInvItem.imei,
          storage: newInvItem.storage,
          quantity: 1,
          priceDinar: (originalItem?.priceDinar || 0) + input.priceDifferenceDinar,
          priceUSD: (originalItem?.priceUSD || 0) + input.priceDifferenceUSD,
        });
        
        // Mark new inventory as sold
        await db.update(schema.inventory)
          .set({ status: "sold", saleId: input.saleId })
          .where(eq(schema.inventory.id, input.newInventoryId));
        
        // Log movement: new item going out from inventory
        await db.insert(schema.inventoryMovements).values({
          id: nanoid(),
          storeId: ctx.user.storeId,
          inventoryItemId: input.newInventoryId,
          movementType: "out",
          quantity: 1,
          productName: newInvItem.name || newInvItem.model || "منتج",
          productType: newInvItem.productType || "phone",
          imei: newInvItem.imei,
          source: "inventory",
          destination: "exchange_sale",
          referenceType: "exchange",
          referenceId: id,
          performedBy: ctx.user.userId,
          notes: `تبديل - خروج المنتج البديل`,
          movementDate: input.exchangeDate,
        });
      }
    }
    
    // Delete original sale item
    await db.delete(schema.saleItems).where(eq(schema.saleItems.id, input.originalItemId));
    
    // Insert exchange record
    await db.insert(schema.exchanges).values({
      id,
      storeId: ctx.user.storeId,
      saleId: input.saleId,
      originalItemId: input.originalItemId,
      newItemId,
      exchangeDate: input.exchangeDate,
      reason: input.reason,
      priceDifferenceDinar: input.priceDifferenceDinar,
      priceDifferenceUSD: input.priceDifferenceUSD,
      notes: input.notes,
      status: input.status,
    });
    
    // Update sale totals and change invoice prefix
    const items = await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, input.saleId));
    const totalDinar = items.reduce((sum, item) => sum + (item.priceDinar || 0), 0);
    const totalUSD = items.reduce((sum, item) => sum + (item.priceUSD || 0), 0);
    
    const [currentSale] = await db.select().from(schema.sales).where(eq(schema.sales.id, input.saleId));
    let newInvoiceNumber = currentSale?.invoiceNumber;
    if (newInvoiceNumber && newInvoiceNumber.startsWith('SN')) {
      newInvoiceNumber = 'SE' + newInvoiceNumber.substring(2);
    }
    
    await db.update(schema.sales).set({
      totalPriceDinar: totalDinar,
      totalPriceUSD: totalUSD,
      invoiceNumber: newInvoiceNumber,
    }).where(eq(schema.sales.id, input.saleId));
    
    return { id, newItemId };
  }),

  delete: protectedProcedure.use(requirePermission("salesDelete")).input(z.string()).mutation(async ({ input, ctx }) => {
    await db.delete(schema.exchanges).where(eq(schema.exchanges.id, input));
    return { success: true };
  }),
});
