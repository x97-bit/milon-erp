import { consistentSellerParty, exclusiveSellerSource, matchesSellerSource, sellerDebtHistory, sellerMovementId, sellerMinor } from './v6SellerSource';
import { storeCustomers } from '../drizzle/customerDirectorySchema';
import { xmPartyLinks } from '../drizzle/partyDirectory';
import { partyObligations } from '../drizzle/rem24party';
import { customerWorkflowEnabled } from './customerWorkflow';
import { customerDirectoryWritesEnabled } from './customerProfileGate';
import { v2Enabled } from './v2Gate';
import { partyFinanceEnabled } from './partyObligation';
import { postStockWriterMovement } from "./v4stockWriter";
import { operationRequestId, withOperation } from "./operationReceipt";
import { ACTIVE_INVENTORY_STATUSES, ACTIVE_PURCHASE_STATUSES } from "./imeiGuard";
import { z } from "zod";
import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { db, schema } from "./db";
import { router, protectedProcedure } from "./trpc";
import { requirePermission, userHasPermission } from "./permissionMiddleware";
import { auditTrail } from "./middleware/auditTrail";
import { sanitizeInput, productTypeEnum } from "./schemas";
import { addJournalEntry, requireCashTransaction } from "./financePostingService";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { calculatePurchaseUnitCostIQD } from "./maintenanceCost";
import { appendMaintenanceEvent } from "./maintenanceWorkflow";
import { getPrivateCustomerIdPhotoUrl, uploadPrivateCustomerIdPhoto } from "./customerPurchaseStorage";
import { businessDate, isCanonicalBusinessDate } from "../shared/businessDate";
import { insertPurchasePaymentTerms, loadSupplierPurchasePaymentSummaries, resolvePurchasePayment } from "./purchasePaymentTerms";
import {
  CUSTOMER_DEVICE_CONDITIONS,
  CUSTOMER_DEVICE_CONDITION_LABELS,
  CUSTOMER_PURCHASE_SETTLEMENTS,
  CUSTOMER_PURCHASE_SUPPLIER_ID,
  isPlausibleImei,
  normalizeImei,
  customerPurchaseDebtNote,
  CUSTOMER_SETTLEMENT_TO_PAYMENT_METHOD,
} from "../shared/customerPurchase";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const isoDate = z.string().regex(ISO_DATE_PATTERN, "التاريخ يجب أن يكون بصيغة YYYY-MM-DD").refine(isCanonicalBusinessDate, "التاريخ غير صالح");
const text = (max: number) => z.string().trim().max(max).transform(sanitizeInput);
const optionalText = (max: number) => z.string().trim().max(max).optional().transform(v => v ? sanitizeInput(v) : undefined);
const money = z.number().finite().positive("السعر يجب أن يكون أكبر من صفر").max(9_999_999_999)
  .refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8, { message: "يجب ألا يزيد المبلغ عن منزلتين عشريتين" });

/** Stock that physically exists now; a device in any of these states cannot be bought again. */

type Executor = any;

export type ImeiSaleHistoryEntry = {
  saleDate: string;
  invoiceNumber: string;
  customerName: string;
  priceDinar: number;
  saleStatus: string;
  itemStatus: string;
};
export type ImeiPurchaseHistoryEntry = {
  purchaseDate: string;
  source: "customer" | "supplier";
  status: string;
};
export type ImeiCheckResult = {
  imei: string;
  blocking: null | { where: "inventory" | "purchase"; status: string; name: string };
  sales: ImeiSaleHistoryEntry[];
  purchases: ImeiPurchaseHistoryEntry[];
};

/**
 * One read used by the form (live warning) and again inside the create
 * transaction (authoritative). In-stock duplicates block; earlier sales by
 * this store are history only and are snapshotted onto the purchase.
 */
