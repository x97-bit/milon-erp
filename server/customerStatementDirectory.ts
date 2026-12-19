import { and, eq, inArray, sql } from "drizzle-orm";
import { customerGuestSales } from "../drizzle/customerGuests";
import { QueryBuilder } from "drizzle-orm/mysql-core";
import { TRPCError } from "@trpc/server";
import { db } from "./db";
import { sales, saleItems, debts, installments } from "../drizzle/schema";
import { customerContractLinks } from "../drizzle/customerContractLinks";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { storeCustomers } from "../drizzle/customerDirectorySchema";

export type StatementIdentity = {
  statementKey: string;
  identityKind: "profile" | "legacy_name";
  customerProfileId: string | null;
  /** Exact historical name for a legacy request; never used to identify a profile. */
  customerName: string;
  publicCode: string | null;
  identityLabel: string;
};
export const LEGACY_STATEMENT_LABEL = "مجمّع حسب الاسم التاريخي — ليس شخصاً محدداً";
export function legacyStatementIdentity(customerName: string): StatementIdentity {
  return {
    statementKey: `legacy:${customerName}`, identityKind: "legacy_name",
    customerProfileId: null, customerName, publicCode: null,
    identityLabel: LEGACY_STATEMENT_LABEL,
  };
}

type Balance = { IQD: number; USD: number };
type CustomerSummary = StatementIdentity & {
  name: string; invoices: number; units: number; lastSaleDate: string | null;
  salesTotal: Balance; openDebt: Balance; openInstallments: Balance; openRecords: number;
};

/** One row per contract, BEFORE joining monetary rows. Never join raw sales to sums/receipts.
 * Include voided sales: cancellation does not erase persisted ownership or receipt history.
 * store_customers (not a guessed customer_profiles table) is the deployed profile schema.
 */
export function statementInstallmentLinks(storeId: string) {
  if (customerWorkflowEnabled()) {
    // One evidence row per persisted source. A direct link and a sale link are
    // competing evidence even when they claim the same profile: never double-count.
    const evidence = sql`(SELECT ${sales.linkedInstallmentId} AS installment_id,
        ${sales.customerProfileId} AS profile_id FROM ${sales}
        WHERE ${sales.storeId} = ${storeId} AND ${sales.linkedInstallmentId} IS NOT NULL
      UNION ALL SELECT ${customerContractLinks.installmentId}, ${customerContractLinks.customerProfileId}
        FROM ${customerContractLinks} WHERE ${customerContractLinks.storeId} = ${storeId}) ownership_evidence`;
    return new QueryBuilder().select({
      installmentId: sql<string>`ownership_evidence.installment_id`.as("installment_id"),
      customerProfileId: sql<string | null>`MAX(ownership_evidence.profile_id)`.as("owner_profile_id"),
      linkedSaleCount: sql<number>`COUNT(*)`.as("linked_sale_count"),
      profileLinkCount: sql<number>`COUNT(ownership_evidence.profile_id)`.as("profile_link_count"),
      validProfileLinkCount: sql<number>`COUNT(${storeCustomers.id})`.as("valid_profile_link_count"),
    }).from(evidence).leftJoin(storeCustomers, and(
      eq(storeCustomers.id, sql`ownership_evidence.profile_id`), eq(storeCustomers.storeId, storeId),
    )).groupBy(sql`ownership_evidence.installment_id`).as("statement_installment_links");
  }
  return new QueryBuilder().select({
    installmentId: sales.linkedInstallmentId,
    customerProfileId: sql<string | null>`MAX(${sales.customerProfileId})`.as("owner_profile_id"),
    linkedSaleCount: sql<number>`COUNT(*)`.as("linked_sale_count"),
    profileLinkCount: sql<number>`COUNT(${sales.customerProfileId})`.as("profile_link_count"),
    validProfileLinkCount: sql<number>`COUNT(${storeCustomers.id})`.as("valid_profile_link_count"),
  }).from(sales)
    .leftJoin(storeCustomers, and(eq(storeCustomers.id, sales.customerProfileId), eq(storeCustomers.storeId, storeId)))
    .where(and(eq(sales.storeId, storeId), sql`${sales.linkedInstallmentId} IS NOT NULL`))
    .groupBy(sales.linkedInstallmentId).as("statement_installment_links");
}

