import { freightComponent } from "./v2freightCost";
import { bankDocumentSelection } from "../shared/v4bankSelection";
import { prepareV5BankDocument, postV5BankDocument, reverseV5BankDocument, withV5BankOperation } from "./v5bankDocument";
import { postInventoryLedger, inventoryPhysicalQuantity, stockUnitCost, assertStableTracking } from "./rem24inventoryPosting";
import { v2Enabled } from "./v2Gate";
import { advancesFunds } from "../drizzle/v2advances";
import { preturnDocuments } from "../drizzle/v2preturn";
import { postStockWriterMovement, stockRepairTransfer } from "./v4stockWriter";
import { supplierOpening } from "./supplierOpening";
import { readSupplierStatementPeriod, readSupplierStatementPage } from "./supplierStatementPerformance";
import { statementUsesTiDB } from "./statementEngine";
import { archiveSupplierReceipt, correctionInput, matchesReceipt } from "./supplierReceiptCorrection";
import { z } from "zod";
import { correctedPurchase, correctionDelta, loadPurchaseCorrections, PURCHASE_CORRECTION_ACTION } from "./purchaseCorrection";
import { db, schema } from "./db";
import { eq, ne, desc, sql, and, gte, lte, like, or, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { supplierSchema, supplierUpdateSchema, inventoryItemSchema, productTypeEnum } from "./schemas";
import { auditPurchaseCreate } from "./middleware/auditTrail";
import { addCashTransaction, addJournalEntry, requireCashTransaction } from "./financePostingService";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { assertNoActiveFreight } from "./v2freightGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { assertSupplierIdentityAvailable } from "./supplierIdentityGuard";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { calculatePurchaseUnitCostIQD } from "./maintenanceCost";
import { appendMaintenanceEvent } from "./maintenanceWorkflow";
import { MAINTENANCE_PRIORITIES } from "./maintenanceAssignment";
import { assignMaintenanceTechnician } from "./maintenanceQueue";
import { businessDate, isCanonicalBusinessDate } from "../shared/businessDate";
import { buildSupplierPeriodReadModel, supplierPaymentHistory } from "./supplierReadModel";
import { operationRequestId, operationFingerprint, withOperation } from "./operationReceipt";
import {
  getPurchaseInventoryAvailabilityEnrichment,
  MAX_PURCHASE_INVENTORY_AVAILABILITY_BATCH,
} from "./purchaseInventoryAvailability";
import { CUSTOMER_PURCHASE_SUPPLIER_ID } from "../shared/customerPurchase";
import { assertImeisAvailable, normalizeImei } from "./imeiGuard";
import { assertDerivedIqdCost, assertPurchaseMoney, assertPurchaseUnitAndTotal, assertSupplierBalanceFits, assertWholeSalePrice } from "./purchaseMoney";
import { EXISTING_STOCK_SUPPLIER_ID } from "../shared/existingStock";
import { loadCustomerPurchaseSummaries } from "./customerPurchaseSummaries";
import { PURCHASE_PAYMENT_CHANNELS, PURCHASE_PAYMENT_METHODS } from "../shared/purchasePayment";
import {
  insertPurchasePaymentTerms,
  loadPurchaseTermsState,
  loadSupplierPurchasePaymentSummaries,
  postSupplierPurchasePayment,
  resolvePurchasePayment,
} from "./purchasePaymentTerms";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_INVENTORY_QUANTITY = 100_000;
const positiveQuantity = z.number().int().min(1).max(MAX_INVENTORY_QUANTITY);
const nonNegativeQuantity = z.number().int().min(0).max(MAX_INVENTORY_QUANTITY);
const nonNegativeAmount = z.number().finite().nonnegative();
const positiveAmount = z.number().finite().positive();

async function supplierStockOperation<T>(tx: any, actor: any, kind: string, input: any, run: () => Promise<T>) {
  await lockStoreFinance(actor.storeId, tx);
  return withOperation(tx, actor, kind, input, run);
}

async function enrichPurchaseReadsWithInventoryAvailability<T extends { id: string }>(storeId: string, purchases: readonly T[]) {
  const enrichmentByPurchaseId = new Map();
  for (let index = 0; index < purchases.length; index += MAX_PURCHASE_INVENTORY_AVAILABILITY_BATCH) {
    const purchaseIds = purchases.slice(index, index + MAX_PURCHASE_INVENTORY_AVAILABILITY_BATCH).map(purchase => purchase.id);
    const batch = await getPurchaseInventoryAvailabilityEnrichment(storeId, purchaseIds);
    for (const [purchaseId, enrichment] of batch) enrichmentByPurchaseId.set(purchaseId, enrichment);
  }

  const customerIds = purchases
    .filter(purchase => (purchase as { supplierId?: string }).supplierId === CUSTOMER_PURCHASE_SUPPLIER_ID)
    .map(purchase => purchase.id);
  const customerById = await loadCustomerPurchaseSummaries(storeId, customerIds);
  const paymentById = await loadSupplierPurchasePaymentSummaries(storeId, purchases.map(purchase => purchase.id));
  const corrections = await loadPurchaseCorrections(db, storeId, purchases.map(purchase => purchase.id));
  return purchases.map(purchase => {
    const enrichment = enrichmentByPurchaseId.get(purchase.id);
    const current = correctedPurchase(purchase, corrections);
    const terms = paymentById.get(purchase.id);
    return {
      ...purchase,
      ...current,
      originalPurchase: purchase,
      // «من زبون»: seller + settlement summary; null for supplier purchases.
      customerPurchase: customerById.get(purchase.id) || null,
      // نقد / آجل / جزئي chosen at purchase time; null for purchases made before the feature (= credit).
      paymentTerms: terms && current.correctionCount ? { ...terms, total: Number(current.priceOriginal) * Number((purchase as any).quantity || 1),
        remaining: Math.max(0, Math.round((Number(current.priceOriginal) * Number((purchase as any).quantity || 1) - terms.paid) * 100) / 100) } : terms || null,
      // Keep the legacy price fallback semantics unchanged when no inventory row exists.
      salePriceDinar: enrichment?.salePriceDinar || 0,
      inventoryAvailability: enrichment?.inventoryAvailability || {
        state: "unlinked" as const,
        recordedQuantity: null,
        availableQuantity: null,
        linkedInventoryCount: 0,
      },
    };
  });
}

/** Canonical business dates avoid lexical accounting-period bypasses. */
const isoDate = z.string().regex(ISO_DATE_PATTERN, "التاريخ يجب أن يكون بصيغة YYYY-MM-DD").refine(isCanonicalBusinessDate, "التاريخ غير صالح");

// ============ SUPPLIERS ROUTER ============
// Contains: suppliers, supplierPurchases, supplierPayments

export const suppliersListRouter = router({
  list: protectedProcedure.use(requirePermission("suppliersView")).query(async ({ input, ctx }) => {
    return db.select().from(schema.suppliers)
      .where(eq(schema.suppliers.storeId, ctx.user.storeId))
      .orderBy(desc(schema.suppliers.createdAt));
  }),

  create: protectedProcedure.use(requirePermission("suppliersManage")).input(supplierSchema).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    await db.transaction(async (tx) => {
      await assertSupplierIdentityAvailable(tx, ctx.user.storeId, input);
      await tx.insert(schema.suppliers).values({ id, userId: ctx.user.userId, storeId: ctx.user.storeId, name: input.name, phone: input.phone, email: input.email, address: input.address, notes: input.notes, preferredCurrency: input.preferredCurrency });
    });
    return { id };
  }),

  update: protectedProcedure.use(requirePermission("suppliersManage")).input(z.object({
    id: z.string(),
    data: supplierUpdateSchema,
  })).mutation(async ({ input, ctx }) => {
    await db.transaction(async (tx) => {
      await assertSupplierIdentityAvailable(tx, ctx.user.storeId, input.data, input.id);
      await tx.update(schema.suppliers).set(input.data).where(and(eq(schema.suppliers.id, input.id), eq(schema.suppliers.storeId, ctx.user.storeId)));
    });
    return { success: true };
  }),

  delete: protectedProcedure.use(requirePermission("suppliersManage")).input(z.string()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => {
      const [supplier] = await tx.select().from(schema.suppliers).where(and(
        eq(schema.suppliers.id, input),
        eq(schema.suppliers.storeId, ctx.user.storeId),
      )).limit(1).for("update");
      if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "المورد غير موجود في متجرك" });
      const blocked = (message: string): never => { throw new TRPCError({ code: "BAD_REQUEST", message }); };
      if (Number(supplier.balanceUSD || 0) !== 0 || Number(supplier.balanceIQD || 0) !== 0) {
        blocked("لا يمكن حذف مورد عليه رصيد؛ سدّد الرصيد أو سوِّه أولاً");
      }
      // A supplier that has history is part of the books: purchases, payments, stock and maintenance requests still point to it.
      const history: { table: any; column: any; storeColumn: any; label: string }[] = [
        { table: schema.supplierPurchases, column: schema.supplierPurchases.supplierId, storeColumn: schema.supplierPurchases.storeId, label: "مشتريات" },
        { table: schema.supplierPayments, column: schema.supplierPayments.supplierId, storeColumn: schema.supplierPayments.storeId, label: "دفعات" },
        { table: schema.inventory, column: schema.inventory.supplierId, storeColumn: schema.inventory.storeId, label: "أصناف مخزون" },
        { table: schema.accessoriesInventory, column: schema.accessoriesInventory.supplierId, storeColumn: schema.accessoriesInventory.storeId, label: "إكسسوارات" },
        { table: schema.maintenancePartRequests, column: schema.maintenancePartRequests.supplierId, storeColumn: schema.maintenancePartRequests.storeId, label: "طلبات قطع صيانة" },
      ];
      for (const entry of history) {
        const [row] = await tx.select({ id: entry.table.id }).from(entry.table).where(and(
          eq(entry.column, input),
          eq(entry.storeColumn, ctx.user.storeId),
        )).limit(1);
        if (row) blocked(`لا يمكن حذف مورد له سجل (${entry.label}) حفاظاً على السجلات المالية والمخزون المرتبطة به`);
      }
      // Advances can predate the first purchase, and a fully reversed fund is
      // still financial history. Never orphan its supplier source identity.
      for (const [capability, table] of [['advances', advancesFunds], ['preturn', preturnDocuments]] as const) {
        if (!v2Enabled(ctx.user.storeId, capability)) continue;
        const [row] = await tx.select({ id: table.id }).from(table).where(and(
          eq(table.storeId, ctx.user.storeId), eq(table.supplierId, supplier.id),
        )).limit(1);
        if (row) blocked('لا يمكن حذف مورد له سجل سلف أو مرتجعات موثق، حتى بعد العكس');
      }
      if (process.env.MILON_CUSTOMER_WORKFLOW_ENABLED === '1') {
        const {xmPartyLinks, xmPartyEvents} = await import('../drizzle/partyDirectory');
        const {partyVouchers} = await import('../drizzle/partyVouchers');
        const source = `supplier:${supplier.id}`;
        const [linked] = await tx.select({id:xmPartyLinks.id}).from(xmPartyLinks).where(and(eq(xmPartyLinks.storeId,ctx.user.storeId),eq(xmPartyLinks.sourceKey,source))).limit(1).for('update');
        const [note] = await tx.select({id:xmPartyEvents.id}).from(xmPartyEvents).where(and(eq(xmPartyEvents.storeId,ctx.user.storeId),eq(xmPartyEvents.partyKey,source))).limit(1).for('update');
        const [voucher] = await tx.select({id:partyVouchers.id}).from(partyVouchers).where(and(eq(partyVouchers.storeId,ctx.user.storeId),eq(partyVouchers.partyKey,source))).limit(1).for('update');
        if(linked || note || voucher) blocked('المورد مرتبط بحساب أو حركة موثقة');
      }
      await tx.delete(schema.suppliers).where(and(eq(schema.suppliers.id, input), eq(schema.suppliers.storeId, ctx.user.storeId)));
      return { success: true };
    });
  }),
});