export async function checkCustomerPurchaseImei(executor: Executor, storeId: string, rawImei: string): Promise<ImeiCheckResult> {
  const imei = normalizeImei(rawImei);
  const result: ImeiCheckResult = { imei, blocking: null, sales: [], purchases: [] };
  if (!imei) return result;
  const [inStock] = await executor.select({ status: schema.inventory.status, name: schema.inventory.name })
    .from(schema.inventory)
    .where(and(
      eq(schema.inventory.storeId, storeId),
      eq(schema.inventory.imei, imei),
      inArray(schema.inventory.status, [...ACTIVE_INVENTORY_STATUSES]),
    )).limit(1);
  if (inStock) {
    result.blocking = { where: "inventory", status: String(inStock.status), name: String(inStock.name || "") };
  } else {
    const [openPurchase] = await executor.select({ status: schema.supplierPurchases.status, name: schema.supplierPurchases.name })
      .from(schema.supplierPurchases)
      .where(and(
        eq(schema.supplierPurchases.storeId, storeId),
        eq(schema.supplierPurchases.imei, imei),
        inArray(schema.supplierPurchases.status, [...ACTIVE_PURCHASE_STATUSES]),
      )).limit(1);
    if (openPurchase) result.blocking = { where: "purchase", status: String(openPurchase.status), name: String(openPurchase.name || "") };
  }
  const saleRows = await executor.select({
    saleDate: schema.sales.saleDate,
    invoiceNumber: schema.sales.invoiceNumber,
    customerName: schema.sales.customerName,
    priceDinar: schema.saleItems.priceDinar,
    saleStatus: schema.sales.status,
    itemStatus: schema.saleItems.status,
  }).from(schema.saleItems)
    .innerJoin(schema.sales, and(eq(schema.sales.id, schema.saleItems.saleId), eq(schema.sales.storeId, schema.saleItems.storeId)))
    .where(and(eq(schema.saleItems.storeId, storeId), eq(schema.saleItems.imei, imei)))
    .orderBy(desc(schema.sales.saleDate))
    .limit(10);
  result.sales = saleRows.map((row: any) => ({
    saleDate: String(row.saleDate || ""),
    invoiceNumber: String(row.invoiceNumber || ""),
    customerName: String(row.customerName || ""),
    priceDinar: Number(row.priceDinar || 0),
    saleStatus: String(row.saleStatus || "posted"),
    itemStatus: String(row.itemStatus || "sold"),
  }));
  const purchaseRows = await executor.select({
    purchaseDate: schema.supplierPurchases.purchaseDate,
    supplierId: schema.supplierPurchases.supplierId,
    status: schema.supplierPurchases.status,
  }).from(schema.supplierPurchases)
    .where(and(eq(schema.supplierPurchases.storeId, storeId), eq(schema.supplierPurchases.imei, imei)))
    .orderBy(desc(schema.supplierPurchases.purchaseDate))
    .limit(10);
  result.purchases = purchaseRows.map((row: any) => ({
    purchaseDate: String(row.purchaseDate || ""),
    source: row.supplierId === CUSTOMER_PURCHASE_SUPPLIER_ID ? "customer" as const : "supplier" as const,
    status: String(row.status || ""),
  }));
  return result;
}

function blockingMessage(blocking: NonNullable<ImeiCheckResult["blocking"]>, imei: string) {
  return blocking.where === "inventory"
    ? `IMEI ${imei} موجود حالياً في المخزون (${blocking.name || "جهاز"}); لا يمكن شراؤه مرة ثانية`
    : `IMEI ${imei} مسجل في مشتريات لم تُبَع بعد؛ لا يمكن شراؤه مرة ثانية`;
}

function conditionNote(condition: (typeof CUSTOMER_DEVICE_CONDITIONS)[number], battery: number | undefined, notes: string | undefined) {
  return [
    "مستعمل — شراء من زبون",
    `الحالة: ${CUSTOMER_DEVICE_CONDITION_LABELS[condition].ar}`,
    battery !== undefined ? `البطارية: ${battery}%` : null,
    notes || null,
  ].filter(Boolean).join(" · ");
}

const idPhotoInput = z.object({
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  base64: z.string().min(16).max(4_300_000),
}).strict();

export const customerPurchaseCreateInput = z.object({
  requestId: operationRequestId.optional(),
  purchaseDate: isoDate,
  seller: z.object({
    name: text(255).pipe(z.string().min(2, "اكتب اسم البائع")),
    phone: text(50).pipe(z.string().regex(/^[0-9+\-\s]{7,20}$/, "رقم هاتف البائع غير صالح")),
    idNumber: optionalText(100),
    customerProfileId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  }).strict(),
  device: z.object({
    productType: productTypeEnum.default("phone"),
    name: text(255).pipe(z.string().min(1, "اكتب اسم الجهاز")),
    model: optionalText(255),
    color: optionalText(100),
    storage: optionalText(50),
    imei: z.string().max(60).optional(),
  }).strict(),
  condition: z.object({
    grade: z.enum(CUSTOMER_DEVICE_CONDITIONS),
    batteryHealth: z.number().int().min(0).max(100).optional(),
    notes: optionalText(1000),
  }).strict(),
  currency: z.enum(["IQD", "USD"]),
  price: money,
  settlement: z.enum(CUSTOMER_PURCHASE_SETTLEMENTS),
  /** «جزئي»: amount paid now from the till; the rest becomes a payable debt. */
  paidAmount: z.number().finite().positive().max(9_999_999_999).optional(),
  /** Optional due date for the part still owed to the customer. */
  dueDate: isoDate.optional(),
  destination: z.enum(["inventory", "maintenance"]).default("inventory"),
  salePriceDinar: z.number().int().nonnegative().max(9_999_999_999).optional(),
  notes: optionalText(1000),
  idPhoto: idPhotoInput.optional(),
}).strict().superRefine((input, refinement) => {
  const imei = normalizeImei(input.device.imei);
  if (input.device.productType === "phone" && !imei) {
    refinement.addIssue({ code: z.ZodIssueCode.custom, path: ["device", "imei"], message: "IMEI مطلوب لشراء هاتف من زبون" });
  }
  if (imei && !isPlausibleImei(imei)) {
    refinement.addIssue({ code: z.ZodIssueCode.custom, path: ["device", "imei"], message: "IMEI غير صالح" });
  }
  if (input.destination === "maintenance" && input.device.productType !== "phone") {
    refinement.addIssue({ code: z.ZodIssueCode.custom, path: ["destination"], message: "الصيانة الداخلية للهواتف فقط" });
  }
});
export type CustomerPurchaseCreateInput = z.infer<typeof customerPurchaseCreateInput>;