export type StatementInstallmentLink = {
  customerProfileId: string | null;
  linkedSaleCount: number | string | null;
  profileLinkCount: number | string | null;
  validProfileLinkCount: number | string | null;
};

/** Null-profile historical links stay historical. Invalid/ambiguous profile links are
 * an integrity error, NOT a legacy fallback and NOT a silently omitted receivable.
 */
export function installmentStatementProfile(link: StatementInstallmentLink): string | null {
  if (!Number(link.profileLinkCount)) return null;
  if (Number(link.linkedSaleCount) !== 1 || Number(link.profileLinkCount) !== 1 ||
      Number(link.validProfileLinkCount) !== 1 || !link.customerProfileId) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "تعذر تحديد ملكية عقد أقساط: رابط فاتورة ملتبس أو ملف عميل غير صالح في المتجر. يلزم مراجعة الرابط دون المطابقة بالاسم أو الهاتف.",
    });
  }
  return link.customerProfileId;
}

/** Detail keeps every contract status for historical movements, but only the exact
 * explicit owner can receive a profiled contract. EXISTS includes every claimant
 * of an ambiguous link so none can receive a misleading partial statement.
 */
export async function loadIdentityStatementInstallments(storeId: string, customerProfileId: string | undefined, customerName: string, reader: Pick<typeof db, "select"> = db) {
  const links = statementInstallmentLinks(storeId);
  const profileClaim = customerProfileId ? sql`EXISTS (SELECT 1 FROM ${sales} WHERE ${sales.storeId} = ${storeId}
    AND ${sales.linkedInstallmentId} = ${installments.id} AND ${sales.customerProfileId} = ${customerProfileId})` : undefined;
  const directClaim = customerProfileId && customerWorkflowEnabled()
    ? sql`EXISTS (SELECT 1 FROM ${customerContractLinks} WHERE ${customerContractLinks.storeId} = ${storeId}
        AND ${customerContractLinks.installmentId} = ${installments.id} AND ${customerContractLinks.customerProfileId} = ${customerProfileId})` : undefined;
  const rows = await reader.select({
    installment: installments,
    customerProfileId: links.customerProfileId, linkedSaleCount: links.linkedSaleCount,
    profileLinkCount: links.profileLinkCount, validProfileLinkCount: links.validProfileLinkCount,
  }).from(installments)
    .leftJoin(links, eq(installments.id, links.installmentId))
    .where(and(eq(installments.storeId, storeId), customerProfileId
      ? (directClaim ? sql`(${profileClaim} OR ${directClaim})` : profileClaim)
      : eq(installments.customerName, customerName)));
  return rows.filter(row => installmentStatementProfile(row) === (customerProfileId ?? null))
    .map(row => row.installment);
}