const purchaseLine = z.object({
    requestId: operationRequestId.optional(),
    supplierId: z.string(),
    purchaseDate: isoDate,
    // Product type and details
    productType: productTypeEnum.default("phone"),
    name: z.string(), // product name
    model: z.string().optional(), // backward compat for phones
    color: z.string().optional(),
    imei: z.string().optional(), // only for phones
    storage: z.string().optional(), // only for phones
    // Quantity (phones=1, accessories/spare_parts can be >1)
    quantity: positiveQuantity.default(1),
    // Pricing
    purchaseCurrency: z.enum(["USD", "IQD"]).default("USD"),
    priceOriginal: nonNegativeAmount, // price per unit in original currency
    priceUSD: nonNegativeAmount.optional(),
    // For quantity-based items: preset sale price
    salePriceDinar: nonNegativeAmount.optional(),
    salePriceUSD: nonNegativeAmount.optional(),
    minQuantity: nonNegativeQuantity.optional(),
    barcode: z.string().optional(),
    category: z.string().optional(),
    imageUrl: z.string().optional(), // product image URL
    notes: z.string().optional(),
    // Destination for phones only
    destination: z.enum(["inventory", "maintenance"]).default("inventory"),
    // Payment terms. Omitted = legacy behaviour (whole amount on the supplier's account).
    payment: z.object({
      bank: bankDocumentSelection.optional(),
      method: z.enum(PURCHASE_PAYMENT_METHODS),
      paidAmount: z.number().finite().positive().optional(),
      channel: z.enum(PURCHASE_PAYMENT_CHANNELS).optional(),
      reference: z.string().trim().max(100).optional(),
      dueDate: isoDate.optional(),
    }).strict().optional(),
  }).superRefine((input, refinement) => {
    if ((input.productType === "phone" || normalizeImei(input.imei)) && input.quantity !== 1) {
      refinement.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantity"],
        message: "كمية الهاتف يجب أن تكون قطعة واحدة",
      });
    }
  });