const auditCustomerPurchaseCreate = auditTrail({
  resource: "customerPurchases",
  action: "create",
  getResourceId: (_input, result) => result?.customerPurchaseId,
  // Personal identity data is not copied into the audit log.
  getDetails: (input) => ({ model: input?.device?.model || input?.device?.name, currency: input?.currency, price: input?.price, settlement: input?.settlement, paidAmount: input?.paidAmount, dueDate: input?.dueDate }),
});
const auditCustomerPurchaseVoid = auditTrail({
  resource: "customerPurchases",
  action: "status_change",
  getResourceId: (input) => input?.id,
  getDetails: (input) => ({ action: "void", reason: input?.reason }),
});

export const customerPurchasesRouter = router({
  imeiCheck: protectedProcedure.use(requirePermission("purchasesManage"))
    .input(z.object({ imei: z.string().max(60) }).strict())
    .query(async ({ input, ctx }) => checkCustomerPurchaseImei(db, ctx.user.storeId, input.imei)),

  create: protectedProcedure.use(requirePermission("purchasesManage")).use(auditCustomerPurchaseCreate)
    .input(customerPurchaseCreateInput)
    .mutation(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      if (input.settlement !== "cash" && !(await userHasPermission(ctx.user, "debtsManage"))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "تسجيل المبلغ ديناً علينا يحتاج صلاحية إدارة الديون؛ اختر الدفع نقداً أو اطلب الصلاحية" });
      }
      const profileId = input.seller.customerProfileId;
      if (profileId && (input.settlement === 'cash' || !customerWorkflowEnabled() || !customerDirectoryWritesEnabled())) {
        throw new TRPCError({code:'PRECONDITION_FAILED',message:'اختيار ملف البائع متاح للدين فقط عند تفعيل الدليل.'});
      }
      if (input.settlement !== 'cash' && customerWorkflowEnabled() && !profileId) {
        throw new TRPCError({code:'BAD_REQUEST',message:'اختر ملف البائع قبل تسجيل المبلغ ديناً.'});
      }
      const resolvedPayment = resolvePurchasePayment({
        input: {
          method: CUSTOMER_SETTLEMENT_TO_PAYMENT_METHOD[input.settlement],
          paidAmount: input.paidAmount,
          channel: "cash",
          dueDate: input.dueDate,
        },
        total: input.price,
        currency: input.currency,
        purchaseDate: input.purchaseDate,
        allowBankTransfer: false,
      });
      const paidNow = resolvedPayment.paid;
      const owedNow = resolvedPayment.remaining;
      const customerPurchaseId = `cpur-${nanoid(12)}`;
      // Upload first: a network call must not hold row locks. If the
      // transaction then fails, the private object stays unreferenced.
      const idPhotoKey = input.idPhoto
        ? (await uploadPrivateCustomerIdPhoto({ storeId, customerPurchaseId, contentType: input.idPhoto.contentType, base64: input.idPhoto.base64 })).fileKey
        : null;
      const imei = normalizeImei(input.device.imei) || null;
      return db.transaction(async (tx) => withOperation(tx,ctx.user,"customerPurchases.create",input,async () => {
        await lockStoreFinance(storeId, tx);
        await assertAccountingPeriodOpen({ storeId, effectiveDate: input.purchaseDate, executor: tx });
        const attribution = await resolveOperationalAttribution({ storeId, userId: ctx.user.userId, executor: tx });
        const [store] = await tx.select({ exchangeRate: schema.stores.exchangeRate }).from(schema.stores).where(eq(schema.stores.id, storeId)).limit(1);
        if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "إعدادات المتجر غير موجودة" });
        if (profileId) {
          const [seller] = await tx.select().from(storeCustomers).where(and(eq(storeCustomers.storeId,storeId),eq(storeCustomers.id,profileId))).limit(1).for('update');
          if (!seller || seller.id!==profileId || seller.storeId!==storeId || seller.name!==input.seller.name || (seller.phone && seller.phone!==input.seller.phone)) {
            throw new TRPCError({code:'CONFLICT',message:'ملف البائع غير متاح أو تغيّر. راجع الاختيار قبل الحفظ.'});
          }
        }
        const history = imei ? await checkCustomerPurchaseImei(tx, storeId, imei) : null;
        if (imei && history?.blocking) throw new TRPCError({ code: "CONFLICT", message: blockingMessage(history.blocking, imei) });

        const exchangeRateAtPurchase = input.currency === "USD" ? Number(store.exchangeRate || 0) : 1;
        if (input.currency === "USD" && exchangeRateAtPurchase <= 0) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "حدد سعر صرف صالحاً في إعدادات المتجر قبل تسجيل شراء بالدولار" });
        }
        const priceUSD = input.currency === "USD" ? input.price : 0;
        const priceDinar = calculatePurchaseUnitCostIQD({ purchaseCurrency: input.currency, priceOriginal: input.price, exchangeRateAtPurchase });
        const purchaseId = nanoid();
        const inventoryId = nanoid();
        const maintenanceId = nanoid();
        const goesToMaintenance = input.device.productType === "phone" && input.destination === "maintenance";
        const model = input.device.model || input.device.name;
        const deviceNote = conditionNote(input.condition.grade, input.condition.batteryHealth, input.condition.notes);
        const purchaseNotes = [deviceNote, input.notes].filter(Boolean).join("\n");

        await tx.insert(schema.supplierPurchases).values({
          id: purchaseId, userId: ctx.user.userId, storeId, supplierId: CUSTOMER_PURCHASE_SUPPLIER_ID,
          purchaseDate: input.purchaseDate, productType: input.device.productType, name: input.device.name,
          model, color: input.device.color, imei, storage: input.device.storage, quantity: 1,
          purchaseCurrency: input.currency, priceOriginal: String(input.price), priceUSD: String(priceUSD),
          priceIQD: priceDinar, exchangeRateAtPurchase: String(exchangeRateAtPurchase),
          notes: purchaseNotes, status: goesToMaintenance ? "in_maintenance" : "in_stock",
        });
        if (goesToMaintenance) {
          await tx.insert(schema.maintenance).values({
            id: maintenanceId, storeId, purchaseId, activePurchaseId: purchaseId,
            status: "pending", maintenanceDate: input.purchaseDate, description: input.condition.notes || deviceNote,
            costDinar: 0, technicianName: "", createdByUserId: attribution.userId,
            createdByEmployeeId: attribution.employeeId, notes: "",
          });
          await appendMaintenanceEvent(tx, { storeId, maintenanceType: "internal", maintenanceId, eventType: "created", toStatus: "pending", metadata: { purchaseId, source: "customer_purchase" }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
        } else {
          await tx.insert(schema.inventory).values({
            id: inventoryId, userId: ctx.user.userId, storeId, purchaseId,
            productType: input.device.productType, name: input.device.name, model,
            color: input.device.color, imei, storage: input.device.storage, quantity: 1, minQuantity: 0,
            supplierId: null, purchaseCurrency: input.currency, purchasePricePerUnit: String(input.price),
            purchasePriceOriginal: String(input.price), purchasePriceDinar: priceDinar,
            purchasePriceUSD: String(priceUSD), exchangeRateAtPurchase: String(exchangeRateAtPurchase), totalCostDinar: priceDinar,
            salePriceDinar: input.salePriceDinar || 0, salePriceUSD: 0, notes: purchaseNotes,
            status: "in_stock", itemStatus: input.condition.grade === "needs_maintenance" ? "needs_maintenance" : "ready",
            purchaseDate: input.purchaseDate,
          });
          await postStockWriterMovement(tx, { actor:ctx.user,item:{id:inventoryId,storeId,name:input.device.name,productType:input.device.productType,quantity:1,status:"in_stock",imei,purchaseId,purchasePriceDinar:priceDinar,totalCostDinar:priceDinar},quantityBefore:0,quantityAfter:1, movement: {
            id: nanoid(), storeId, inventoryItemId: inventoryId, movementType: "in", quantity: 1,
            productName: input.device.name || model || "", productType: input.device.productType, imei,
            source: "customer_purchase", destination: "inventory", referenceType: "purchase", referenceId: purchaseId,
            performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId,
            performedByEmployeeId: attribution.employeeId, notes: "دخول من شراء زبون (مستعمل)",
            movementDate: input.purchaseDate,
          } });
        }

        const amountIQD = input.currency === "IQD" ? input.price : 0;
        const amountUSD = input.currency === "USD" ? input.price : 0;
        const paidIQD = input.currency === "IQD" ? paidNow : 0;
        const paidUSD = input.currency === "USD" ? paidNow : 0;
        const deviceLabel = [model, imei ? `IMEI ${imei}` : null].filter(Boolean).join(" — ");
        let cashTransactionId: string | null = null;
        let journalEntryId: string | null = null;
        let debtId: string | null = null;
        let debtTransactionId: string | null = null;
        if (paidNow > 0) {
          const cash = await requireCashTransaction({
            closedMessage: "القاصة مغلقة: افتح جلسة القاصة لدفع ثمن الجهاز نقداً، أو سجّل المبلغ ديناً علينا للزبون",
            storeId, userId: ctx.user.userId, transactionType: "customer_purchase", direction: "out",
            amountIQD: paidIQD, amountUSD: paidUSD, currency: input.currency,
            referenceType: "customer_purchase", referenceId: customerPurchaseId,
            description: `شراء جهاز من الزبون ${input.seller.name}: ${deviceLabel}`,
            executor: tx,
          });
          cashTransactionId = cash.id;
          const journal = await addJournalEntry({
            storeId, userId: ctx.user.userId, entryType: "customer_purchase",
            description: `شراء جهاز مستعمل من الزبون ${input.seller.name} — ${deviceLabel} — ${paidNow.toLocaleString("en-US")} ${input.currency}${owedNow > 0 ? ` (دفعة من ${input.price.toLocaleString("en-US")})` : ""}`,
            creditAmountIQD: paidIQD, creditAmountUSD: paidUSD,
            referenceType: "customer_purchase", referenceId: customerPurchaseId,
            relatedParty: input.seller.name, entryDate: input.purchaseDate, executor: tx,
          });
          journalEntryId = journal.id;
        }
        if (owedNow > 0) {
          debtId = `debt-${nanoid(10)}`;
          debtTransactionId = profileId ? sellerMovementId({storeId,id:customerPurchaseId,purchaseId,debtId,currency:input.currency},profileId,owedNow) : `dtx-${nanoid(10)}`;
          await tx.insert(schema.debts).values({
            id: debtId, storeId, userId: ctx.user.userId,
            ...(profileId ? {customerProfileId:profileId} : {}),
            customerName: input.seller.name, customerPhone: input.seller.phone,
            description: `ثمن جهاز مشترى من الزبون: ${deviceLabel}`,
            direction: "payable", currency: input.currency,
            totalAmount: String(owedNow), paidAmount: "0", remainingAmount: String(owedNow),
            dueDate: resolvedPayment.dueDate,
            status: "active", notes: customerPurchaseDebtNote(customerPurchaseId),
          });
          await tx.insert(schema.debtTransactions).values({
            id: debtTransactionId, debtId, type: "purchase", amount: String(owedNow),
            description: `شراء جهاز من الزبون: ${deviceLabel}`,
            transactionDate: input.purchaseDate, notes: customerPurchaseDebtNote(customerPurchaseId),
          });
        }

        await tx.insert(schema.customerPurchases).values({
          id: customerPurchaseId, storeId, purchaseId,
          sellerName: input.seller.name, sellerPhone: input.seller.phone,
          sellerIdNumber: input.seller.idNumber || null, idPhotoKey,
          deviceCondition: input.condition.grade, batteryHealth: input.condition.batteryHealth ?? null,
          conditionNotes: input.condition.notes || null, settlement: input.settlement,
          currency: input.currency, amount: String(input.price),
          cashTransactionId, journalEntryId, debtId, debtTransactionId,
          imeiHistoryJson: history && (history.sales.length || history.purchases.length)
            ? JSON.stringify({ sales: history.sales, purchases: history.purchases })
            : null,
          status: "active", createdByUserId: ctx.user.userId,
        });
        await insertPurchasePaymentTerms(tx, {
          storeId, purchaseId, sourceType: "customer", userId: ctx.user.userId, resolved: resolvedPayment,
          cashTransactionId, journalEntryId,
        });
        return {
          customerPurchaseId, purchaseId,
          inventoryId: goesToMaintenance ? null : inventoryId,
          maintenanceId: goesToMaintenance ? maintenanceId : null,
          destination: goesToMaintenance ? "maintenance" as const : "inventory" as const,
          cashTransactionId, journalEntryId, debtId,
          priorSalesCount: history?.sales.length || 0,
        };
      }));
    }),

  /** Receipt + detail view for one customer purchase (by supplier_purchases id). */
  get: protectedProcedure.use(requirePermission("purchasesView"))
    .input(z.object({ purchaseId: z.string().min(1).max(64) }).strict())
    .query(async ({ input, ctx }) => {
      const [row] = await db.select().from(schema.customerPurchases).where(and(
        eq(schema.customerPurchases.storeId, ctx.user.storeId),
        eq(schema.customerPurchases.purchaseId, input.purchaseId),
      )).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "تفاصيل الشراء من الزبون غير موجودة" });
      const [purchase] = await db.select().from(schema.supplierPurchases).where(and(
        eq(schema.supplierPurchases.storeId, ctx.user.storeId),
        eq(schema.supplierPurchases.id, input.purchaseId),
      )).limit(1);
      if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "عملية الشراء غير موجودة في متجرك" });
      let history: { sales: ImeiSaleHistoryEntry[]; purchases: ImeiPurchaseHistoryEntry[] } | null = null;
      try { history = row.imeiHistoryJson ? JSON.parse(row.imeiHistoryJson) : null; } catch { history = null; }
      const { idPhotoKey, imeiHistoryJson: _raw, ...details } = row;
      const paymentTerms = (await loadSupplierPurchasePaymentSummaries(ctx.user.storeId, [input.purchaseId])).get(input.purchaseId) || null;
      return { ...details, hasIdPhoto: Boolean(idPhotoKey), history, purchase, paymentTerms };
    }),

  idPhotoUrl: protectedProcedure.use(requirePermission("purchasesManage"))
    .input(z.object({ purchaseId: z.string().min(1).max(64) }).strict())
    .query(async ({ input, ctx }) => {
      const [row] = await db.select({ key: schema.customerPurchases.idPhotoKey }).from(schema.customerPurchases).where(and(
        eq(schema.customerPurchases.storeId, ctx.user.storeId),
        eq(schema.customerPurchases.purchaseId, input.purchaseId),
      )).limit(1);
      if (!row?.key) throw new TRPCError({ code: "NOT_FOUND", message: "لا توجد صورة هوية لهذا الشراء" });
      return { url: await getPrivateCustomerIdPhotoUrl(row.key) };
    }),

  /**
   * Documented reversal of a customer purchase that is still untouched in
   * stock: returns the cash to the till (or cancels the unpaid payable),
   * removes the stock row with an «out» movement and keeps every record.
   */
  void: protectedProcedure.use(requirePermission("purchasesManage")).use(auditCustomerPurchaseVoid)
    .input(z.object({ requestId: operationRequestId.optional(), id: z.string().min(1).max(64), reason: z.string().trim().min(3, "اكتب سبب الإلغاء").max(500).transform(sanitizeInput) }).strict())
    .mutation(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      return db.transaction(async (tx) => withOperation(tx,ctx.user,"customerPurchases.void",input,async () => {
        await lockStoreFinance(storeId, tx);
        const [record] = await tx.select().from(schema.customerPurchases).where(and(
          eq(schema.customerPurchases.storeId, storeId),
          or(eq(schema.customerPurchases.id, input.id), eq(schema.customerPurchases.purchaseId, input.id)),
        )).for("update").limit(1);
        if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "الشراء من الزبون غير موجود في متجرك" });
        if (record.status !== "active") throw new TRPCError({ code: "CONFLICT", message: "تم إلغاء هذا الشراء مسبقاً" });
        if (record.settlement !== "cash" && !(await userHasPermission(ctx.user, "debtsManage"))) {
          throw new TRPCError({ code: "FORBIDDEN", message: "إلغاء دين علينا يحتاج صلاحية إدارة الديون" });
        }
        const inventoryItems = await tx.select().from(schema.inventory).where(and(
          eq(schema.inventory.storeId, storeId), eq(schema.inventory.purchaseId, record.purchaseId),
        )).for("update").limit(2);
        const [purchase] = await tx.select().from(schema.supplierPurchases).where(and(
          eq(schema.supplierPurchases.storeId, storeId), eq(schema.supplierPurchases.id, record.purchaseId),
        )).for("update").limit(1);
        if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "عملية الشراء غير موجودة في متجرك" });
        const reversalDate = businessDate();
        await assertAccountingPeriodOpen({ storeId, effectiveDate: reversalDate, executor: tx });
        const item = inventoryItems[0];
        if (purchase.status !== "in_stock" || inventoryItems.length !== 1 || !item || item.status !== "in_stock" ||
          (item.reservedQuantity ?? 0) !== 0 || item.saleId || item.quantity !== 1) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن إلغاء الشراء إلا والجهاز في المخزن دون بيع أو حجز أو صيانة" });
        }
        const [maintenanceLink] = await tx.select({ id: schema.maintenance.id }).from(schema.maintenance).where(and(
          eq(schema.maintenance.storeId, storeId),
          or(eq(schema.maintenance.purchaseId, purchase.id), eq(schema.maintenance.activePurchaseId, purchase.id), eq(schema.maintenance.inventoryId, item.id)),
        )).limit(1);
        if (maintenanceLink) throw new TRPCError({ code: "BAD_REQUEST", message: "الجهاز دخل الصيانة؛ لا يُلغى شراؤه بعد صرف تكلفة عليه" });
        const [saleLink] = await tx.select({ id: schema.saleItems.id }).from(schema.saleItems).where(and(
          eq(schema.saleItems.storeId, storeId), eq(schema.saleItems.inventoryId, item.id),
        )).limit(1);
        if (saleLink) throw new TRPCError({ code: "BAD_REQUEST", message: "الجهاز مرتبط ببيع؛ استخدم المرتجع بدل إلغاء الشراء" });
        const [otherMovement] = await tx.select({ id: schema.inventoryMovements.id }).from(schema.inventoryMovements).where(and(
          eq(schema.inventoryMovements.storeId, storeId),
          eq(schema.inventoryMovements.inventoryItemId, item.id),
          ne(schema.inventoryMovements.referenceId, purchase.id),
        )).limit(1);
        if (otherMovement) throw new TRPCError({ code: "BAD_REQUEST", message: "للجهاز حركات مخزون لاحقة؛ راجعها قبل إلغاء الشراء" });
        const [existingReversal] = await tx.select({ id: schema.financialReversals.id }).from(schema.financialReversals).where(and(
          eq(schema.financialReversals.storeId, storeId),
          eq(schema.financialReversals.sourceType, "customer_purchase"),
          eq(schema.financialReversals.sourceId, record.id),
        )).limit(1);
        if (existingReversal) throw new TRPCError({ code: "CONFLICT", message: "تم عكس هذا الشراء مسبقاً" });

        const amount = Number(record.amount || 0);
        if (!['cash','partial','payable'].includes(record.settlement) || !['IQD','USD'].includes(record.currency) || !(amount>0) || purchase.id!==record.purchaseId || purchase.storeId!==storeId || record.storeId!==storeId || purchase.supplierId!==CUSTOMER_PURCHASE_SUPPLIER_ID || purchase.purchaseCurrency!==record.currency || Number(purchase.priceOriginal)!==amount) {
          throw new TRPCError({code:'CONFLICT',message:'بيانات مصدر شراء الجهاز لا تتطابق.'});
        }
        const currency = record.currency === "USD" ? "USD" : "IQD";
        // Cash part (cash / partial) and debt part (payable / partial) are reversed separately.
        const [termsRow] = await tx.select().from(schema.purchasePaymentTerms).where(and(
          eq(schema.purchasePaymentTerms.storeId, storeId), eq(schema.purchasePaymentTerms.purchaseId, record.purchaseId),
        )).limit(1);
        if (termsRow && (termsRow.sourceType!=='customer' || termsRow.currency!==currency || Number(termsRow.totalAmount)!==amount || termsRow.method!==CUSTOMER_SETTLEMENT_TO_PAYMENT_METHOD[record.settlement as CustomerPurchaseCreateInput['settlement']] || termsRow.cashTransactionId!==record.cashTransactionId || termsRow.journalEntryId!==record.journalEntryId)) {
          throw new TRPCError({code:'CONFLICT',message:'شروط الدفع لا تطابق مستند شراء الجهاز.'});
        }
        const cashPart = record.settlement === "cash" ? amount : record.settlement === "partial" ? Number(termsRow?.paidNow || 0) : 0;
        const debtPart = record.settlement === "payable" ? amount : record.settlement === "partial" ? Math.max(0, Math.round((amount - cashPart) * 100) / 100) : 0;
        if (record.settlement === "partial" && !(cashPart > 0 && debtPart > 0)) {
          throw new TRPCError({ code: "CONFLICT", message: "بيانات الدفع الجزئي لهذا الشراء غير مكتملة؛ راجعها قبل الإلغاء" });
        }
        const amountIQD = currency === "IQD" ? cashPart : 0;
        const amountUSD = currency === "USD" ? cashPart : 0;
        const reversalId = nanoid();
        const deviceLabel = [purchase.model || purchase.name, purchase.imei ? `IMEI ${purchase.imei}` : null].filter(Boolean).join(" — ");
        let reversalCashTransactionId: string | null = null;
        let reversalJournalEntryId: string | null = null;
        if (debtPart > 0) {
          if (!record.debtId) throw new TRPCError({ code: "CONFLICT", message: "سجل الدين المرتبط غير موجود" });
          const [debt] = await tx.select().from(schema.debts).where(and(
            eq(schema.debts.storeId, storeId), eq(schema.debts.id, record.debtId),
          )).for("update").limit(1);
          const conflict = () => new TRPCError({code:'CONFLICT',message:'سجل الدين المرتبط غير موجود أو لا يطابق هوية المصدر'});
          if (!debt || !record.debtTransactionId) throw conflict();
          const [original] = await tx.select().from(schema.debtTransactions).where(and(
            eq(schema.debtTransactions.id,record.debtTransactionId),eq(schema.debtTransactions.debtId,debt.id),
          )).limit(1).for('update');
          if (!original || !matchesSellerSource(record,debt,original,debtPart,purchase)) throw conflict();
          const sourceOwners = await tx.select().from(schema.customerPurchases).where(or(
            eq(schema.customerPurchases.debtId,debt.id),eq(schema.customerPurchases.debtTransactionId,original.id),
          )).limit(2).for('update');
          if (!exclusiveSellerSource(record,sourceOwners)) throw conflict();
          // A paid source is never voidable. Preserve the public refusal even
          // if its payment history is also incomplete. No writes precede it.
          if (Number(debt.paidAmount || 0) > 0) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "سُدد جزء من ثمن الجهاز للزبون؛ اعكس الدفعات أولاً ثم ألغِ الشراء" });
          }
          const movements = await tx.select().from(schema.debtTransactions).where(eq(schema.debtTransactions.debtId,debt.id)).for('update');
          const payments = await tx.select().from(schema.debtPayments).where(eq(schema.debtPayments.debtId,debt.id)).for('update');
          if (!sellerDebtHistory(debt,original,movements,payments)) throw conflict();
          if (debt.customerProfileId) {
            const profile = debt.customerProfileId;
            if (!customerDirectoryWritesEnabled()) throw conflict();
            const [owner] = await tx.select().from(storeCustomers).where(and(eq(storeCustomers.storeId,storeId),eq(storeCustomers.id,profile))).limit(1).for('update');
            if (owner?.id!==profile || owner.storeId!==storeId) throw conflict();
            if (v2Enabled(storeId,'party') || partyFinanceEnabled()) {
              const links = await tx.select().from(xmPartyLinks).where(and(eq(xmPartyLinks.storeId,storeId),eq(xmPartyLinks.sourceKey,`customer:${profile}`))).limit(2).for('update');
              const obligations = await tx.select().from(partyObligations).where(and(eq(partyObligations.storeId,storeId),eq(partyObligations.debtId,debt.id))).limit(2).for('update');
              if (!consistentSellerParty(profile,links,obligations)) throw conflict();
            }
          }
          if (sellerMinor(debt.paidAmount,currency)!==0n || sellerMinor(debt.totalAmount,currency)!==sellerMinor(debtPart,currency) || sellerMinor(debt.remainingAmount,currency)!==sellerMinor(debtPart,currency)) throw conflict();
          const newTotal = 0;
          await tx.update(schema.debts).set({
            totalAmount: String(newTotal), remainingAmount: String(newTotal),
            status: newTotal === 0 ? "paid" : debt.status, updatedAt: new Date(),
          }).where(and(eq(schema.debts.id, debt.id), eq(schema.debts.storeId, storeId)));
          await tx.insert(schema.debtTransactions).values({
            id: `dtx-${nanoid(10)}`, debtId: debt.id, type: "adjustment", amount: String(-debtPart),
            description: `إلغاء شراء جهاز من الزبون: ${deviceLabel}`,
            transactionDate: reversalDate, notes: `مرجع الإلغاء: ${reversalId} — ${input.reason}`,
          });
        }
        if (cashPart > 0) {
          const cash = await requireCashTransaction({
            closedMessage: "القاصة مغلقة: افتح جلسة القاصة لإرجاع ثمن الجهاز إلى القاصة",
            storeId, userId: ctx.user.userId, transactionType: "customer_purchase_reversal", direction: "in",
            amountIQD, amountUSD, currency,
            referenceType: "financial_reversal", referenceId: reversalId,
            description: `إلغاء شراء جهاز من الزبون ${record.sellerName}: ${input.reason}`,
            executor: tx,
          });
          reversalCashTransactionId = cash.id;
          const journal = await addJournalEntry({
            storeId, userId: ctx.user.userId, entryType: "customer_purchase_reversal",
            description: `إلغاء شراء جهاز من الزبون ${record.sellerName} — ${deviceLabel}: ${input.reason}`,
            debitAmountIQD: amountIQD, debitAmountUSD: amountUSD,
            referenceType: "financial_reversal", referenceId: reversalId,
            relatedParty: record.sellerName, entryDate: reversalDate, executor: tx,
          });
          reversalJournalEntryId = journal.id;
        }
        const attribution = await resolveOperationalAttribution({ storeId, userId: ctx.user.userId, executor: tx });
        await postStockWriterMovement(tx, { actor:ctx.user,item,quantityBefore:1,quantityAfter:0, movement: {
          id: nanoid(), storeId, inventoryItemId: item.id, movementType: "out", quantity: 1,
          productName: item.name || item.model || "", productType: item.productType, imei: item.imei || null,
          source: "inventory", destination: "customer_purchase_void", referenceType: "purchase", referenceId: purchase.id,
          performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId,
          performedByEmployeeId: attribution.employeeId, notes: `إلغاء شراء من زبون: ${input.reason}`,
          movementDate: reversalDate,
        } });
        await tx.delete(schema.inventory).where(and(eq(schema.inventory.id, item.id), eq(schema.inventory.storeId, storeId)));
        await tx.update(schema.supplierPurchases).set({ status: "voided" }).where(and(
          eq(schema.supplierPurchases.id, purchase.id), eq(schema.supplierPurchases.storeId, storeId),
        ));
        await tx.insert(schema.financialReversals).values({
          id: reversalId, storeId, sourceType: "customer_purchase", sourceId: record.id, reversalDate,
          reason: input.reason, amountIQD: Math.round(currency === "IQD" ? amount : 0), amountUSD: String(currency === "USD" ? amount : 0),
          sourceCashTransactionId: record.cashTransactionId, sourceJournalEntryId: record.journalEntryId,
          reversalCashTransactionId, reversalJournalEntryId, reversedBy: ctx.user.userId,
        });
        await tx.update(schema.customerPurchases).set({
          status: "voided", voidReason: input.reason, voidedAt: new Date(), voidedByUserId: ctx.user.userId, reversalId,
        }).where(and(eq(schema.customerPurchases.id, record.id), eq(schema.customerPurchases.storeId, storeId)));
        return { success: true, reversalId, reversalCashTransactionId, reversalJournalEntryId };
      }));
    }),
});

/** Batch lookup used by purchase list/report reads; skipped when no customer rows exist. */

export { loadCustomerPurchaseSummaries } from "./customerPurchaseSummaries";