/** Five store-scoped aggregate queries, independent of customer count. No name/phone linking. */
export async function loadProfileStatementDirectory(storeId: string, profileId?: string): Promise<CustomerSummary[]> {
  // Anonymous sales are real revenue but never a shared customer account. Historical unlinked sales remain distinct.
  const saleOwner = profileId ? eq(sales.customerProfileId, profileId) : customerWorkflowEnabled()
    ? sql`NOT EXISTS (SELECT 1 FROM ${customerGuestSales} WHERE ${customerGuestSales.storeId} = ${storeId} AND ${customerGuestSales.saleId} = ${sales.id})` : undefined;
  const links = statementInstallmentLinks(storeId);
  // A bounded summary must include every claimant of a conflicting contract,
  // not just MAX(profile_id), or the other owner would receive a partial zero.
  const saleClaim = profileId ? sql`EXISTS (SELECT 1 FROM ${sales} WHERE ${sales.storeId} = ${storeId}
    AND ${sales.linkedInstallmentId} = ${installments.id} AND ${sales.customerProfileId} = ${profileId})` : undefined;
  const directClaim = profileId && customerWorkflowEnabled() ? sql`EXISTS (SELECT 1 FROM ${customerContractLinks}
    WHERE ${customerContractLinks.storeId} = ${storeId} AND ${customerContractLinks.installmentId} = ${installments.id}
      AND ${customerContractLinks.customerProfileId} = ${profileId})` : undefined;
  const installmentOwner = directClaim ? sql`(${saleClaim} OR ${directClaim})` : saleClaim;
  const [profiles, salesRows, itemRows, debtRows, installmentRows] = await Promise.all([
    db.select({ id: storeCustomers.id, name: storeCustomers.name, publicCode: storeCustomers.publicCode })
      .from(storeCustomers).where(and(eq(storeCustomers.storeId, storeId),profileId ? eq(storeCustomers.id,profileId) : undefined)),
    db.select({
      customerProfileId: sales.customerProfileId, name: sales.customerName,
      invoices: sql<number>`COUNT(*)`,
      totalIQD: sql<number>`COALESCE(SUM(${sales.totalPriceDinar}), 0)`,
      totalUSD: sql<number>`COALESCE(SUM(${sales.totalPriceUSD}), 0)`,
      lastSaleDate: sql<string | null>`MAX(${sales.saleDate})`,
    }).from(sales).where(and(eq(sales.storeId, storeId), eq(sales.status, "posted"),saleOwner))
      .groupBy(sales.customerProfileId, sales.customerName),
    db.select({
      customerProfileId: sales.customerProfileId, name: sales.customerName,
      units: sql<number>`COALESCE(SUM(${saleItems.quantity} - ${saleItems.returnedQuantity}), 0)`,
    }).from(saleItems)
      .innerJoin(sales, and(eq(saleItems.saleId, sales.id), eq(sales.storeId, storeId)))
      .where(and(eq(saleItems.storeId, storeId), eq(sales.status, "posted"),saleOwner))
      .groupBy(sales.customerProfileId, sales.customerName),
    db.select({
      customerProfileId: debts.customerProfileId, name: debts.customerName, currency: debts.currency,
      remaining: sql<number>`COALESCE(SUM(${debts.remainingAmount}), 0)`,
      records: sql<number>`COALESCE(SUM(CASE WHEN ${debts.remainingAmount} > 0 THEN 1 ELSE 0 END), 0)`,
    }).from(debts).where(and(eq(debts.storeId, storeId), eq(debts.direction, "receivable"),profileId ? eq(debts.customerProfileId,profileId) : undefined))
      .groupBy(debts.customerProfileId, debts.customerName, debts.currency),
    db.select({
      name: installments.customerName, currency: installments.currency,
      remaining: sql<number>`COALESCE(SUM(${installments.remainingAmount}), 0)`, records: sql<number>`COUNT(*)`,
      customerProfileId: links.customerProfileId, linkedSaleCount: links.linkedSaleCount,
      profileLinkCount: links.profileLinkCount, validProfileLinkCount: links.validProfileLinkCount,
    }).from(installments)
      .leftJoin(links, eq(installments.id, links.installmentId))
      .where(and(eq(installments.storeId, storeId), inArray(installments.status, ["active", "overdue"]),installmentOwner))
      .groupBy(installments.customerName, installments.currency, links.customerProfileId,
        links.linkedSaleCount, links.profileLinkCount, links.validProfileLinkCount),
  ]);
  const zero = (): Balance => ({ IQD: 0, USD: 0 });
  const byKey = new Map<string, CustomerSummary>();
  const empty = (identity: StatementIdentity, name: string): CustomerSummary => ({
    ...identity, name, invoices: 0, units: 0, lastSaleDate: null,
    salesTotal: zero(), openDebt: zero(), openInstallments: zero(), openRecords: 0,
  });
  for (const profile of profiles) {
    const identity: StatementIdentity = {
      statementKey: `profile:${profile.id}`, identityKind: "profile", customerProfileId: profile.id,
      customerName: profile.name, publicCode: profile.publicCode, identityLabel: "ملف عميل محدد",
    };
    byKey.set(identity.statementKey, empty(identity, profile.name));
  }
  const entry = (customerProfileId: string | null, rawName: string | null) => {
    // Invalid/foreign profile pointers are never demoted to a name bucket.
    if (customerProfileId !== null) return byKey.get(`profile:${customerProfileId}`);
    const identity = legacyStatementIdentity(rawName ?? "");
    let customer = byKey.get(identity.statementKey);
    if (!customer) {
      customer = empty(identity, rawName || "عميل غير معروف");
      byKey.set(identity.statementKey, customer);
    }
    return customer;
  };
  const currencyKey = (currency: string | null) => currency === "USD" ? "USD" : "IQD";
  for (const row of salesRows) {
    const customer = entry(row.customerProfileId, row.name);
    if (!customer) continue;
    customer.invoices += Number(row.invoices) || 0;
    customer.salesTotal.IQD += Number(row.totalIQD) || 0;
    customer.salesTotal.USD += Number(row.totalUSD) || 0;
    if (row.lastSaleDate && (!customer.lastSaleDate || row.lastSaleDate > customer.lastSaleDate)) customer.lastSaleDate = row.lastSaleDate;
  }
  for (const row of itemRows) {
    const customer = entry(row.customerProfileId, row.name);
    if (customer) customer.units += Math.max(0, Number(row.units) || 0);
  }
  for (const row of debtRows) {
    const customer = entry(row.customerProfileId, row.name);
    if (!customer) continue;
    customer.openDebt[currencyKey(row.currency)] += Number(row.remaining) || 0;
    customer.openRecords += Number(row.records) || 0;
  }
  // A unique persisted same-store sale link is ownership evidence; text is not.
  // The grouped link subquery prevents contract sums multiplying with sale rows.
  for (const row of installmentRows) {
    const customer = entry(installmentStatementProfile(row), row.name);
    if (!customer) throw new TRPCError({ code: "CONFLICT", message: "ملف مالك عقد الأقساط غير متاح في المتجر؛ أعد تحميل الكشف وراجع الرابط." });
    customer.openInstallments[currencyKey(row.currency)] += Number(row.remaining) || 0;
    customer.openRecords += Number(row.records) || 0;
  }
  const round = (balance: Balance): Balance => ({ IQD: Math.round(balance.IQD), USD: Math.round(balance.USD * 100) / 100 });
  return Array.from(byKey.values()).map(customer => ({
    ...customer, salesTotal: round(customer.salesTotal), openDebt: round(customer.openDebt), openInstallments: round(customer.openInstallments),
  })).sort((a, b) => (b.lastSaleDate || "").localeCompare(a.lastSaleDate || "") || a.name.localeCompare(b.name, "ar") || a.statementKey.localeCompare(b.statementKey));
}

/** Exact-contract ownership, for the existing payment form. No name/phone fallback. */
export async function readInstallmentCustomerProfile(executor: any, storeId: string, id: string): Promise<string | null> {
  const links = statementInstallmentLinks(storeId);
  const [row] = await executor.select({
    customerProfileId: links.customerProfileId, linkedSaleCount: links.linkedSaleCount,
    profileLinkCount: links.profileLinkCount, validProfileLinkCount: links.validProfileLinkCount,
  }).from(installments).leftJoin(links, eq(installments.id, links.installmentId))
    .where(and(eq(installments.storeId, storeId), eq(installments.id, id))).limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "العقد غير موجود في متجرك" });
  return installmentStatementProfile(row);
}