type PurchaseTx=Parameters<Parameters<typeof db.transaction>[0]>[0];
type PurchaseUser=NonNullable<import('./trpc').TRPCContext['user']>;
async function createPurchaseLine(tx:PurchaseTx,ctx:{user:PurchaseUser},input:z.infer<typeof purchaseLine>,invoice=false){
    return supplierStockOperation(tx, ctx.user, invoice ? "supplierPurchases.invoiceLine" : "supplierPurchases.create", input, async () => {
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.purchaseDate, executor: tx });
      const id = nanoid();
      const inventoryId = nanoid();
      const maintenanceId = nanoid();
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      if (input.supplierId === CUSTOMER_PURCHASE_SUPPLIER_ID) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "سجّل الشراء من الزبون من خيار «زبون» حتى يُوثّق البائع والدفع" });
      }
      const [supplier] = await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name, balanceUSD: schema.suppliers.balanceUSD, balanceIQD: schema.suppliers.balanceIQD }).from(schema.suppliers).where(and(
        eq(schema.suppliers.id, input.supplierId),
        eq(schema.suppliers.storeId, ctx.user.storeId),
      )).limit(1).for("update");
      if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "المورد غير موجود في متجرك" });
      assertPurchaseUnitAndTotal(input.priceOriginal, input.quantity, input.purchaseCurrency);
      assertSupplierBalanceFits(input.purchaseCurrency === "USD" ? supplier.balanceUSD : supplier.balanceIQD, input.priceOriginal * input.quantity, input.purchaseCurrency);
      assertWholeSalePrice(input.salePriceDinar, "سعر البيع بالدينار");
      assertWholeSalePrice(input.salePriceUSD, "سعر البيع بالدولار");
      if (input.payment) {
        // Unit price is stored with 2 decimals (IQD: whole dinars); reject anything that would round differently from the paid total.
        const scaledUnit = input.purchaseCurrency === "IQD" ? input.priceOriginal : input.priceOriginal * 100;
        if (Math.abs(scaledUnit - Math.round(scaledUnit)) > 1e-6) {
          throw new TRPCError({ code: "BAD_REQUEST", message: input.purchaseCurrency === "IQD" ? "سعر الوحدة بالدينار يجب أن يكون رقماً صحيحاً عند الدفع" : "سعر الوحدة بالدولار يقبل منزلتين عشريتين فقط عند الدفع" });
        }
      }
      const resolvedPayment = input.payment
        ? resolvePurchasePayment({
          input: input.payment,
          total: input.priceOriginal * input.quantity,
          currency: input.purchaseCurrency,
          purchaseDate: input.purchaseDate,
          allowBankTransfer: true,
        })
        : null;
      const [store] = await tx.select({ exchangeRate: schema.stores.exchangeRate }).from(schema.stores).where(eq(schema.stores.id, ctx.user.storeId)).limit(1);
      if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "إعدادات المتجر غير موجودة" });

      // Only an identity the store still holds blocks a purchase; sold or returned history is allowed to be bought again (PUR-10).
      const normalizedImei = normalizeImei(input.imei);
      await assertImeisAvailable(tx, ctx.user.storeId, normalizedImei ? [normalizedImei] : []);
      const priceUSD = input.purchaseCurrency === "USD" ? input.priceOriginal : 0;
      const exchangeRateAtPurchase = input.purchaseCurrency === "USD" ? Number(store.exchangeRate || 0) : 1;
      if (input.purchaseCurrency === "USD" && exchangeRateAtPurchase <= 0) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "حدد سعر صرف صالحاً في إعدادات المتجر قبل تسجيل شراء بالدولار" });
      }
      const priceDinar = calculatePurchaseUnitCostIQD({
        purchaseCurrency: input.purchaseCurrency,
        priceOriginal: input.priceOriginal,
        exchangeRateAtPurchase,
      });
      assertDerivedIqdCost(priceDinar);
      const goesToMaintenance = input.productType === "phone" && input.destination === "maintenance";
      await tx.insert(schema.supplierPurchases).values({
        id, userId: ctx.user.userId, storeId: ctx.user.storeId, supplierId: input.supplierId,
        purchaseDate: input.purchaseDate, productType: input.productType, name: input.name,
        model: input.model || input.name, color: input.color, imei: normalizedImei || null,
        storage: input.storage, quantity: input.quantity, purchaseCurrency: input.purchaseCurrency,
        priceOriginal: String(input.priceOriginal), priceUSD: String(priceUSD), priceIQD: priceDinar,
        exchangeRateAtPurchase: String(exchangeRateAtPurchase),
        barcode: input.barcode, imageUrl: input.imageUrl, notes: input.notes,
        status: goesToMaintenance ? "in_maintenance" : "in_stock",
      });

      if (goesToMaintenance) {
        await tx.insert(schema.maintenance).values({
          id: maintenanceId, storeId: ctx.user.storeId, purchaseId: id, activePurchaseId: id,
          status: "pending", maintenanceDate: input.purchaseDate, description: input.notes || "",
          costDinar: 0, technicianName: "", createdByUserId: attribution.userId,
          createdByEmployeeId: attribution.employeeId, notes: "",
        });
        await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "internal", maintenanceId, eventType: "created", toStatus: "pending", metadata: { purchaseId: id, source: "purchase_create" }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
      } else {
        await tx.insert(schema.inventory).values({
          id: inventoryId, userId: ctx.user.userId, storeId: ctx.user.storeId, purchaseId: id,
          productType: input.productType, name: input.name, model: input.model || input.name,
          color: input.color, imei: normalizedImei || null, storage: input.storage,
          quantity: input.quantity, minQuantity: input.minQuantity || 0, supplierId: input.supplierId,
          purchaseCurrency: input.purchaseCurrency, purchasePricePerUnit: String(input.priceOriginal),
          purchasePriceOriginal: String(input.priceOriginal), purchasePriceDinar: priceDinar,
          purchasePriceUSD: String(priceUSD), exchangeRateAtPurchase: String(exchangeRateAtPurchase), totalCostDinar: priceDinar,
          salePriceDinar: input.salePriceDinar || 0, salePriceUSD: input.salePriceUSD || 0,
          barcode: input.barcode, category: input.category, imageUrl: input.imageUrl, notes: input.notes,
          status: "in_stock", itemStatus: "ready", purchaseDate: input.purchaseDate,
        });
        await postStockWriterMovement(tx, { actor:ctx.user, item:{id:inventoryId,storeId:ctx.user.storeId,name:input.name,productType:input.productType,quantity:input.quantity,status:"in_stock",imei:normalizedImei || null,purchaseId:id,purchasePriceDinar:priceDinar,totalCostDinar:priceDinar}, quantityBefore:0,quantityAfter:input.quantity, movement: {
          id: nanoid(), storeId: ctx.user.storeId, inventoryItemId: inventoryId,
          movementType: "in", quantity: input.quantity, productName: input.name || input.model || "",
          productType: input.productType, imei: normalizedImei || null, source: "purchase",
          destination: "inventory", referenceType: "purchase", referenceId: id,
          performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId,
          performedByEmployeeId: attribution.employeeId, notes: "دخول من مشتريات المورد",
          movementDate: input.purchaseDate,
        } });
      }

      const totalCost = input.priceOriginal * input.quantity;
      if (input.purchaseCurrency === "USD") {
        await tx.execute(sql`UPDATE suppliers SET balance_usd = balance_usd + ${totalCost} WHERE id = ${input.supplierId} AND store_id = ${ctx.user.storeId}`);
      } else {
        await tx.execute(sql`UPDATE suppliers SET balance_iqd = balance_iqd + ${totalCost} WHERE id = ${input.supplierId} AND store_id = ${ctx.user.storeId}`);
      }
      if(input.payment) await prepareV5BankDocument(tx,ctx.user,{requestId:input.requestId,bank:input.payment.bank,paymentMethod:resolvedPayment?.channel || "credit",currency:input.purchaseCurrency});
      let paymentOutcome: Awaited<ReturnType<typeof postSupplierPurchasePayment>> | null = null;
      if (resolvedPayment && resolvedPayment.paid > 0 && resolvedPayment.channel) {
        paymentOutcome = await postSupplierPurchasePayment(tx, {
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          supplierId: input.supplierId,
          supplierName: supplier.name,
          purchaseId: id,
          purchaseDate: input.purchaseDate,
          currency: input.purchaseCurrency,
          amount: resolvedPayment.paid,
          channel: resolvedPayment.channel,
          reference: resolvedPayment.reference,
        });
      }
      if(paymentOutcome && input.payment) await postV5BankDocument(tx,ctx.user,{requestId:input.requestId,bank:input.payment.bank,paymentMethod:resolvedPayment!.channel!,currency:input.purchaseCurrency,journalEntryId:paymentOutcome.journalEntryId!,reason:"دفعة شراء المورد الأصلية"});
      if (resolvedPayment) {
        await insertPurchasePaymentTerms(tx, {
          storeId: ctx.user.storeId,
          purchaseId: id,
          sourceType: "supplier",
          userId: ctx.user.userId,
          resolved: resolvedPayment,
          supplierPaymentId: paymentOutcome?.paymentId,
          cashTransactionId: paymentOutcome?.cashTransactionId,
          journalEntryId: paymentOutcome?.journalEntryId,
        });
      }
      return {
        id,
        inventoryId: goesToMaintenance ? null : inventoryId,
        maintenanceId: goesToMaintenance ? maintenanceId : null,
        destination: input.destination,
        paymentMethod: resolvedPayment?.method ?? "credit",
        paidNow: resolvedPayment?.paid ?? 0,
        remaining: resolvedPayment ? resolvedPayment.remaining : input.priceOriginal * input.quantity,
      };
    });
}

// A supplier invoice is the existing landed-cost document. It owns its
// native line receipts and optional allocation; no parallel invoice ledger.
const invoiceInput=z.object({
  optIn:z.literal(true),approved:z.literal(true),requestId:operationRequestId,
  sourceRef:z.string().trim().min(3).max(160),reason:z.string().trim().min(3).max(300),
  lines:z.array(purchaseLine).min(1).max(25),
  components:z.array(freightComponent).min(1).max(30),
  expectedAcquisitionUnits:z.array(z.string().regex(/^\d{1,24}$/)).min(1).max(25),
  advance:z.object({fundId:z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),index:z.number().int().nonnegative(),
    amount:z.string().trim().min(1).max(24),expectedRemaining:z.string().trim().min(1).max(24)}).strict().optional(),
}).strict();

