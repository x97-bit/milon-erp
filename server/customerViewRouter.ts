import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "./db";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { customerContractLinks } from "../drizzle/customerContractLinks";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { readCustomerBalance } from "./customerBalance";
import { protectedProcedure, router, type TRPCContext } from "./trpc";
import { requirePermission, userHasPermission } from "./permissionMiddleware";

const profileInput = z.object({ id: z.string().trim().min(1).max(64) }).strict();
const invoiceInput = profileInput.extend({ offset: z.number().int().min(0).max(10000).default(0) });
const repairInput = invoiceInput.extend({ debtId: z.string().trim().min(1).max(64).optional() }).strict();
const viewProcedure = protectedProcedure.use(requirePermission("salesAdd")).use(async ({ next }) => {
  if (!customerDirectoryEnabled() || !customerWorkflowEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل العملاء غير مفعّل" });
  return next();
});

async function verifiedProfile(ctx: TRPCContext, id: string, checkUnlinked = false) {
  const storeId = ctx.user?.storeId;
  if (!storeId?.trim() || storeId === "default") throw new TRPCError({ code: "FORBIDDEN", message: "اختر متجراً فعّالاً" });
  const [store] = await db.select({ id: schema.stores.id }).from(schema.stores)
    .where(and(eq(schema.stores.id, storeId), eq(schema.stores.isActive, true))).limit(1);
  if (!store) throw new TRPCError({ code: "FORBIDDEN", message: "المتجر غير فعّال" });
  // A similarity hint only, never a ledger join or a proof of ownership. Do not
  // touch debt data for readers without debtsView, or during invoice paging.
  const unlinked = checkUnlinked ? sql<number>`EXISTS (
    SELECT 1 FROM ${schema.debts} AS old_debt WHERE old_debt.store_id = ${storeId}
    AND old_debt.customer_profile_id IS NULL AND old_debt.direction = 'receivable'
    AND old_debt.status IN ('active', 'overdue') AND old_debt.remaining_amount > 0
    AND (old_debt.customer_name = store_customers.name OR
      (store_customers.phone IS NOT NULL AND store_customers.phone <> '' AND old_debt.customer_phone = store_customers.phone))
  )` : sql<number>`0`;
  const [profile] = await db.select({ id: storeCustomers.id, storeId: storeCustomers.storeId, unlinked }).from(storeCustomers)
    .where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.id, id))).limit(1);
  if (!profile || profile.storeId !== storeId || profile.id !== id) throw new TRPCError({ code: "NOT_FOUND", message: "ملف العميل غير موجود في متجرك" });
  return { storeId, possibleUnlinkedDebt: checkUnlinked && Number(profile.unlinked) === 1 };
}

/** One contract has exactly one same-store sale OR an approved standalone link, never both.
 * Probe conflicting evidence before aggregating: invalid links are not silently omitted. */
export function customerInstallmentEvidence(storeId: string, id: string, standalone: boolean) {
  const { sales, installments } = schema;
  const saleCount = sql`(SELECT COUNT(*) FROM ${sales} WHERE ${sales.storeId} = ${storeId} AND ${sales.linkedInstallmentId} = ${installments.id})`;
  const ownedSale = sql`EXISTS (SELECT 1 FROM ${sales} WHERE ${sales.storeId} = ${storeId} AND ${sales.linkedInstallmentId} = ${installments.id} AND ${sales.customerProfileId} = ${id})`;
  const direct = standalone ? sql`EXISTS (SELECT 1 FROM ${customerContractLinks} WHERE ${customerContractLinks.storeId} = ${storeId} AND ${customerContractLinks.installmentId} = ${installments.id})` : sql`FALSE`;
  const ownedDirect = standalone ? sql`EXISTS (SELECT 1 FROM ${customerContractLinks} WHERE ${customerContractLinks.storeId} = ${storeId} AND ${customerContractLinks.installmentId} = ${installments.id} AND ${customerContractLinks.customerProfileId} = ${id})` : sql`FALSE`;
  const candidate = sql`(${ownedSale} OR ${ownedDirect})`;
  const valid = sql`((${ownedSale} AND ${saleCount} = 1 AND NOT ${direct}) OR (${ownedDirect} AND ${saleCount} = 0))`;
  return { candidate, valid };
}

