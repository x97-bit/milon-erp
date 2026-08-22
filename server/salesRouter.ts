import { z } from "zod";
import { db, schema } from "./db";
import { eq, ne, desc, sql, and, count, gte, lte, like, or, inArray, sum, countDistinct } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { createSaleSchema, updateSaleSchema, saleItemSchema, warrantyPeriodToDays } from "./schemas";
import { auditSaleCreate, auditSaleUpdate, auditSaleDelete, auditSaleBulkDelete, auditSaleItemUpdate, auditSaleItemDelete } from "./middleware/auditTrail";
import { bulkOperationRateLimit } from "./middleware/trpcRateLimit";

export const salesRouter = router({
      // Get all sales with items - filtered by storeId for multi-tenant
  // OPTIMIZED: Uses batch loading instead of N+1 queries
  list: protectedProcedure.use(requirePermission("salesView")).input(z.object({
    page: z.number().min(1).default(1).optional(),
    limit: z.number().min(1).max(200).default(100).optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const page = input?.page || 1;
    const limit = input?.limit || 100;
    const offset = (page - 1) * limit;
    const storeId = ctx.user.storeId;

    // 1. Fetch paginated sales + total count in parallel
    const [salesList, [totalResult]] = await Promise.all([
      db.select().from(schema.sales)
        .where(eq(schema.sales.storeId, storeId))
        .orderBy(desc(schema.sales.createdAt))
        .limit(limit)
        .offset(offset),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.sales)
        .where(eq(schema.sales.storeId, storeId)),
    ]);
    
    if (salesList.length === 0) return { items: [], pagination: { page, limit, total: 0, totalPages: 0, hasNext: false, hasPrev: false } };
    
    // 2. Batch load ALL sale items for paginated sales in ONE query (fixes N+1)
    const saleIds = salesList.map(s => s.id);
    const allItems = await db.select().from(schema.saleItems)
      .where(inArray(schema.saleItems.saleId, saleIds));
    
    // 3. Group items by saleId using a Map for O(1) lookup
    const itemsBySaleId = new Map<string, typeof allItems>();
    for (const item of allItems) {
      const existing = itemsBySaleId.get(item.saleId) || [];
      existing.push(item);
      itemsBySaleId.set(item.saleId, existing);
    }
    
    // 4. Assemble results without additional queries
    const items = salesList.map((sale) => {
      const saleItems = itemsBySaleId.get(sale.id) || [];
      const totalCost = saleItems.reduce((sum, item) => sum + ((item.purchaseCostDinar || 0) * (item.quantity || 1)), 0);
      const profit = (sale.totalPriceDinar || 0) - totalCost;
      return {
        ...sale,
        items: saleItems,
        totalPriceUSD: Number(sale.totalPriceUSD),
        totalCost,
        profit,
      };
    });

    const total = totalResult?.count || 0;
    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1,
      },
    };
  }),

  // Get single sale by ID
  getById: protectedProcedure.use(requirePermission("salesView")).input(z.string()).query(async ({ input, ctx }) => {
    const [sale] = await db.select().from(schema.sales)
      .where(and(eq(schema.sales.id, input), eq(schema.sales.storeId, ctx.user.storeId)));
    if (!sale) return null;
    
    const items = await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, input));
    return {
      ...sale,
      items,
      totalPriceUSD: Number(sale.totalPriceUSD),
    };
  }),

  // Get next invoice number (scoped to store)
  getNextInvoiceNumber: protectedProcedure.use(requirePermission("salesAdd")).query(async ({ ctx }) => {
    const [result] = await db.select({ cnt: sql<number>`COUNT(*)` }).from(schema.sales)
      .where(eq(schema.sales.storeId, ctx.user.storeId));
    return (result?.cnt || 0) + 1;
  }),

  // Payment method summary stats
  paymentSummary: protectedProcedure.use(requirePermission("salesView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const [cashResult] = await db.select({ count: sql<number>`COUNT(*)`, total: sql<number>`COALESCE(SUM(totalPriceDinar), 0)` })
      .from(schema.sales).where(and(eq(schema.sales.storeId, storeId), eq(schema.sales.paymentMethod, "cash")));
    const [electronicResult] = await db.select({ count: sql<number>`COUNT(*)`, total: sql<number>`COALESCE(SUM(totalPriceDinar), 0)` })
      .from(schema.sales).where(and(eq(schema.sales.storeId, storeId), eq(schema.sales.paymentMethod, "electronic")));
    const [creditResult] = await db.select({ count: sql<number>`COUNT(*)`, total: sql<number>`COALESCE(SUM(totalPriceDinar), 0)` })
      .from(schema.sales).where(and(eq(schema.sales.storeId, storeId), eq(schema.sales.saleType, "credit")));
    const [installmentResult] = await db.select({ count: sql<number>`COUNT(*)`, total: sql<number>`COALESCE(SUM(totalPriceDinar), 0)` })
      .from(schema.sales).where(and(eq(schema.sales.storeId, storeId), eq(schema.sales.saleType, "installment")));
    const [deliveryResult] = await db.select({ count: sql<number>`COUNT(*)`, total: sql<number>`COALESCE(SUM(totalPriceDinar), 0)` })
      .from(schema.sales).where(and(eq(schema.sales.storeId, storeId), eq(schema.sales.saleType, "delivery")));
    
    return {
      cash: { count: cashResult?.count || 0, total: cashResult?.total || 0 },
      electronic: { count: electronicResult?.count || 0, total: electronicResult?.total || 0 },
      credit: { count: creditResult?.count || 0, total: creditResult?.total || 0 },
      installment: { count: installmentResult?.count || 0, total: installmentResult?.total || 0 },
      delivery: { count: deliveryResult?.count || 0, total: deliveryResult?.total || 0 },
    };
  }),

  // Pending balances report (delivery + debts + overdue installments)
  pendingBalances: protectedProcedure.use(requirePermission("salesView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    
    // Delivery companies pending
    const deliveryCompanies = await db.select().from(schema.deliveryCompanies)
      .where(and(eq(schema.deliveryCompanies.storeId, storeId), eq(schema.deliveryCompanies.isActive, true)));
    const deliveryPending = deliveryCompanies.reduce((sum, c) => sum + (c.pendingBalanceDinar || 0), 0);
    
    // Active debts
    const activeDebts = await db.select().from(schema.debts)
      .where(and(eq(schema.debts.storeId, storeId), eq(schema.debts.status, "active")));
    const debtsPending = activeDebts.reduce((sum, d) => sum + parseFloat(d.remainingAmount || "0"), 0);
    
    // Active/overdue installments
    const activeInstallments = await db.select().from(schema.installments)
      .where(and(eq(schema.installments.storeId, storeId), sql`${schema.installments.status} IN ('active', 'overdue')`));
    const installmentsPending = activeInstallments.reduce((sum, i) => sum + parseFloat(i.remainingAmount || "0"), 0);
    
    // Overdue items (past due date)
    const today = new Date().toISOString().split("T")[0];
    const overdueDebts = activeDebts.filter(d => d.dueDate && d.dueDate < today);
    const overdueInstallments = activeInstallments.filter(i => i.nextPaymentDate && i.nextPaymentDate < today);
    
    return {
      delivery: { total: deliveryPending, count: deliveryCompanies.length },
      debts: { total: Math.round(debtsPending), count: activeDebts.length, overdue: overdueDebts.length },
      installments: { total: Math.round(installmentsPending), count: activeInstallments.length, overdue: overdueInstallments.length },
      grandTotal: Math.round(deliveryPending + debtsPending + installmentsPending),
    };
  }),

  // Create new sale - supports all product types
  create: protectedProcedure.use(requirePermission("salesAdd")).use(auditSaleCreate).input(createSaleSchema).mutation(async ({ input, ctx }) => {
    try {
    const saleId = nanoid();
    const userId = ctx.user.userId;

    // Calculate totals from items (before transaction)
    const subtotalDinar = input.items.reduce((s, item) => s + item.priceDinar, 0);
    const totalUSD = input.items.reduce((s, item) => s + item.priceUSD, 0);
    const discountAmount = input.discountAmount || 0;
    const totalDinar = subtotalDinar - discountAmount;
    const warrantyDays = input.warrantyDays || 0;

    // ========== ATOMIC TRANSACTION: All core financial operations ==========
    // If ANY step fails, ALL changes are rolled back automatically
    const txResult = await db.transaction(async (tx) => {
      // 1. Get next invoice number with FOR UPDATE lock (inside transaction = safe)
      const [maxResult] = await tx.select({ maxInv: sql<string>`(SELECT MAX(invoiceNumber) FROM sales WHERE invoiceNumber LIKE 'SN%' FOR UPDATE)` }).from(schema.sales)
        .where(sql`1=1`).limit(1);
      let invoiceNum = 1;
      if (maxResult?.maxInv) {
        const numPart = parseInt(maxResult.maxInv.replace('SN', ''), 10);
        if (!isNaN(numPart)) invoiceNum = numPart + 1;
      }
      const invoiceNumber = `SN${String(invoiceNum).padStart(4, '0')}`;

      // 2. Insert sale record
      await tx.insert(schema.sales).values({
        id: saleId,
        userId,
        storeId: ctx.user.storeId,
        invoiceNumber,
        sellerName: input.sellerName,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        saleDate: input.saleDate,
        totalPriceDinar: totalDinar,
        totalPriceUSD: totalUSD,
        subtotalDinar: subtotalDinar || 0,
        discountType: input.discountType || null,
        discountValue: input.discountValue || 0,
        discountAmount: discountAmount || 0,
        warrantyDays,
        warrantyNotes: input.warrantyNotes,
        paymentMethod: input.paymentMethod || "cash",
        saleType: input.saleType || "cash",
        deliveryCompanyId: input.deliveryCompanyId || null,
        deliveryFee: input.deliveryFee || 0,
        paymentReference: input.paymentReference || null,
      });

      // 3. Insert items and update inventory (atomic)
      for (const item of input.items) {
        let purchaseCostDinar = 0;
        const [invItem] = await tx.select().from(schema.inventory).where(eq(schema.inventory.id, item.inventoryId));
        if (invItem) {
          purchaseCostDinar = invItem.totalCostDinar || invItem.purchasePriceDinar || 0;
        }

        await tx.insert(schema.saleItems).values({
          id: nanoid(),
          userId,
          storeId: ctx.user.storeId,
          saleId,
          inventoryId: item.inventoryId,
          productType: item.productType,
          name: item.name,
          model: item.model || null,
          color: item.color || null,
          imei: item.imei || null,
          storage: item.storage || null,
          quantity: item.quantity,
          priceDinar: item.priceDinar,
          priceUSD: item.priceUSD,
          purchaseCostDinar,
        });

        // Update inventory based on product type
        if (item.productType === "phone") {
          await tx.update(schema.inventory)
            .set({ status: "sold", saleId, itemStatus: "sold" })
            .where(eq(schema.inventory.id, item.inventoryId));
          if (invItem?.purchaseId) {
            await tx.update(schema.supplierPurchases)
              .set({ status: "sold" })
              .where(eq(schema.supplierPurchases.id, invItem.purchaseId));
          }
        } else {
          if (invItem) {
            const newQuantity = (invItem.quantity || 0) - item.quantity;
            if (newQuantity <= 0) {
              await tx.update(schema.inventory)
                .set({ quantity: 0, status: "sold" })
                .where(eq(schema.inventory.id, item.inventoryId));
            } else {
              await tx.update(schema.inventory)
                .set({ quantity: newQuantity })
                .where(eq(schema.inventory.id, item.inventoryId));
            }
          }
        }

        // Log inventory movement (inside transaction for consistency)
        await tx.insert(schema.inventoryMovements).values({
          id: nanoid(),
          storeId: ctx.user.storeId,
          inventoryItemId: item.inventoryId,
          movementType: "out",
          quantity: item.quantity,
          productName: item.name || "",
          productType: item.productType,
          imei: item.imei || null,
          source: "inventory",
          destination: "sale",
          referenceType: "sale",
          referenceId: saleId,
          performedBy: ctx.user.name || ctx.user.userId,
          notes: `خروج بيع - العميل: ${input.customerName}`,
          movementDate: input.saleDate,
        });
      }

      // 4. Auto-create INSTALLMENT contract (inside transaction)
      if (input.saleType === "installment" && input.installmentMonths && input.installmentMonths > 0) {
        const installmentId = `inst-${nanoid(10)}`;
        const downPayment = input.installmentDownPayment || 0;
        const remainingAfterDown = totalDinar - downPayment;
        const monthlyPayment = Math.ceil(remainingAfterDown / input.installmentMonths);
        const startParts = input.saleDate.split("-");
        const startDateObj = new Date(parseInt(startParts[0]), parseInt(startParts[1]) - 1, parseInt(startParts[2]));
        startDateObj.setMonth(startDateObj.getMonth() + 1);
        const nextPaymentDate = startDateObj.toISOString().split("T")[0];
        await tx.insert(schema.installments).values({
          id: installmentId,
          storeId: ctx.user.storeId,
          userId,
          customerName: input.customerName,
          customerPhone: input.customerPhone || null,
          itemDescription: input.items.map(i => i.name).join(", "),
          currency: "IQD",
          totalPrice: totalDinar.toString(),
          downPayment: downPayment.toString(),
          monthlyPayment: monthlyPayment.toString(),
          numberOfMonths: input.installmentMonths,
          paidMonths: 0,
          paidAmount: downPayment.toString(),
          remainingAmount: remainingAfterDown.toString(),
          startDate: input.saleDate,
          nextPaymentDate,
          status: "active",
          notes: `مرتبط بفاتورة ${invoiceNumber}`,
        });
        if (downPayment > 0) {
          await tx.insert(schema.installmentPayments).values({
            id: nanoid(),
            installmentId,
            amount: downPayment.toString(),
            paymentDate: input.saleDate,
            monthNumber: 0,
            paymentMethod: input.paymentMethod || "cash",
            notes: "دفعة أولى",
          });
        }
        await tx.update(schema.sales).set({ linkedInstallmentId: installmentId }).where(eq(schema.sales.id, saleId));
      }

      // 5. Auto-create DEBT record (inside transaction)
      if (input.saleType === "credit") {
        const debtDescription = `بيع بالأجل - فاتورة ${invoiceNumber}: ${input.items.map(i => i.name).join(", ")}`;
        let existingDebt = null;
        if (input.customerPhone) {
          const [found] = await tx.select().from(schema.debts)
            .where(and(eq(schema.debts.storeId, ctx.user.storeId), eq(schema.debts.customerPhone, input.customerPhone), eq(schema.debts.status, "active"), eq(schema.debts.currency, "IQD"))).limit(1);
          existingDebt = found || null;
        }
        if (!existingDebt) {
          const [found] = await tx.select().from(schema.debts)
            .where(and(eq(schema.debts.storeId, ctx.user.storeId), eq(schema.debts.customerName, input.customerName), eq(schema.debts.status, "active"), eq(schema.debts.currency, "IQD"))).limit(1);
          existingDebt = found || null;
        }
        if (existingDebt) {
          const currentTotal = parseFloat(existingDebt.totalAmount as string) || 0;
          const currentPaid = parseFloat(existingDebt.paidAmount as string) || 0;
          const newTotal = currentTotal + totalDinar;
          const newRemaining = newTotal - currentPaid;
          await tx.update(schema.debts).set({ totalAmount: newTotal.toString(), remainingAmount: newRemaining.toString(), status: "active", updatedAt: new Date() }).where(eq(schema.debts.id, existingDebt.id));
          await tx.insert(schema.debtTransactions).values({ id: `dtx-${nanoid(10)}`, debtId: existingDebt.id, type: "purchase", amount: totalDinar.toString(), description: debtDescription, transactionDate: input.saleDate, saleId, notes: `فاتورة ${invoiceNumber}` });
          await tx.update(schema.sales).set({ linkedDebtId: existingDebt.id }).where(eq(schema.sales.id, saleId));
        } else {
          const debtId = `debt-${nanoid(10)}`;
          await tx.insert(schema.debts).values({ id: debtId, storeId: ctx.user.storeId, userId, customerName: input.customerName, customerPhone: input.customerPhone || null, description: debtDescription, currency: "IQD", totalAmount: totalDinar.toString(), paidAmount: "0", remainingAmount: totalDinar.toString(), status: "active", notes: `مرتبط بفاتورة ${invoiceNumber}` });
          await tx.insert(schema.debtTransactions).values({ id: `dtx-${nanoid(10)}`, debtId, type: "purchase", amount: totalDinar.toString(), description: debtDescription, transactionDate: input.saleDate, saleId, notes: `فاتورة ${invoiceNumber}` });
          await tx.update(schema.sales).set({ linkedDebtId: debtId }).where(eq(schema.sales.id, saleId));
        }
      }

      // 6. Auto-create DELIVERY transaction (inside transaction)
      if (input.saleType === "delivery" && input.deliveryCompanyId) {
        const deliveryTxId = nanoid();
        await tx.insert(schema.deliveryTransactions).values({ id: deliveryTxId, storeId: ctx.user.storeId, deliveryCompanyId: input.deliveryCompanyId, saleId, transactionType: "sale", amountDinar: totalDinar, deliveryFee: input.deliveryFee || 0, transactionDate: input.saleDate, notes: `فاتورة ${invoiceNumber} - ${input.customerName}` });
        await tx.update(schema.deliveryCompanies).set({ pendingBalanceDinar: sql`pending_balance_dinar + ${totalDinar}`, totalDeliveries: sql`total_deliveries + 1` }).where(eq(schema.deliveryCompanies.id, input.deliveryCompanyId));
        await tx.update(schema.sales).set({ linkedDeliveryId: deliveryTxId }).where(eq(schema.sales.id, saleId));
      }

      return { invoiceNumber };
    });
    // ========== END ATOMIC TRANSACTION ==========

    const invoiceNumber = txResult.invoiceNumber;
    
    // === NON-CRITICAL SIDE EFFECTS (outside transaction — failures won't rollback the sale) ===

    // Loyalty points
    let loyaltyPointsEarned = 0;
    let loyaltyCustomerId: number | null = null;
    let spinEligible = false;
    let discountEligible = false;
    let discountPoints = 0;
    let activeRaffleTitle: string | null = null;
    let customerTotalPoints = 0;
    
    if (input.customerPhone) {
      try {
        // Get loyalty settings
        const [loyaltySettingsRow] = await db.select().from(schema.loyaltySettings)
          .where(eq(schema.loyaltySettings.storeId, ctx.user.storeId))
          .limit(1);
        
        if (loyaltySettingsRow && loyaltySettingsRow.isActive) {
          const pointsPer1000 = loyaltySettingsRow.pointsPer1000Iqd || 1;
          const spinMinAmount = loyaltySettingsRow.minInvoiceForSpin || 25000;
          
          // Calculate points earned
          loyaltyPointsEarned = Math.floor(totalDinar / 1000) * pointsPer1000;
          
          if (loyaltyPointsEarned > 0) {
            // Find or create loyalty customer
            let [customer] = await db.select().from(schema.loyaltyCustomers)
              .where(and(
                eq(schema.loyaltyCustomers.storeId, ctx.user.storeId),
                eq(schema.loyaltyCustomers.phone, input.customerPhone)
              ))
              .limit(1);
            
            if (!customer) {
              await db.insert(schema.loyaltyCustomers).values({
                userId: ctx.user.userId,
                storeId: ctx.user.storeId,
                phone: input.customerPhone,
                name: input.customerName || null,
                totalPoints: loyaltyPointsEarned,
                lifetimePoints: loyaltyPointsEarned,
              });
              [customer] = await db.select().from(schema.loyaltyCustomers)
                .where(and(
                  eq(schema.loyaltyCustomers.storeId, ctx.user.storeId),
                  eq(schema.loyaltyCustomers.phone, input.customerPhone)
                ))
                .limit(1);
            } else {
              await db.update(schema.loyaltyCustomers).set({
                totalPoints: (customer.totalPoints || 0) + loyaltyPointsEarned,
                lifetimePoints: (customer.lifetimePoints || 0) + loyaltyPointsEarned,
                name: input.customerName || customer.name,
                lastVisit: new Date(),
              }).where(eq(schema.loyaltyCustomers.id, customer.id));
            }
            
            loyaltyCustomerId = customer?.id || null;
            
            // Log points transaction
            await db.insert(schema.pointsTransactions).values({
              userId: ctx.user.userId,
              storeId: ctx.user.storeId,
              customerPhone: input.customerPhone,
              invoiceId: saleId,
              pointsAdded: loyaltyPointsEarned,
              pointsDeducted: 0,
              reason: "purchase",
              notes: `نقاط من فاتورة ${invoiceNumber}`,
            });
          }
          
          // Check spin eligibility
          spinEligible = totalDinar >= spinMinAmount;
        }
      } catch (loyaltyErr) {
        console.error('[Loyalty Error]', loyaltyErr);
        // Don't fail the sale if loyalty fails
      }
    }

    // Check discount eligibility and active raffles (non-critical)
    if (input.customerPhone) {
      try {
        // Get updated customer points
        const [updatedCustomer] = await db.select().from(schema.loyaltyCustomers)
          .where(and(
            eq(schema.loyaltyCustomers.storeId, ctx.user.storeId),
            eq(schema.loyaltyCustomers.phone, input.customerPhone)
          ))
          .limit(1);
        
        if (updatedCustomer) {
          customerTotalPoints = updatedCustomer.totalPoints || 0;
          // Get loyalty settings for discount threshold
          const [ls] = await db.select().from(schema.loyaltySettings)
            .where(eq(schema.loyaltySettings.storeId, ctx.user.storeId))
            .limit(1);
          if (ls) {
            const pointsFor1000 = ls.pointsFor1000Discount || 8;
            // Customer is eligible for discount if they have enough points for at least 1000 IQD
            discountEligible = customerTotalPoints >= pointsFor1000;
            discountPoints = customerTotalPoints;
          }
        }
        
        // Check for active/upcoming raffles
        const [activeRaffle] = await db.select().from(schema.raffles)
          .where(and(
            eq(schema.raffles.storeId, ctx.user.storeId),
            sql`${schema.raffles.status} IN ('active', 'upcoming')`
          ))
          .limit(1);
        if (activeRaffle) {
          activeRaffleTitle = activeRaffle.title;
        }
      } catch (e) {
        console.error('[Post-sale eligibility check error]', e);
      }
    }

    // === AUTO-CREATE WARRANTIES (non-critical — outside transaction) ===
    if (warrantyDays > 0) {
      try {
        for (const item of input.items) {
          if (item.productType !== "phone") continue;
          const year = new Date().getFullYear();
          const wrPrefix = `WR-${year}-`;
          const [latestWr] = await db.select({ warrantyNumber: schema.warranties.warrantyNumber })
            .from(schema.warranties)
            .where(and(eq(schema.warranties.storeId, ctx.user.storeId), like(schema.warranties.warrantyNumber, `${wrPrefix}%`)))
            .orderBy(desc(schema.warranties.warrantyNumber))
            .limit(1);
          const lastNum = latestWr ? parseInt(latestWr.warrantyNumber.replace(wrPrefix, "")) || 0 : 0;
          const warrantyNumber = `${wrPrefix}${String(lastNum + 1).padStart(4, "0")}`;
          const startDate = input.saleDate;
          const endDateObj = new Date(startDate);
          endDateObj.setDate(endDateObj.getDate() + warrantyDays);
          const endDate = endDateObj.toISOString().split("T")[0];
          await db.insert(schema.warranties).values({
            id: `wr-${nanoid(10)}`,
            storeId: ctx.user.storeId,
            saleId,
            warrantyNumber,
            customerName: input.customerName,
            customerPhone: input.customerPhone || null,
            deviceName: item.name,
            deviceModel: item.model || null,
            deviceColor: item.color || null,
            deviceImei: item.imei || null,
            deviceStorage: item.storage || null,
            warrantyType: "comprehensive",
            startDate,
            durationDays: warrantyDays,
            endDate,
            conditions: null,
            exclusions: "لا تشمل: السقوط، الماء، الكسر، فتح الجهاز من جهة غير معتمدة",
            notes: input.warrantyNotes || null,
            status: "active",
          });
        }
      } catch (e) {
        console.error('[Auto-warranty creation error]', e);
      }
    }

    // Notifications for low stock (non-critical)
    for (const item of input.items) {
      try {
        const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, item.inventoryId));
        if (invItem && item.productType !== "phone") {
          const qty = invItem.quantity || 0;
          if (qty <= 0) {
            const { createStoreNotification } = await import("./notificationRouter");
            await createStoreNotification({ storeId: ctx.user.storeId, type: "low_stock", category: "inventory", title: `نفذ المخزون: ${invItem.name}`, message: `${invItem.name} نفذ بالكامل - أعد الطلب من المورد`, relatedEntityId: item.inventoryId, relatedEntityType: "inventory", actionUrl: "/inventory", priority: "high" });
          } else if (qty <= 5) {
            const { createStoreNotification } = await import("./notificationRouter");
            await createStoreNotification({ storeId: ctx.user.storeId, type: "low_stock", category: "inventory", title: `مخزون منخفض: ${invItem.name}`, message: `الكمية المتبقية: ${qty} فقط`, relatedEntityId: item.inventoryId, relatedEntityType: "inventory", actionUrl: "/inventory", priority: "normal" });
          }
        }
      } catch (e) { /* non-critical */ }
    }

    // Cash register & journal (non-critical)
    try {
      if (input.paymentMethod === "cash" && input.saleType === "cash") {
        await addCashTransaction({
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          transactionType: "sale",
          direction: "in",
          amountIQD: totalDinar,
          description: `بيع فاتورة #${invoiceNumber} — ${input.customerName}`,
          referenceType: "sale",
          referenceId: saleId,
        });
      }
      await addJournalEntry({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        entryType: "sale",
        description: `بيع فاتورة #${invoiceNumber} — ${input.customerName} — ${totalDinar.toLocaleString()} IQD`,
        debitAmountIQD: totalDinar,
        referenceType: "sale",
        referenceId: saleId,
        relatedParty: input.customerName,
      });
    } catch (e) { console.error('[Cash/Journal integration error]', e); }

    return { id: saleId, invoiceNumber, loyaltyPointsEarned, spinEligible, loyaltyCustomerId, discountEligible, discountPoints, activeRaffleTitle, customerTotalPoints };
    } catch (error: any) {
      console.error('[Sales Create Error]', error?.message || error);
      throw error;
    }
  }),
  // Update sale
  update: protectedProcedure.use(requirePermission("salesEdit")).input(updateSaleSchema).mutation(async ({ input, ctx }) => {
    const { id, warrantyPeriod, warrantyDays, ...data } = input;
    // SECURITY: Verify sale belongs to user's store (prevents IDOR)
    const [existingSale] = await db.select({ id: schema.sales.id }).from(schema.sales)
      .where(and(eq(schema.sales.id, id), eq(schema.sales.storeId, ctx.user.storeId)))
      .limit(1);
    if (!existingSale) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'عملية البيع غير موجودة' });
    }
    const updateData: any = { ...data };
    if (warrantyDays !== undefined) {
      updateData.warrantyDays = warrantyDays;
    } else if (warrantyPeriod === "none") {
      updateData.warrantyDays = 0;
    }
    await db.update(schema.sales).set(updateData).where(and(eq(schema.sales.id, id), eq(schema.sales.storeId, ctx.user.storeId)));

    // Sync loyalty customer when phone is added/updated on a sale
    if (input.customerPhone) {
      try {
        const [existing] = await db.select().from(schema.loyaltyCustomers)
          .where(and(
            eq(schema.loyaltyCustomers.storeId, ctx.user.storeId),
            eq(schema.loyaltyCustomers.phone, input.customerPhone)
          ))
          .limit(1);
        if (existing) {
          // Update name if changed
          if (input.customerName && input.customerName !== existing.name) {
            await db.update(schema.loyaltyCustomers)
              .set({ name: input.customerName, lastVisit: new Date() })
              .where(eq(schema.loyaltyCustomers.id, existing.id));
          }
        } else {
          // Create loyalty customer from sale edit
          await db.insert(schema.loyaltyCustomers).values({
            userId: ctx.user.userId,
            storeId: ctx.user.storeId,
            phone: input.customerPhone,
            name: input.customerName || null,
            totalPoints: 0,
            lifetimePoints: 0,
          });
        }
      } catch (e) {
        console.error('[Loyalty Sync Error]', e);
      }
    }

    return { success: true };
  }),

  // Update sale item
  updateItem: protectedProcedure.use(requirePermission("salesEdit")).use(auditSaleItemUpdate).input(z.object({
    saleId: z.string(),
    itemId: z.string(),
    data: saleItemSchema.partial(),
  })).mutation(async ({ input, ctx }) => {
    // SECURITY: Verify parent sale belongs to user's store (prevents IDOR)
    const [parentSale] = await db.select({ id: schema.sales.id }).from(schema.sales)
      .where(and(eq(schema.sales.id, input.saleId), eq(schema.sales.storeId, ctx.user.storeId)))
      .limit(1);
    if (!parentSale) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'عملية البيع غير موجودة' });
    }
    await db.update(schema.saleItems).set(input.data).where(eq(schema.saleItems.id, input.itemId));
    
    // Recalculate sale totals
    const items = await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, input.saleId));
    const totalDinar = items.reduce((sum, item) => sum + (item.priceDinar || 0), 0);
    const totalUSD = items.reduce((sum, item) => sum + (item.priceUSD || 0), 0);
    
    await db.update(schema.sales).set({
      totalPriceDinar: totalDinar,
      totalPriceUSD: totalUSD,
    }).where(eq(schema.sales.id, input.saleId));
    
    return { success: true };
  }),

  // Delete sale - restore inventory
  delete: protectedProcedure.use(requirePermission("salesDelete")).use(auditSaleDelete).input(z.string()).mutation(async ({ input, ctx }) => {
    // SECURITY: Verify sale belongs to user's store (prevents IDOR)
    const [existingSale] = await db.select({ id: schema.sales.id }).from(schema.sales)
      .where(and(eq(schema.sales.id, input), eq(schema.sales.storeId, ctx.user.storeId)))
      .limit(1);
    if (!existingSale) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'عملية البيع غير موجودة' });
    }
    // Get items to restore inventory
    const items = await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, input));
    
    // Restore inventory items
    for (const item of items) {
      if (item.inventoryId) {
        if (item.productType === "phone") {
          // Phone: restore status to in_stock
          await db.update(schema.inventory)
            .set({ status: "in_stock", saleId: null })
            .where(eq(schema.inventory.id, item.inventoryId));
        } else {
          // Quantity-based: add quantity back
          const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, item.inventoryId));
          if (invItem) {
            const newQuantity = (invItem.quantity || 0) + (item.quantity || 1);
            await db.update(schema.inventory)
              .set({ quantity: newQuantity, status: "in_stock" })
              .where(eq(schema.inventory.id, item.inventoryId));
          }
        }
        // Auto-log: item returned to stock from deleted sale
        await db.insert(schema.inventoryMovements).values({
          id: nanoid(),
          storeId: ctx.user.storeId,
          inventoryItemId: item.inventoryId,
          movementType: "in",
          quantity: item.quantity || 1,
          productName: item.name || "",
          productType: item.productType || "phone",
          imei: item.imei || null,
          source: "return",
          destination: "inventory",
          referenceType: "sale_delete",
          referenceId: input,
          performedBy: ctx.user.name || ctx.user.userId,
          notes: `إرجاع للمخزن - حذف عملية بيع`,
          movementDate: new Date().toISOString().split("T")[0],
        });
      }
    }
    
    // Delete items
    await db.delete(schema.saleItems).where(eq(schema.saleItems.saleId, input));
    
    // Delete sale
    await db.delete(schema.sales).where(eq(schema.sales.id, input));
    
    return { success: true };
  }),

  // Delete sale item
  deleteItem: protectedProcedure.use(requirePermission("salesDelete")).use(auditSaleItemDelete).input(z.object({
    saleId: z.string(),
    itemId: z.string(),
  })).mutation(async ({ input, ctx }) => {
    // SECURITY: Verify parent sale belongs to user's store (prevents IDOR)
    const [parentSale] = await db.select({ id: schema.sales.id }).from(schema.sales)
      .where(and(eq(schema.sales.id, input.saleId), eq(schema.sales.storeId, ctx.user.storeId)))
      .limit(1);
    if (!parentSale) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'عملية البيع غير موجودة' });
    }
    // Get item to restore inventory
    const [item] = await db.select().from(schema.saleItems).where(eq(schema.saleItems.id, input.itemId));
    
    if (item?.inventoryId) {
      if (item.productType === "phone") {
        await db.update(schema.inventory)
          .set({ status: "in_stock", saleId: null })
          .where(eq(schema.inventory.id, item.inventoryId));
      } else {
        const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, item.inventoryId));
        if (invItem) {
          const newQuantity = (invItem.quantity || 0) + (item.quantity || 1);
          await db.update(schema.inventory)
            .set({ quantity: newQuantity, status: "in_stock" })
            .where(eq(schema.inventory.id, item.inventoryId));
        }
      }
    }
    
    // Delete item
    await db.delete(schema.saleItems).where(eq(schema.saleItems.id, input.itemId));
    
    // Recalculate sale totals
    const items = await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, input.saleId));
    
    if (items.length === 0) {
      // Delete sale if no items left
      await db.delete(schema.sales).where(eq(schema.sales.id, input.saleId));
    } else {
      const totalDinar = items.reduce((sum, item) => sum + (item.priceDinar || 0), 0);
      const totalUSD = items.reduce((sum, item) => sum + (item.priceUSD || 0), 0);
      
      await db.update(schema.sales).set({
        totalPriceDinar: totalDinar,
        totalPriceUSD: totalUSD,
      }).where(eq(schema.sales.id, input.saleId));
    }
    
    return { success: true };
  }),

  // Get profit statistics (scoped to store)
  // OPTIMIZED: Uses SQL aggregation instead of fetching all rows
  profitStats: protectedProcedure.use(requirePermission("salesView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    
    try {
    // Use parallel SQL aggregation queries instead of loading all rows
    const [salesAgg, costAgg, returnsAgg] = await Promise.all([
      // Sales aggregation
      db.execute(sql`SELECT 
        COALESCE(SUM(totalPriceDinar), 0) as totalSalesDinar,
        COALESCE(SUM(totalPriceUSD), 0) as totalSalesUSD,
        COUNT(*) as salesCount
        FROM sales WHERE store_id = ${storeId}`),
      // COGS from sale_items (consistent with accounting overview)
      db.execute(sql`SELECT 
        COALESCE(SUM(si.purchase_cost_dinar), 0) as totalPurchaseCostDinar,
        COUNT(*) as soldItemsCount
        FROM sale_items si
        JOIN sales s ON si.sale_id = s.id
        WHERE s.store_id = ${storeId}`),
      // Returns aggregation
      db.execute(sql`SELECT 
        COALESCE(SUM(refundAmountDinar), 0) as totalRefundsDinar,
        COUNT(*) as returnsCount
        FROM \`returns\` WHERE status = 'completed' AND store_id = ${storeId}`),
    ]);
    
    const salesRow = (salesAgg as any)[0]?.[0] || {};
    const costRow = (costAgg as any)[0]?.[0] || {};
    const retRow = (returnsAgg as any)[0]?.[0] || {};
    
    const totalSalesDinar = Number(salesRow.totalSalesDinar) || 0;
    const totalSalesUSD = Number(salesRow.totalSalesUSD) || 0;
    const totalPurchaseCostDinar = Number(costRow.totalPurchaseCostDinar) || 0;
    const totalMaintenanceCostDinar = 0; // maintenance cost is included in purchaseCostDinar at sale time
    const totalRefundsDinar = Number(retRow.totalRefundsDinar) || 0;
    
    const totalCostDinar = totalPurchaseCostDinar + totalMaintenanceCostDinar;
    const grossProfitDinar = totalSalesDinar - totalCostDinar;
    const netProfitDinar = grossProfitDinar - totalRefundsDinar;
    const profitMargin = totalSalesDinar > 0 ? (netProfitDinar / totalSalesDinar) * 100 : 0;
    
    return {
      totalSalesDinar,
      totalSalesUSD,
      totalPurchaseCostDinar,
      totalMaintenanceCostDinar,
      totalCostDinar,
      totalRefundsDinar,
      grossProfitDinar,
      netProfitDinar,
      profitMargin,
      salesCount: Number(salesRow.salesCount) || 0,
      soldItemsCount: Number(costRow.soldItemsCount) || 0,
      returnsCount: Number(retRow.returnsCount) || 0,
    };
    } catch (error) {
      console.error("profitStats error:", error);
      return {
        totalSalesDinar: 0, totalSalesUSD: 0, totalPurchaseCostDinar: 0,
        totalMaintenanceCostDinar: 0, totalCostDinar: 0, totalRefundsDinar: 0,
        grossProfitDinar: 0, netProfitDinar: 0, profitMargin: 0,
        salesCount: 0, soldItemsCount: 0, returnsCount: 0,
      };
    }
  }),

  // Bulk delete
  bulkDelete: protectedProcedure.use(requirePermission("salesDelete")).use(bulkOperationRateLimit).use(auditSaleBulkDelete).input(z.array(z.string())).mutation(async ({ input, ctx }) => {
    for (const id of input) {
      const items = await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, id));
      
      for (const item of items) {
        if (item.inventoryId) {
          if (item.productType === "phone") {
            await db.update(schema.inventory)
              .set({ status: "in_stock", saleId: null })
              .where(eq(schema.inventory.id, item.inventoryId));
          } else {
            const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, item.inventoryId));
            if (invItem) {
              const newQuantity = (invItem.quantity || 0) + (item.quantity || 1);
              await db.update(schema.inventory)
                .set({ quantity: newQuantity, status: "in_stock" })
                .where(eq(schema.inventory.id, item.inventoryId));
            }
          }
        }
      }
      
      await db.delete(schema.saleItems).where(eq(schema.saleItems.saleId, id));
      await db.delete(schema.sales).where(eq(schema.sales.id, id));
    }
    
    return { success: true };
  }),

  // Product Turnover Analysis (معدل دوران الأصناف)
  productTurnover: protectedProcedure.use(requirePermission("salesView")).input(z.object({
    dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    productType: z.enum(["phone", "accessory", "spare_part", "other"]).optional(),
    limit: z.number().min(1).max(100).default(20),
  }).optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const limit = input?.limit || 20;

    // Build parameterized conditions (SAFE - no string interpolation)
    const conditions: any[] = [
      eq(schema.saleItems.storeId, storeId),
      ne(schema.saleItems.status, "returned"),
    ];
    if (input?.dateFrom) conditions.push(gte(schema.sales.saleDate, input.dateFrom));
    if (input?.dateTo) conditions.push(lte(schema.sales.saleDate, input.dateTo));
    if (input?.productType) conditions.push(eq(schema.saleItems.productType, input.productType));

    // Top sellers by quantity (parameterized)
    const topSellers = await db.select({
      productName: schema.saleItems.name,
      productType: schema.saleItems.productType,
      totalQuantitySold: sum(schema.saleItems.quantity).as("totalQuantitySold"),
      totalTransactions: countDistinct(schema.saleItems.saleId).as("totalTransactions"),
      totalRevenueDinar: sum(schema.saleItems.priceDinar).as("totalRevenueDinar"),
      totalRevenueUSD: sum(schema.saleItems.priceUSD).as("totalRevenueUSD"),
    }).from(schema.saleItems)
      .innerJoin(schema.sales, eq(schema.sales.id, schema.saleItems.saleId))
      .where(and(...conditions))
      .groupBy(schema.saleItems.name, schema.saleItems.productType)
      .orderBy(desc(sum(schema.saleItems.quantity)))
      .limit(limit);

    // Top profit products (parameterized)
    const topProfit = await db.select({
      productName: schema.saleItems.name,
      productType: schema.saleItems.productType,
      totalQuantitySold: sum(schema.saleItems.quantity).as("totalQuantitySold"),
      totalRevenueDinar: sum(schema.saleItems.priceDinar).as("totalRevenueDinar"),
      totalCostDinar: sql<number>`SUM(${schema.saleItems.purchaseCostDinar} * ${schema.saleItems.quantity})`.as("totalCostDinar"),
      totalProfitDinar: sql<number>`SUM(${schema.saleItems.priceDinar}) - SUM(${schema.saleItems.purchaseCostDinar} * ${schema.saleItems.quantity})`.as("totalProfitDinar"),
      profitMarginPercent: sql<number>`CASE WHEN SUM(${schema.saleItems.priceDinar}) > 0 THEN ROUND((SUM(${schema.saleItems.priceDinar}) - SUM(${schema.saleItems.purchaseCostDinar} * ${schema.saleItems.quantity})) / SUM(${schema.saleItems.priceDinar}) * 100, 1) ELSE 0 END`.as("profitMarginPercent"),
    }).from(schema.saleItems)
      .innerJoin(schema.sales, eq(schema.sales.id, schema.saleItems.saleId))
      .where(and(...conditions))
      .groupBy(schema.saleItems.name, schema.saleItems.productType)
      .orderBy(desc(sql`SUM(${schema.saleItems.priceDinar}) - SUM(${schema.saleItems.purchaseCostDinar} * ${schema.saleItems.quantity})`))
      .limit(limit);

    // Overall stats (parameterized)
    const [overallStats] = await db.select({
      uniqueProducts: countDistinct(schema.saleItems.name).as("uniqueProducts"),
      totalUnitsSold: sum(schema.saleItems.quantity).as("totalUnitsSold"),
      totalRevenueDinar: sum(schema.saleItems.priceDinar).as("totalRevenueDinar"),
      totalProfitDinar: sql<number>`SUM(${schema.saleItems.priceDinar}) - SUM(${schema.saleItems.purchaseCostDinar} * ${schema.saleItems.quantity})`.as("totalProfitDinar"),
    }).from(schema.saleItems)
      .innerJoin(schema.sales, eq(schema.sales.id, schema.saleItems.saleId))
      .where(and(...conditions));

    return {
      topSellers,
      topProfit,
      stats: overallStats || { uniqueProducts: 0, totalUnitsSold: 0, totalRevenueDinar: 0, totalProfitDinar: 0 },
    };
  }),
});
import { addCashTransaction, addJournalEntry } from "./cashRegisterRouter";