export const supplierPurchasesRouter = router({
  list: protectedProcedure.use(requirePermission("purchasesView")).input(z.object({
    page: z.number().min(1).default(1).optional(),
    limit: z.number().min(1).max(200).default(50).optional(),
    search: z.string().optional(),
    purchaseId: z.string().min(1).max(64).optional(),
    supplierId: z.string().min(1).max(64).optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const page = input?.page || 1;
    const limit = input?.limit || 50;
    const offset = (page - 1) * limit;
    const search = input?.search;
    const storeId = ctx.user.storeId;

    // Stock added through «إضافة مخزون موجود» is not a purchase: keep it out of the purchases list.
    const conditions: any[] = [eq(schema.supplierPurchases.storeId, storeId), ne(schema.supplierPurchases.supplierId, EXISTING_STOCK_SUPPLIER_ID)];
    if (input?.supplierId) conditions.push(eq(schema.supplierPurchases.supplierId, input.supplierId));
    if (input?.purchaseId) {
      conditions.push(eq(schema.supplierPurchases.id, input.purchaseId));
    } else if (search) {
      conditions.push(sql`(${schema.supplierPurchases.id} = ${search.trim()} OR ${schema.supplierPurchases.name} LIKE ${`%${search}%`} OR ${schema.supplierPurchases.model} LIKE ${`%${search}%`} OR ${schema.supplierPurchases.imei} LIKE ${`%${search}%`})`);
    }
    const whereClause = and(...conditions);

    const [purchases, [totalResult]] = await Promise.all([
      db.select().from(schema.supplierPurchases)
        .where(whereClause)
        .orderBy(desc(schema.supplierPurchases.createdAt))
        .limit(limit)
        .offset(offset),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.supplierPurchases)
        .where(whereClause),
    ]);

    const total = Number(totalResult?.count || 0);

    return {
      items: await enrichPurchaseReadsWithInventoryAvailability(storeId, purchases),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNext: page * limit < total, hasPrev: page > 1 },
    };
  }),

  listBySupplier: protectedProcedure.use(requirePermission("purchasesView")).input(z.object({ supplierId: z.string() })).query(async ({ input, ctx }) => {
    const purchases = await db.select().from(schema.supplierPurchases)
      .where(sql`${schema.supplierPurchases.supplierId} = ${input.supplierId} AND ${schema.supplierPurchases.storeId} = ${ctx.user.storeId} AND ${schema.supplierPurchases.supplierId} <> ${EXISTING_STOCK_SUPPLIER_ID}`);
    return enrichPurchaseReadsWithInventoryAvailability(ctx.user.storeId, purchases);
  }),

  // Create purchase - supports ALL product types
  create: protectedProcedure.use(requirePermission("purchasesManage")).use(auditPurchaseCreate).input(purchaseLine).mutation(({input,ctx})=>db.transaction(tx=>createPurchaseLine(tx,ctx,input))),
  createInvoice: protectedProcedure.use(requirePermission('purchasesManage','purchasesView','accountingView','accountingManage','suppliersManage')).use(auditPurchaseCreate)
    .input(invoiceInput).mutation(async({input,ctx})=>{
      const {requireV2}=await import('./v2Gate');
      requireV2(ctx.user.storeId,'freight');
      if(input.advance)requireV2(ctx.user.storeId,'advances');
      const {supplierId,purchaseDate:effectiveDate,purchaseCurrency:currency}=input.lines[0];
      if(input.lines.some(l=>l.requestId!==undefined||l.supplierId!==supplierId||l.purchaseDate!==effectiveDate||l.purchaseCurrency!==currency||l.destination!=='inventory')||
          input.expectedAcquisitionUnits.length!==input.lines.length||effectiveDate>businessDate()||
          (input.advance&&input.advance.index>=input.lines.length))
        throw new TRPCError({code:'BAD_REQUEST',message:'تتطلب الفاتورة مورداً وعملة وتاريخاً موحداً وبنوداً مؤكدة بلا مفاتيح مستقلة'});
      const {postInvoiceCosts}=await import('./v2freightRouter');
      const {advancesCommandInTx}=await import('./v2advancesService');
      return db.transaction(tx=>supplierStockOperation(tx,ctx.user,'supplierPurchases.createInvoice',input,async()=>{
        const receipts:Awaited<ReturnType<typeof createPurchaseLine>>[]=[];
        const lineKey=(index:number)=>operationFingerprint({parent:input.requestId,index,kind:'supplierPurchases.createInvoice',storeId:ctx.user.storeId});
        for(const [index,line] of input.lines.entries()){
          const receipt=await createPurchaseLine(tx,ctx,{...line,requestId:lineKey(index)},true);
          if(receipts.some(r=>r.id===receipt.id))throw new TRPCError({code:'CONFLICT',message:'تكرار بند الفاتورة'});
          receipts.push(receipt);
        }
        const {reason,sourceRef,components,optIn,advance}=input;
        const cost=await postInvoiceCosts(tx,ctx.user,{optIn,sourceRef,supplierId,effectiveDate,currency,reason,components,
          lines:receipts.map(r=>({purchaseId:r.id}))},input.expectedAcquisitionUnits);
        const allocation=advance?await advancesCommandInTx(tx,ctx.user,{
          requestId:lineKey(-1),approved:true,supplierId,effectiveDate,reason,fundId:advance.fundId,
          targets:[{purchaseId:receipts[advance.index].id,amount:advance.amount,expectedRemaining:advance.expectedRemaining}]
        },'allocate'):null;
        return {id:cost.id,sourceRef,receipts,allocation};
      }));
    }),

  update: protectedProcedure.use(requirePermission("purchasesManage")).input(z.object({
    id: z.string(),
    requestId: operationRequestId.optional(),
    expectedCorrectionCount: z.number().int().nonnegative().optional(),
    correctionReason: z.string().trim().min(3).max(500).optional(),
    correctionDate: isoDate.optional(),
    data: z.object({
      name: z.string().optional(),
      model: z.string().optional(),
      color: z.string().optional(),
      imei: z.string().optional(),
      storage: z.string().optional(),
      priceOriginal: nonNegativeAmount.optional(),
      purchaseCurrency: z.enum(["USD", "IQD"]).optional(),
      priceUSD: nonNegativeAmount.optional(),
      salePriceDinar: nonNegativeAmount.optional(),
      quantity: positiveQuantity.optional(),
      barcode: z.string().optional(),
      notes: z.string().optional(),
      imageUrl: z.string().optional(),
    }).strict(),
  }).strict()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => supplierStockOperation(tx, ctx.user, "supplierPurchases.update", input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const [originalPurchase] = await tx.select().from(schema.supplierPurchases).where(and(
        eq(schema.supplierPurchases.id, input.id),
        eq(schema.supplierPurchases.storeId, ctx.user.storeId),
      )).limit(1).for("update");
      if (!originalPurchase) throw new TRPCError({ code: "NOT_FOUND", message: "عملية الشراء غير موجودة في متجرك" });
      if (originalPurchase.status === "voided") throw new TRPCError({ code: "BAD_REQUEST", message: "شراء ملغى؛ لا يُعدّل" });
      const corrections = await loadPurchaseCorrections(tx, ctx.user.storeId, [input.id]);
      const purchase = correctedPurchase(originalPurchase, corrections);
      if (input.expectedCorrectionCount !== undefined && input.expectedCorrectionCount !== purchase.correctionCount) {
        throw new TRPCError({ code: "CONFLICT", message: "تغير سجل تصحيح الشراء؛ حدّث الصفحة قبل الحفظ" });
      }
      if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "عملية الشراء غير موجودة في متجرك" });
      if (purchase.supplierId === EXISTING_STOCK_SUPPLIER_ID) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "هذا سجل «إضافة مخزون موجود» وليس شراءً؛ يُدار من شاشة المخزون" });
      }
      if (purchase.supplierId === CUSTOMER_PURCHASE_SUPPLIER_ID) {
        if (purchase.status === "voided") throw new TRPCError({ code: "BAD_REQUEST", message: "شراء ملغى؛ لا يُعدّل" });
        const priceChanged = input.data.priceOriginal !== undefined && Number(input.data.priceOriginal) !== Number(purchase.priceOriginal || 0);
        const currencyChanged = input.data.purchaseCurrency !== undefined && input.data.purchaseCurrency !== purchase.purchaseCurrency;
        if (priceChanged || currencyChanged) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "ثمن جهاز الزبون دُفع أو سُجّل ديناً؛ لتغييره ألغِ الشراء وسجّله من جديد" });
        }
      }
      if (input.data.quantity !== undefined && input.data.quantity !== purchase.quantity) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا يمكن تعديل كمية شراء مسجلة. استخدم جرداً أو تسوية مخزون موثقة للحفاظ على حركة المخزون وذمة المورد.",
        });
      }
      const termsState = purchase.supplierId === CUSTOMER_PURCHASE_SUPPLIER_ID ? null : await loadPurchaseTermsState(tx, ctx.user.storeId, purchase.id);
      const moneyChanged = (input.data.priceOriginal !== undefined && Number(input.data.priceOriginal) !== Number(purchase.priceOriginal || 0))
        || (input.data.purchaseCurrency !== undefined && input.data.purchaseCurrency !== purchase.purchaseCurrency);
      if (moneyChanged) await assertNoActiveFreight(tx, ctx.user.storeId, { purchaseId: purchase.id });
      if (moneyChanged && (!input.correctionReason || !input.correctionDate)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "تغيير السعر يحتاج سبب تصحيح وتاريخاً واضحين؛ أصل الشراء لا يتغير" });
      }
      if (moneyChanged && !input.requestId) throw new TRPCError({ code: "BAD_REQUEST", message: "التصحيح المالي يحتاج مرجع عملية ثابتاً؛ حدّث التطبيق" });
      if (moneyChanged && input.data.purchaseCurrency && input.data.purchaseCurrency !== purchase.purchaseCurrency) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا تُحوّل عملة شراء مسجل؛ استخدم تسوية عملات مستقلة حفاظاً على الدفعات والتاريخ" });
      }
      if (moneyChanged && input.correctionDate! < (purchase.correctionDate || purchase.purchaseDate)) throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ التصحيح لا يسبق الشراء أو آخر تصحيح" });
      if (moneyChanged && input.correctionDate! > businessDate()) throw new TRPCError({ code: "BAD_REQUEST", message: "لا يُرحّل تصحيح بتاريخ مستقبلي إلى الذمة الحالية" });
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: moneyChanged ? input.correctionDate! : purchase.purchaseDate, executor: tx });

      const newCurrency = input.data.purchaseCurrency || purchase.purchaseCurrency || "USD";
      const newPriceOriginal = input.data.priceOriginal ?? Number(purchase.priceOriginal || 0);
      const newQuantity = purchase.quantity ?? 1;
      if (input.data.imei !== undefined) {
        const nextImei = normalizeImei(input.data.imei);
        if (nextImei && nextImei !== normalizeImei(purchase.imei)) {
          await assertImeisAvailable(tx, ctx.user.storeId, [nextImei], { excludePurchaseId: purchase.id });
        }
        input.data.imei = nextImei;
      }
      if (moneyChanged) assertPurchaseUnitAndTotal(newPriceOriginal, newQuantity, newCurrency as "IQD" | "USD");
      assertWholeSalePrice(input.data.salePriceDinar, "سعر البيع بالدينار");
      if (!Number.isFinite(newPriceOriginal) || newPriceOriginal < 0 || !Number.isInteger(newQuantity) || newQuantity < 1) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "بيانات الشراء الحالية غير صالحة للتحديث؛ راجعها عبر تسوية موثقة" });
      }
      // Switching into USD must not reuse the IQD purchase's snapshot of 1: take the store's current USD rate instead.
      const switchedIntoUsd = newCurrency === "USD" && (purchase.purchaseCurrency || "USD") !== "USD";
      let exchangeRateAtPurchase = newCurrency === "IQD" ? 1 : (switchedIntoUsd ? 0 : Number(purchase.exchangeRateAtPurchase || 0));
      if (newCurrency === "USD" && exchangeRateAtPurchase <= 0) {
        const [store] = await tx.select({ exchangeRate: schema.stores.exchangeRate }).from(schema.stores).where(eq(schema.stores.id, ctx.user.storeId)).limit(1);
        exchangeRateAtPurchase = Number(store?.exchangeRate || 0);
      }
      if (newCurrency === "USD" && exchangeRateAtPurchase <= 0) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "لا توجد لقطة سعر صرف صالحة لهذا الشراء" });
      }
      const purchasePriceDinar = calculatePurchaseUnitCostIQD({
        purchaseCurrency: newCurrency,
        priceOriginal: newPriceOriginal,
        exchangeRateAtPurchase,
      });
      assertDerivedIqdCost(purchasePriceDinar);

      const updateData: any = { ...input.data };
      delete updateData.salePriceDinar;
      delete updateData.priceUSD;
      delete updateData.quantity;
      updateData.purchaseCurrency = newCurrency;
      updateData.priceOriginal = String(newPriceOriginal);
      updateData.priceUSD = newCurrency === "USD" ? String(newPriceOriginal) : "0";
      updateData.priceIQD = purchasePriceDinar;
      updateData.exchangeRateAtPurchase = String(exchangeRateAtPurchase);
      if (moneyChanged) {
        const delta = correctionDelta(Number(purchase.priceOriginal || 0), newPriceOriginal, newQuantity, newCurrency);
        const [supplier] = await tx.select().from(schema.suppliers).where(and(eq(schema.suppliers.storeId, ctx.user.storeId), eq(schema.suppliers.id, purchase.supplierId))).limit(1).for("update");
        if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "المورد غير موجود في متجرك" });
        const balance = newCurrency === "USD" ? supplier.balanceUSD : supplier.balanceIQD;
        if (Number(balance || 0) + delta < 0 || newPriceOriginal * newQuantity < (termsState?.activePaid || 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "التخفيض يتجاوز الذمة غير المسددة؛ سجّل استرداداً أو رصيد مورد موثقاً بدلاً من رصيد سالب" });
        assertSupplierBalanceFits(balance, delta, newCurrency);
        await tx.insert(schema.auditLog).values({
          id: nanoid(), storeId: ctx.user.storeId, userId: ctx.user.userId,
          action: PURCHASE_CORRECTION_ACTION, resource: "supplier_purchases", resourceId: purchase.id,
          details: JSON.stringify({ version: 2, storeId: ctx.user.storeId, purchaseId: purchase.id, supplierId: purchase.supplierId,
            currency: newCurrency, delta, sequence: corrections.length + 1, requestId: input.requestId,
            reason: input.correctionReason, effectiveDate: input.correctionDate,
            before: purchase, after: { ...purchase, ...updateData },
            inventoryPolicy: "remaining_stock_only", historicalSaleCostRecalculated: false }),
        });
        await tx.update(schema.suppliers).set(newCurrency === "USD" ? { balanceUSD: String(Math.round((Number(balance || 0) + delta) * 100) / 100) } : { balanceIQD: Number(balance || 0) + delta }).where(and(eq(schema.suppliers.id, supplier.id), eq(schema.suppliers.storeId, ctx.user.storeId)));
      }
      // Financial source and payment terms are immutable; only metadata may be edited in place.
      const metadata = { ...updateData };
      for (const field of ["purchaseCurrency", "priceOriginal", "priceUSD", "priceIQD", "exchangeRateAtPurchase"]) delete metadata[field];
      if (Object.keys(metadata).length) await tx.update(schema.supplierPurchases).set(metadata).where(and(
        eq(schema.supplierPurchases.id, input.id),
        eq(schema.supplierPurchases.storeId, ctx.user.storeId),
      ));

      const linkedInventory = await tx.select().from(schema.inventory).where(and(
        eq(schema.inventory.purchaseId, input.id),
        eq(schema.inventory.storeId, ctx.user.storeId),
      )).for("update");
      for (const item of linkedInventory) {
        assertStableTracking(item, input.data);
        if (moneyChanged && (Number(item.reservedQuantity || 0) > 0 || item.status === "reserved" || item.status === "in_maintenance")) throw new TRPCError({ code: "CONFLICT", message: "الصنف محجوز أو في الصيانة؛ أكمل الدورة قبل تصحيح التكلفة" });
        // purchase cost + the maintenance cost already attached must still fit the INT column (the update would otherwise fail midway).
        assertDerivedIqdCost(purchasePriceDinar + Number(item.maintenanceCostDinar || 0), "إجمالي تكلفة الصنف بالدينار");
        const invUpdate: any = {
          purchaseCurrency: newCurrency,
          purchasePricePerUnit: String(newPriceOriginal),
          purchasePriceOriginal: String(newPriceOriginal),
          purchasePriceUSD: newCurrency === "USD" ? String(newPriceOriginal) : "0",
          purchasePriceDinar,
          exchangeRateAtPurchase: String(exchangeRateAtPurchase),
          totalCostDinar: purchasePriceDinar + Number(item.maintenanceCostDinar || 0),
        };
        if (!moneyChanged || item.status === "sold" || Number(item.quantity || 0) <= 0) for (const field of Object.keys(invUpdate)) delete invUpdate[field];
        if (input.data.salePriceDinar !== undefined) invUpdate.salePriceDinar = input.data.salePriceDinar;
        if (input.data.name !== undefined) invUpdate.name = input.data.name;
        if (input.data.model !== undefined) invUpdate.model = input.data.model;
        if (input.data.color !== undefined) invUpdate.color = input.data.color;
        if (input.data.imei !== undefined) invUpdate.imei = input.data.imei;
        if (input.data.storage !== undefined) invUpdate.storage = input.data.storage;
        if (input.data.imageUrl !== undefined) invUpdate.imageUrl = input.data.imageUrl;
        if (Object.keys(invUpdate).length) await tx.update(schema.inventory).set(invUpdate).where(and(
          eq(schema.inventory.id, item.id),
          eq(schema.inventory.storeId, ctx.user.storeId),
        ));
        if (invUpdate.totalCostDinar !== undefined && invUpdate.totalCostDinar !== stockUnitCost(item)) {
          const quantity = inventoryPhysicalQuantity(item);
          await postInventoryLedger(tx,{actor:ctx.user,item:{...item,totalCostDinar:invUpdate.totalCostDinar},postingId:nanoid(),eventType:"purchase_cost_correction",quantityBefore:quantity,quantityAfter:quantity,ownershipDelta:0,physicalDelta:0,reservationDelta:0,valuationDeltaDinar:(invUpdate.totalCostDinar-stockUnitCost(item))*quantity,sourceType:"purchase_cost_correction",sourceDocument:input.id,notes:"تصحيح كلفة الرصيد الحالي دون تعديل لقطات كلفة المبيعات"});
        }
      }

      return { success: true, purchasePriceDinar, exchangeRateAtPurchase };
    }));
  }),

  delete: protectedProcedure.use(requirePermission("purchasesManage")).input(z.union([z.string(), correctionInput])).mutation(async ({ input: request, ctx }) => {
    const input = typeof request === "string" ? request : request.id;
    return db.transaction(async (tx) => {
      await lockStoreFinance(ctx.user.storeId, tx);
      // Same lock order as sale, return and sendToMaintenance. Only one stock row can qualify.
      const relatedInventory = await tx.select().from(schema.inventory).where(and(
        eq(schema.inventory.purchaseId, input), eq(schema.inventory.storeId, ctx.user.storeId),
      )).limit(2).for("update");
      const [purchase] = await tx.select().from(schema.supplierPurchases).where(and(
        eq(schema.supplierPurchases.id, input),
        eq(schema.supplierPurchases.storeId, ctx.user.storeId),
      )).limit(1).for("update");
      if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "عملية الشراء غير موجودة في متجرك" });
      if (purchase.supplierId === EXISTING_STOCK_SUPPLIER_ID) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "هذا سجل «إضافة مخزون موجود»؛ يُلغى من شاشة المخزون مع ذكر السبب" });
      }
      if (purchase.supplierId === CUSTOMER_PURCHASE_SUPPLIER_ID) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "الشراء من زبون لا يُحذف؛ استخدم «إلغاء الشراء» مع السبب حتى يُعكس المبلغ ويُحفظ الأثر" });
      }
      await assertNoActiveFreight(tx, ctx.user.storeId, { purchaseId: purchase.id });
      if ((await loadPurchaseCorrections(tx, ctx.user.storeId, [purchase.id])).length) throw new TRPCError({ code: "CONFLICT", message: "للشراء تصحيحات مؤرخة؛ لا يُحذف أصل المستند" });
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: purchase.purchaseDate, executor: tx });

      const deleteTermsState = await loadPurchaseTermsState(tx, ctx.user.storeId, purchase.id);
      if (deleteTermsState && deleteTermsState.activePaid > 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "للشراء دفعة فعّالة. راجع كشف المورد، واعكس الدفعة فقط إذا كانت خاطئة" });
      }
      if (purchase.status === "sold") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن حذف شراء مباع. استخدم إجراء عكس موثق للحفاظ على التاريخ التشغيلي." });
      }
      const [relatedMaintenance] = await tx.select({ id: schema.maintenance.id }).from(schema.maintenance).where(and(
        eq(schema.maintenance.storeId, ctx.user.storeId),
        or(
          eq(schema.maintenance.purchaseId, purchase.id),
          eq(schema.maintenance.activePurchaseId, purchase.id),
        ),
      )).limit(1);
      if (relatedMaintenance) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن حذف شراء مرتبط بسجل صيانة. استخدم إجراء عكس موثق للحفاظ على التاريخ التشغيلي." });
      }

      const relatedInventoryIds = relatedInventory.map((item) => item.id);
      const movements = await tx.select().from(schema.inventoryMovements).where(and(
        eq(schema.inventoryMovements.storeId, ctx.user.storeId),
        or(
          eq(schema.inventoryMovements.referenceId, purchase.id),
          ...(relatedInventoryIds.length > 0 ? [inArray(schema.inventoryMovements.inventoryItemId, relatedInventoryIds)] : []),
        ),
      )).limit(2).for("update");
      if (movements.length > 1 || (movements.length === 1 && !matchesReceipt(purchase, relatedInventory[0], movements[0]))) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن حذف شراء مرتبط بحركات مخزون. استخدم إجراء عكس موثق للحفاظ على التاريخ التشغيلي." });
      }

      const [relatedSaleItem] = relatedInventoryIds.length > 0
        ? await tx.select({ id: schema.saleItems.id }).from(schema.saleItems).where(and(
          eq(schema.saleItems.storeId, ctx.user.storeId),
          inArray(schema.saleItems.inventoryId, relatedInventoryIds),
        )).limit(1)
        : [];
      if (relatedSaleItem) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن حذف شراء مرتبط بعنصر مبيعات. استخدم إجراء عكس موثق للحفاظ على التاريخ التشغيلي." });
      }

      if (relatedInventory.length !== 1 || movements.length !== 1) {
        throw new TRPCError({ code: "CONFLICT", message: "تعذر مطابقة إيصال دخول واحد مع الصنف. راجع حركة المخزون قبل الحذف" });
      }
      return archiveSupplierReceipt(tx, {
        purchase, stock: relatedInventory[0], receipt: movements[0], terms: deleteTermsState?.terms ?? null,
      }, request, ctx.user.userId, ctx.req);
    });
  }),

  // Move phone item to maintenance
  sendToMaintenance: protectedProcedure.use(requirePermission("purchasesManage")).input(z.object({
    purchaseId: z.string(),
    requestId: operationRequestId.optional(),
    maintenanceDate: isoDate,
    description: z.string().optional(),
    technicianEmployeeId: z.string().min(1).optional(),
    priority: z.enum(MAINTENANCE_PRIORITIES).default("normal"),
  }).strict()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => supplierStockOperation(tx, ctx.user, "supplierPurchases.sendToMaintenance", input, async () => {
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.maintenanceDate, executor: tx });
      const maintenanceId = nanoid();
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      // Same order as sales/return: lock physical stock before its source purchase.
      const inventoryItems = await tx.select().from(schema.inventory).where(and(
        eq(schema.inventory.purchaseId, input.purchaseId), eq(schema.inventory.storeId, ctx.user.storeId),
      )).for("update").limit(2);
      const [purchase] = await tx.select().from(schema.supplierPurchases).where(and(
        eq(schema.supplierPurchases.id, input.purchaseId),
        eq(schema.supplierPurchases.storeId, ctx.user.storeId),
      )).for("update").limit(1);
      if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "عملية الشراء غير موجودة في متجرك" });
      if (purchase.productType !== "phone" || purchase.quantity !== 1) throw new TRPCError({ code: "BAD_REQUEST", message: "الصيانة الداخلية لجهاز هاتفي واحد فقط" });
      if (purchase.status === "sold") throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن إرسال جهاز مباع إلى الصيانة الداخلية" });
      const [existingActive] = await tx.select({ id: schema.maintenance.id }).from(schema.maintenance).where(and(
        eq(schema.maintenance.storeId, ctx.user.storeId),
        or(eq(schema.maintenance.activePurchaseId, input.purchaseId), and(
          eq(schema.maintenance.purchaseId, input.purchaseId), inArray(schema.maintenance.status, ["pending", "in_progress"]),
        )),
      )).limit(1);
      if (existingActive) throw new TRPCError({ code: "CONFLICT", message: "يوجد سجل صيانة نشط لهذا الجهاز بالفعل" });
      const inventoryItem = inventoryItems[0];
      if (inventoryItems.length > 1 || (!inventoryItem && purchase.status !== "pending_maintenance")) {
        throw new TRPCError({ code: "CONFLICT", message: "ربط الجهاز بالمخزون غير مثبت؛ راجع المصدر قبل إرسال الصيانة" });
      }
      if (inventoryItem && (inventoryItem.productType !== "phone" || inventoryItem.quantity !== 1 ||
        inventoryItem.status !== "in_stock" || (inventoryItem.reservedQuantity ?? 0) !== 0 || inventoryItem.saleId ||
        String(inventoryItem.imei ?? "") !== String(purchase.imei ?? ""))) {
        throw new TRPCError({ code: "CONFLICT", message: "الجهاز مباع أو محجوز أو غير مطابق لمصدره؛ لم يُرسل للصيانة" });
      }
      await tx.insert(schema.maintenance).values({
        id: maintenanceId, storeId: ctx.user.storeId, purchaseId: input.purchaseId,
        inventoryId: inventoryItem?.id || null, activePurchaseId: input.purchaseId,
        maintenanceDate: input.maintenanceDate, description: input.description,
        priority: input.priority, status: "pending", costDinar: 0,
        createdByUserId: attribution.userId, createdByEmployeeId: attribution.employeeId,
      });
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "internal", maintenanceId, eventType: "created", toStatus: "pending", metadata: { purchaseId: input.purchaseId, inventoryId: inventoryItem?.id || null, source: "existing_purchase", priority: input.priority }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
      if (input.technicianEmployeeId) {
        await assignMaintenanceTechnician(tx, { type: "internal", storeId: ctx.user.storeId, maintenanceId, technicianEmployeeId: input.technicianEmployeeId, reason: "تكليف عند إرسال الجهاز للصيانة الداخلية", actor: attribution });
      }
      await tx.update(schema.supplierPurchases).set({ status: "in_maintenance" }).where(and(
        eq(schema.supplierPurchases.id, input.purchaseId),
        eq(schema.supplierPurchases.storeId, ctx.user.storeId),
      ));
      if (inventoryItem) {
        // The ledger reads the saved location in this transaction. Capture custody after the transition.
        await tx.update(schema.inventory).set({ status: "in_maintenance", itemStatus: "in_maintenance" }).where(and(
          eq(schema.inventory.id, inventoryItem.id),
          eq(schema.inventory.storeId, ctx.user.storeId),
        ));
        await postStockWriterMovement(tx, { actor:ctx.user, item:inventoryItem,quantityBefore:1,quantityAfter:0,...stockRepairTransfer(inventoryItem), movement: {
          id: nanoid(), storeId: ctx.user.storeId, inventoryItemId: inventoryItem.id,
          productType: inventoryItem.productType, productName: inventoryItem.name, imei: inventoryItem.imei,
          movementType: "out", quantity: 1, source: "inventory", destination: "maintenance",
          referenceId: maintenanceId, referenceType: "maintenance", movementDate: input.maintenanceDate,
          performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId,
          performedByEmployeeId: attribution.employeeId,
        } });
      }
      return { maintenanceId };
    }));
  }),
});