export const customerViewRouter = router({
  balance: viewProcedure.input(profileInput).query(async ({ ctx, input }) => {
    const { storeId } = await verifiedProfile(ctx, input.id);
    return readCustomerBalance(db, storeId, input.id, await userHasPermission(ctx.user, "debtsView"));
  }),
  summary: viewProcedure.input(profileInput).query(async ({ ctx, input }) => {
    const [salesView, debtsView, debtsManage, installmentsView, installmentsManage, maintenanceView, loyaltyView, accountingView] = await Promise.all(
      (["salesView", "debtsView", "debtsManage", "installmentsView", "installmentsManage", "maintenanceView", "loyaltyView", "accountingView"] as const)
        .map(permission => userHasPermission(ctx.user, permission)),
    );
    const { storeId, possibleUnlinkedDebt } = await verifiedProfile(ctx, input.id, debtsView);
    const permissions = { salesView, debtsView, debtsManage: debtsView && debtsManage, installmentsView,
      installmentsManage: installmentsView && installmentsManage, maintenanceView, repairsView: maintenanceView, loyaltyView,
      statement: accountingView && debtsView && installmentsView && salesView };
    const { sales, debts, installments, loyaltyCustomers } = schema;
    const evidence = customerInstallmentEvidence(storeId, input.id, customerWorkflowEnabled());
    if (installmentsView) {
      const [conflict] = await db.select({ id: installments.id }).from(installments)
        .where(and(eq(installments.storeId, storeId), evidence.candidate, sql`NOT ${evidence.valid}`)).limit(1);
      if (conflict) throw new TRPCError({ code: "CONFLICT", message: "رابط عقد الأقساط ملتبس؛ راجع العقد الأصلي" });
    }
    const [saleSummary, debtTotals, debtAccounts, installmentTotals, contracts, loyalty] = await Promise.all([
      salesView ? db.select({ count: sql<number>`COUNT(*)`, lastSale: sql<string | null>`MAX(${sales.saleDate})` }).from(sales)
        .where(and(eq(sales.storeId, storeId), eq(sales.customerProfileId, input.id), eq(sales.status, "posted"))) : Promise.resolve(null),
      debtsView ? db.select({ currency: debts.currency, direction: debts.direction, remaining: sql<string>`COALESCE(SUM(${debts.remainingAmount}), 0)` })
        .from(debts).where(and(eq(debts.storeId, storeId), eq(debts.customerProfileId, input.id), inArray(debts.direction, ["receivable", "payable"]), inArray(debts.currency, ["IQD", "USD"])))
        .groupBy(debts.currency, debts.direction).limit(4) : Promise.resolve(null),
      debtsView ? db.select({ id: debts.id, currency: debts.currency, direction: debts.direction, remaining: debts.remainingAmount, status: debts.status })
        .from(debts).where(and(eq(debts.storeId, storeId), eq(debts.customerProfileId, input.id), sql`${debts.remainingAmount} > 0`)).orderBy(desc(debts.updatedAt), desc(debts.id)).limit(21) : Promise.resolve(null),
      installmentsView ? db.select({ currency: installments.currency, remaining: sql<string>`COALESCE(SUM(${installments.remainingAmount}), 0)`, count: sql<number>`COUNT(*)` })
        .from(installments).where(and(eq(installments.storeId, storeId), evidence.valid, inArray(installments.status, ["active", "overdue"]), inArray(installments.currency, ["IQD", "USD"])))
        .groupBy(installments.currency).limit(2) : Promise.resolve(null),
      installmentsView ? db.select({ id: installments.id, currency: installments.currency, remaining: installments.remainingAmount, description: installments.itemDescription, status: installments.status })
        .from(installments).where(and(eq(installments.storeId, storeId), evidence.valid, inArray(installments.status, ["active", "overdue"])))
        .orderBy(desc(installments.updatedAt), desc(installments.id)).limit(21) : Promise.resolve(null),
      loyaltyView ? db.select({ points: loyaltyCustomers.totalPoints, level: loyaltyCustomers.membershipLevel }).from(loyaltyCustomers)
        .where(and(eq(loyaltyCustomers.storeId, storeId), eq(loyaltyCustomers.customerProfileId, input.id), eq(loyaltyCustomers.userId, ctx.user.userId))).limit(2) : Promise.resolve(null),
    ]);
    if (loyalty && loyalty.length > 1) throw new TRPCError({ code: "CONFLICT", message: "حساب الولاء ملتبس" });
    return { id: input.id, permissions, possibleUnlinkedDebt, invoices: saleSummary ? Number(saleSummary[0]?.count ?? 0) : null,
      lastSale: saleSummary?.[0]?.lastSale ?? null, debts: debtTotals, debtAccounts: debtAccounts?.slice(0, 20) ?? null,
      moreDebtAccounts: Boolean(debtAccounts && debtAccounts.length > 20), installments: installmentTotals,
      contracts: contracts?.slice(0, 20) ?? null, moreContracts: Boolean(contracts && contracts.length > 20),
      loyalty: loyalty?.[0] ?? null };
  }),
  repairs: viewProcedure.use(requirePermission("maintenanceView")).input(repairInput).query(async ({ ctx, input }) => {
    const { storeId } = await verifiedProfile(ctx, input.id);
    const canDebt = await userHasPermission(ctx.user, "debtsView");
    if (input.debtId && !canDebt) throw new TRPCError({ code: "FORBIDDEN", message: "عرض حساب الدين غير مسموح" });
    const { externalMaintenance: repairs, debts } = schema;
    // A filter is a navigation aid, never evidence that the debt or repair belongs to this profile.
    const debtFilter = input.debtId ? and(eq(repairs.linkedDebtId, input.debtId),
      sql`EXISTS (SELECT 1 FROM ${debts} WHERE ${debts.id} = ${input.debtId} AND ${debts.storeId} = ${storeId} AND ${debts.customerProfileId} = ${input.id})`) : undefined;
    const page = await db.select({ id: repairs.id, storeId: repairs.storeId, profileId: repairs.customerProfileId,
      device: repairs.deviceModel, date: repairs.receivedDate, status: repairs.status,
      linkedDebtId: canDebt ? repairs.linkedDebtId : sql<string | null>`NULL` })
      .from(repairs).where(and(eq(repairs.storeId, storeId), eq(repairs.customerProfileId, input.id), debtFilter))
      .orderBy(desc(repairs.createdAt), desc(repairs.id)).limit(21).offset(input.offset);
    const rows = page.slice(0, 20).filter(row => row.storeId === storeId && row.profileId === input.id);
    const debtIds = canDebt ? [...new Set(rows.flatMap(row => row.linkedDebtId ? [row.linkedDebtId] : []))] : [];
    const accounts = debtIds.length ? await db.select({ id: debts.id, status: debts.status, storeId: debts.storeId, profileId: debts.customerProfileId })
      .from(debts).where(and(eq(debts.storeId, storeId), eq(debts.customerProfileId, input.id), eq(debts.direction, "receivable"), eq(debts.currency, "IQD"), inArray(debts.id, debtIds))).limit(20) : [];
    const ownedAccounts = new Map(accounts.filter(row => row.storeId === storeId && row.profileId === input.id).map(row => [row.id, row]));
    // Whitelist only: no charges, remaining balance, parts/labor cost, IMEI, documents or notes.
    return { id: input.id, offset: input.offset, debtId: input.debtId ?? null, permissions: { debtsView: canDebt },
      repairs: rows.map(row => {
        const account = canDebt && row.linkedDebtId ? ownedAccounts.get(row.linkedDebtId) : undefined;
        return { id: row.id, reference: row.id, device: row.device, date: row.date, status: row.status,
          debt: account ? { id: account.id, reference: account.id, status: account.status } : null };
      }), hasMore: page.length > 20 };
  }),
  invoices: viewProcedure.use(requirePermission("salesView")).input(invoiceInput).query(async ({ ctx, input }) => {
    const { storeId } = await verifiedProfile(ctx, input.id);
    const canService = await userHasPermission(ctx.user, "maintenanceView");
    const { sales, saleItems, warranties, warrantyClaims, externalMaintenance, exchanges } = schema;
    const page = await db.select({ id: sales.id, number: sales.invoiceNumber, date: sales.saleDate, status: sales.status })
      .from(sales).where(and(eq(sales.storeId, storeId), eq(sales.customerProfileId, input.id)))
      .orderBy(desc(sales.saleDate), desc(sales.id)).limit(21).offset(input.offset);
    const invoices = page.slice(0, 20), ids = invoices.map(row => row.id);
    if (!ids.length) return { id: input.id, invoices: [], items: [], warranties: [], repairs: [], exchanges: [], hasMore: false, truncated: false };
    const [items, warrantyRows, repairRows, exchangeRows] = await Promise.all([
      db.select({ id: saleItems.id, saleId: saleItems.saleId, name: saleItems.name, model: saleItems.model, imei: saleItems.imei, quantity: saleItems.quantity, returnedQuantity: saleItems.returnedQuantity })
        .from(saleItems).where(and(eq(saleItems.storeId, storeId), inArray(saleItems.saleId, ids))).orderBy(saleItems.saleId, saleItems.id).limit(201),
      canService ? db.select({ id: warranties.id, saleId: warranties.saleId, saleItemId: warranties.saleItemId, device: warranties.deviceName, imei: warranties.deviceImei, status: warranties.status, expiry: warranties.endDate })
        .from(warranties).where(and(eq(warranties.storeId, storeId), inArray(warranties.saleId, ids))).orderBy(warranties.id).limit(101) : Promise.resolve([]),
      canService ? db.select({ id: externalMaintenance.id, warrantyId: warranties.id, saleId: warranties.saleId, status: externalMaintenance.status })
        .from(warrantyClaims).innerJoin(warranties, and(eq(warranties.id, warrantyClaims.warrantyId), eq(warranties.storeId, storeId)))
        .innerJoin(externalMaintenance, and(eq(externalMaintenance.id, warrantyClaims.maintenanceId), eq(externalMaintenance.storeId, storeId)))
        .where(and(eq(warrantyClaims.storeId, storeId), inArray(warranties.saleId, ids), sql`NOT EXISTS (SELECT 1 FROM ${warrantyClaims} AS other_claim INNER JOIN ${warranties} AS other_warranty ON other_warranty.id = other_claim.warranty_id AND other_warranty.store_id = ${storeId} INNER JOIN ${sales} AS other_sale ON other_sale.id = other_warranty.sale_id AND other_sale.store_id = ${storeId} WHERE other_claim.store_id = ${storeId} AND other_claim.maintenance_id = ${externalMaintenance.id} AND (other_sale.customer_profile_id IS NULL OR other_sale.customer_profile_id <> ${input.id}))`))
        .orderBy(externalMaintenance.id).limit(101) : Promise.resolve([]),
      db.select({ id: exchanges.id, saleId: exchanges.saleId, originalItemId: exchanges.originalItemId, replacementItemId: exchanges.newItemId, status: exchanges.status, date: exchanges.exchangeDate })
        .from(exchanges).where(and(eq(exchanges.storeId, storeId), inArray(exchanges.saleId, ids))).orderBy(exchanges.id).limit(101),
    ]);
    return { id: input.id, invoices, items: items.slice(0, 200), warranties: warrantyRows.slice(0, 100),
      repairs: repairRows.slice(0, 100).filter((row, index, rows) => rows.findIndex(other => other.id === row.id) === index),
      exchanges: exchangeRows.slice(0, 100), hasMore: page.length > 20,
      truncated: items.length > 200 || warrantyRows.length > 100 || repairRows.length > 100 || exchangeRows.length > 100 };
  }),
});