async function enrichSupplierPaymentHistory<T extends { id: string }>(storeId: string, payments: T[]) {
  if (!payments.length) return supplierPaymentHistory(payments, []);
  const reversals: any[] = [];
  for (let offset = 0; offset < payments.length; offset += 500) {
    reversals.push(...await db.select().from(schema.financialReversals).where(and(
      eq(schema.financialReversals.storeId, storeId),
      eq(schema.financialReversals.sourceType, "supplier_payment"),
      inArray(schema.financialReversals.sourceId, payments.slice(offset, offset + 500).map(row => row.id)),
    )));
  }
  return supplierPaymentHistory(payments, reversals);
}

export const supplierPaymentsRouter = router({
  list: protectedProcedure.use(requirePermission("purchasesView")).query(async ({ ctx }) => {
    const payments = await db.select().from(schema.supplierPayments)
      .where(eq(schema.supplierPayments.storeId, ctx.user.storeId))
      .orderBy(desc(schema.supplierPayments.createdAt));
    return enrichSupplierPaymentHistory(ctx.user.storeId, payments);
  }),

  listBySupplier: protectedProcedure.use(requirePermission("purchasesView")).input(z.string()).query(async ({ input, ctx }) => {
    const payments = await db.select().from(schema.supplierPayments)
      .where(and(eq(schema.supplierPayments.supplierId, input), eq(schema.supplierPayments.storeId, ctx.user.storeId)));
    return enrichSupplierPaymentHistory(ctx.user.storeId, payments);
  }),

  create: protectedProcedure.use(requirePermission("purchasesManage")).input(z.object({
    requestId: operationRequestId.optional(),
    supplierId: z.string(),
    bank: bankDocumentSelection.optional(),
    paymentDate: isoDate,
    paymentCurrency: z.enum(["USD", "IQD"]).default("USD"),
    amountOriginal: positiveAmount,
    paymentMethod: z.enum(["cash", "bank_transfer"]).default("cash"),
    reference: z.string().optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withV5BankOperation(tx, ctx.user, "supplierPayments.create", input, async () => {
    await prepareV5BankDocument(tx,ctx.user,{...input,currency:input.paymentCurrency});
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.paymentDate, executor: tx });
    if (input.paymentMethod === "bank_transfer" && (!input.reference || input.reference.trim().length < 3)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "أدخل مرجع التحويل البنكي لتوثيق دفعة المورد" });
    }
    const [supplier] = await tx.select().from(schema.suppliers).where(and(
      eq(schema.suppliers.id, input.supplierId),
      eq(schema.suppliers.storeId, ctx.user.storeId),
    )).limit(1);
    if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "المورد غير موجود في متجرك" });
    assertPurchaseMoney(input.amountOriginal, input.paymentCurrency, "مبلغ الدفعة");
    const availableBalance = input.paymentCurrency === "USD" ? Number(supplier.balanceUSD || 0) : Number(supplier.balanceIQD || 0);
    if (availableBalance <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "لا يوجد رصيد مستحق قابل للتسديد لهذا المورد بهذه العملة" });
    if (input.amountOriginal > availableBalance) throw new TRPCError({ code: "BAD_REQUEST", message: `مبلغ الدفعة أكبر من الرصيد المستحق (${availableBalance.toLocaleString()} ${input.paymentCurrency})` });

    const id = nanoid();
    const amountIQD = input.paymentCurrency === "IQD" ? input.amountOriginal : 0;
    const amountUSD = input.paymentCurrency === "USD" ? input.amountOriginal : 0;
    const cashTransaction = input.paymentMethod === "cash" ? await requireCashTransaction({
        closedMessage: "القاصة مغلقة: افتح جلسة القاصة لدفع المورد نقداً، أو اختر التحويل البنكي",
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        transactionType: "supplier_payment",
        direction: "out",
        amountIQD,
        amountUSD,
        currency: input.paymentCurrency,
        description: `دفعة للمورد ${supplier.name}`,
        referenceType: "supplier_payment",
        referenceId: id,
        executor: tx,
      }) : null;
    const journalEntry = await addJournalEntry({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        entryType: "supplier_payment",
        description: `دفعة للمورد ${supplier.name} — ${input.amountOriginal.toLocaleString()} ${input.paymentCurrency}${input.reference ? ` — ${input.reference.trim()}` : ""}`,
        creditAmountIQD: amountIQD,
        creditAmountUSD: amountUSD,
        referenceType: "supplier_payment",
        referenceId: id,
        relatedParty: supplier.name,
        entryDate: input.paymentDate,
        executor: tx,
      });

    const balanceUpdate: any = await tx.update(schema.suppliers).set(input.paymentCurrency === "USD" ? {
      balanceUSD: sql`${schema.suppliers.balanceUSD} - ${input.amountOriginal}`,
      updatedAt: new Date(),
    } : {
      balanceIQD: sql`${schema.suppliers.balanceIQD} - ${input.amountOriginal}`,
      updatedAt: new Date(),
    }).where(and(
      eq(schema.suppliers.id, input.supplierId),
      eq(schema.suppliers.storeId, ctx.user.storeId),
      input.paymentCurrency === "USD" ? gte(schema.suppliers.balanceUSD, String(input.amountOriginal)) : gte(schema.suppliers.balanceIQD, input.amountOriginal),
    ));
    const affectedRows = Number(balanceUpdate?.[0]?.affectedRows ?? balanceUpdate?.affectedRows ?? 0);
    if (affectedRows === 0) throw new TRPCError({ code: "CONFLICT", message: "تغير رصيد المورد أثناء التسديد؛ راجع الرصيد وأعد المحاولة" });

    await tx.insert(schema.supplierPayments).values({
      id,
      storeId: ctx.user.storeId,
      supplierId: input.supplierId,
      paymentDate: input.paymentDate,
      paymentCurrency: input.paymentCurrency,
      amountOriginal: String(input.amountOriginal),
      amountUSD: input.paymentCurrency === "USD" ? String(input.amountOriginal) : "0",
      paymentMethod: input.paymentMethod,
      reference: input.reference?.trim() || null,
      cashTransactionId: cashTransaction?.id || null,
      journalEntryId: journalEntry.id,
      notes: input.notes || null,
    });

    const bankPosting = await postV5BankDocument(tx,ctx.user,{...input,currency:input.paymentCurrency,journalEntryId:journalEntry.id,reason:"دفعة المورد: "+supplier.name});
    return { id, bankPosting, cashTransactionId: cashTransaction?.id || null, journalEntryId: journalEntry.id, remainingBalance: availableBalance - input.amountOriginal };
  }))),

  void: protectedProcedure.use(requirePermission("purchasesManage")).input(z.object({
    requestId: operationRequestId.optional(),
    id: z.string(),
    reason: z.string().trim().min(3).max(500),
    reversalDate: isoDate.optional(),
  })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withV5BankOperation(tx, ctx.user, "supplierPayments.void", input, async () => {
    // Serialize reversal checks with financial postings; original rows remain immutable.
    await lockStoreFinance(ctx.user.storeId, tx);
    const [payment] = await tx.select().from(schema.supplierPayments).where(and(
      eq(schema.supplierPayments.id, input.id),
      eq(schema.supplierPayments.storeId, ctx.user.storeId),
    )).limit(1);
    if (!payment) throw new TRPCError({ code: "NOT_FOUND", message: "دفعة المورد غير موجودة في متجرك" });

    if (payment.notes?.includes('[xm-v2-bank:')) throw new TRPCError({code:'CONFLICT',message:'هذه الدفعة مرتبطة بدفتر حساب غير نقدي؛ اعكسها من لوحة البنك للحفاظ على المستند والرصيد معاً'});
    // An ambiguous historical channel requires reconciliation, not a guessed till receipt.
    if ((payment.paymentMethod === "bank_transfer" && payment.cashTransactionId) ||
        (payment.paymentMethod === "cash" && !payment.cashTransactionId)) {
      throw new TRPCError({code: "CONFLICT", message: "تعارض بين طريقة السداد ومستند القاصة. راجع أصل الدفعة قبل العكس"});
    }
    if (payment.paymentMethod === "party_allocation") throw new TRPCError({ code: "CONFLICT", message: "هذه تسوية غير نقدية؛ استخدم عكس التخصيص من حساب الطرف" });
    const [existingReversal] = await tx.select({ id: schema.financialReversals.id }).from(schema.financialReversals).where(and(
      eq(schema.financialReversals.storeId, ctx.user.storeId),
      eq(schema.financialReversals.sourceType, "supplier_payment"),
      eq(schema.financialReversals.sourceId, payment.id),
    )).limit(1);
    if (existingReversal) throw new TRPCError({ code: "CONFLICT", message: "تم عكس هذه الدفعة مسبقاً ولا يمكن تكرار العكس" });

    const [supplier] = await tx.select().from(schema.suppliers).where(and(
      eq(schema.suppliers.id, payment.supplierId),
      eq(schema.suppliers.storeId, ctx.user.storeId),
    )).limit(1);
    if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "المورد المرتبط بالدفعة غير موجود في متجرك" });

    const amount = Number(payment.amountOriginal || payment.amountUSD || 0);
    const currency = payment.paymentCurrency === "IQD" ? "IQD" : "USD";
    const amountIQD = currency === "IQD" ? amount : 0;
    const amountUSD = currency === "USD" ? amount : 0;
    const reversalId = nanoid();
    const reversalDate = input.reversalDate || businessDate();
    if (reversalDate < payment.paymentDate) throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ العكس لا يسبق تاريخ دفعة المورد" });
    assertSupplierBalanceFits(currency === "USD" ? supplier.balanceUSD : supplier.balanceIQD, amount, currency);
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: reversalDate, executor: tx });
    const reversalCashTransaction = payment.cashTransactionId ? await requireCashTransaction({
      closedMessage: "القاصة مغلقة: افتح جلسة القاصة لإرجاع مبلغ دفعة المورد النقدية",
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      transactionType: "supplier_payment_reversal",
      direction: "in",
      amountIQD,
      amountUSD,
      currency,
      referenceType: "financial_reversal",
      referenceId: reversalId,
      description: `عكس دفعة المورد ${supplier.name}: ${input.reason}`,
      executor: tx,
    }) : null;
    const reversalJournal = await addJournalEntry({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      entryType: "supplier_payment_reversal",
      description: `عكس دفعة المورد ${supplier.name}: ${input.reason}`,
      debitAmountIQD: amountIQD,
      debitAmountUSD: amountUSD,
      referenceType: "financial_reversal",
      referenceId: reversalId,
      relatedParty: supplier.name,
      entryDate: reversalDate,
      executor: tx,
    });

    await tx.update(schema.suppliers).set(currency === "USD" ? {
      balanceUSD: sql`${schema.suppliers.balanceUSD} + ${amount}`,
      updatedAt: new Date(),
    } : {
      balanceIQD: sql`${schema.suppliers.balanceIQD} + ${amount}`,
      updatedAt: new Date(),
    }).where(and(eq(schema.suppliers.id, supplier.id), eq(schema.suppliers.storeId, ctx.user.storeId)));

    await tx.insert(schema.financialReversals).values({
      id: reversalId,
      storeId: ctx.user.storeId,
      sourceType: "supplier_payment",
      sourceId: payment.id,
      reversalDate,
      reason: input.reason,
      amountIQD,
      amountUSD: String(amountUSD),
      sourceCashTransactionId: payment.cashTransactionId,
      sourceJournalEntryId: payment.journalEntryId,
      reversalCashTransactionId: reversalCashTransaction?.id || null,
      reversalJournalEntryId: reversalJournal.id,
      reversedBy: ctx.user.userId,
    });

    const bankPosting = payment.paymentMethod === "bank_transfer" ? await reverseV5BankDocument(tx,ctx.user,{originalJournalEntryId:payment.journalEntryId!,reversalJournalEntryId:reversalJournal.id,reference:"reverse:"+reversalJournal.id,reason:input.reason}) : null;
    return { success: true, bankPosting, reversalId, reversalCashTransactionId: reversalCashTransaction?.id || null, reversalJournalEntryId: reversalJournal.id };
  }))),

  delete: protectedProcedure.use(requirePermission("purchasesManage")).input(z.string()).mutation(async () => {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا تُحذف دفعات المورد المعتمدة. استخدم إجراء عكس الدفعة مع السبب." });
  }),

  // Supplier Account Statement (كشف حساب المورد)
  accountStatement: protectedProcedure.use(requirePermission("purchasesView")).input(z.object({
    supplierId: z.string(),
    dateFrom: isoDate.optional(),
    dateTo: isoDate.optional(),
    page: z.number().int().min(0).max(4999).optional(),
  }).refine(input => !input.dateFrom || !input.dateTo || input.dateFrom <= input.dateTo, {
    message: "تاريخ بداية الفترة يجب ألا يتجاوز تاريخ نهايتها",
    path: ["dateTo"],
  })).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
      const tidb = await statementUsesTiDB(db);
      return db.transaction(async tx => {
        const [supplier] = await tx.select().from(schema.suppliers).where(and(eq(schema.suppliers.id, input.supplierId), eq(schema.suppliers.storeId, storeId))).limit(1);
        if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "المورد غير موجود في متجرك" });
        const opening = await supplierOpening(tx, storeId, supplier.id);
        const statement = input.page === undefined
          ? await readSupplierStatementPeriod(tx, storeId, input, opening)
          : await readSupplierStatementPage(tx, storeId, { ...input, page: input.page }, opening);
        // Receipt/reversal metadata only for displayed period payments; retain
        // later reversal evidence without materializing prior payment history.
        const paymentIds = statement.entries.filter(row => row.type === "payment").map(row => row.referenceId);
        const [payments, reversals] = paymentIds.length ? await Promise.all([
          tx.select().from(schema.supplierPayments).where(and(eq(schema.supplierPayments.storeId, storeId), eq(schema.supplierPayments.supplierId, supplier.id), inArray(schema.supplierPayments.id, paymentIds))),
          tx.select().from(schema.financialReversals).where(and(eq(schema.financialReversals.storeId, storeId), eq(schema.financialReversals.sourceType, "supplier_payment"), inArray(schema.financialReversals.sourceId, paymentIds))),
        ]) : [[], []];
        return buildSupplierPeriodReadModel(supplier, statement, payments, reversals);
      }, tidb ? { isolationLevel: "repeatable read" } : { isolationLevel: "repeatable read", accessMode: "read only" });

  }),
});
