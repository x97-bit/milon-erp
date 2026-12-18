import { TRPCError } from "@trpc/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "./db";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { requirePermission, userHasPermission } from "./permissionMiddleware";
import { protectedProcedure, router } from "./trpc";

export type Kind = "customer" | "supplier" | "debt" | "installment" | "employee" | "delivery" | "maintenance";
export type Card = {
  kind: Kind;
  id: string;
  name: string;
  code: string;
  phone?: string;
  iqd: number | null;
  usd: number | null;
  metric: "receivable" | "payable" | "pending" | "none" | "debts" | "contract";
  legacyName?: string;
};
export type StatementDirectory = { allowed: Kind[]; items: Card[]; incomplete: Kind[] };

function statementDirectoryNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function statementDirectoryCurrency(currency: string, remaining: unknown) {
  const amount = statementDirectoryNumber(remaining);
  // Unknown denominations are never silently converted into dinars.
  return currency === "IQD" ? { iqd: amount, usd: 0 }
    : currency === "USD" ? { iqd: 0, usd: amount } : { iqd: null, usd: null };
}

function statementDirectoryPhone(phone: string | null | undefined): { phone?: string } {
  return phone ? { phone } : {};
}

async function statementDirectoryCustomers(storeId: string): Promise<Card[]> {
  if (customerDirectoryEnabled()) {
    // This is the existing accountingView-authorized identity directory. Reuse
    // its guest exclusion, invalid/foreign profile guards and contract ownership
    // validation; do not reconstruct ownership from a name or phone here.
    const { loadProfileStatementDirectory } = await import("./customerStatementDirectory");
    const rows = await loadProfileStatementDirectory(storeId);
    return rows.map(row => ({
      kind: "customer", id: row.customerProfileId ?? `legacy:${row.customerName}`,
      name: row.name, code: row.publicCode ?? "",
      iqd: statementDirectoryNumber(row.openDebt.IQD), usd: statementDirectoryNumber(row.openDebt.USD),
      metric: "debts",
      ...(row.identityKind === "legacy_name" ? { legacyName: row.customerName } : {}),
    }));
  }
  // Legacy production databases need not have profile/guest/link columns or
  // tables. Preserve exact historical names (including whitespace), not a
  // guessed identity. Contract names contribute identities, NEVER balances.
  const { sales, debts, installments } = schema;
  const [saleNames, balances, contractNames] = await Promise.all([
    db.select({ name: sales.customerName }).from(sales)
      .where(and(eq(sales.storeId, storeId), eq(sales.status, "posted"))).groupBy(sales.customerName),
    db.select({ name: debts.customerName, currency: debts.currency,
      remaining: sql<string>`COALESCE(SUM(${debts.remainingAmount}), 0)` }).from(debts)
      .where(and(eq(debts.storeId, storeId), eq(debts.direction, "receivable")))
      .groupBy(debts.customerName, debts.currency),
    db.select({ name: installments.customerName }).from(installments)
      .where(and(eq(installments.storeId, storeId), inArray(installments.status, ["active", "overdue"])))
      .groupBy(installments.customerName),
  ]);
  const cards = new Map<string, Card>();
  const entry = (name: string | null): Card => {
    const rawName = name ?? "";
    let card = cards.get(rawName);
    if (!card) {
      card = { kind: "customer", id: `legacy:${rawName}`, name: rawName || "عميل غير معروف", code: "",
        legacyName: rawName, iqd: 0, usd: 0, metric: "debts" };
      cards.set(rawName, card);
    }
    return card;
  };
  for (const row of [...saleNames, ...contractNames]) entry(row.name);
  for (const row of balances) {
    const card = entry(row.name);
    const amount = statementDirectoryNumber(row.remaining);
    if (row.currency === "IQD") card.iqd = card.iqd === null || amount === null ? null : card.iqd + amount;
    else if (row.currency === "USD") card.usd = card.usd === null || amount === null ? null : card.usd + amount;
    else { card.iqd = null; card.usd = null; }
  }
  return [...cards.values()];
}

/** No input, mutations, ledger joins or per-card lookups. Source permissions
 * are resolved before accessing those tables. Unknown/failed sources are
 * explicit in incomplete, and never represented by invented zero balances.
 */
export const statementDirectoryRouter = router({
  list: protectedProcedure.use(requirePermission("accountingView")).query(async ({ ctx }): Promise<StatementDirectory> => {
    const storeId = ctx.user.storeId;
    if (!storeId?.trim() || storeId === "default") {
      throw new TRPCError({ code: "FORBIDDEN", message: "اختر متجراً فعّالاً" });
    }
    const [suppliersView, purchasesView, debt, installment, hrEmployeesView, hrPayrollView, hrAdvancesView, hrRewardsView, delivery, maintenance] = await Promise.all([
      userHasPermission(ctx.user, "suppliersView"),
      userHasPermission(ctx.user, "purchasesView"),
      userHasPermission(ctx.user, "debtsView"),
      userHasPermission(ctx.user, "installmentsView"),
      userHasPermission(ctx.user, "hrEmployeesView"),
      userHasPermission(ctx.user, "hrPayrollView"),
      userHasPermission(ctx.user, "hrAdvancesView"),
      userHasPermission(ctx.user, "hrRewardsView"),
      userHasPermission(ctx.user, "salesView"),
      userHasPermission(ctx.user, "maintenanceView"),
    ]);
    const supplier = suppliersView && purchasesView;
    const employee = hrEmployeesView && hrPayrollView && hrAdvancesView && hrRewardsView;
    const access: Record<Kind, boolean> = { customer: true, supplier, debt, installment, employee, delivery, maintenance };
    const order: Kind[] = ["customer", "supplier", "debt", "installment", "employee", "delivery", "maintenance"];
    const allowed = order.filter(kind => access[kind]);
    const loaders: Record<Kind, () => Promise<Card[]>> = {
      customer: () => statementDirectoryCustomers(storeId),
      supplier: async () => {
        const t = schema.suppliers;
        // Running supplier balances can be legacy/derived. Do not select cost,
        // preferred currency or uncertain balances; the detail ledger decides.
        const rows = await db.select({ id: t.id, name: t.name, phone: t.phone }).from(t).where(eq(t.storeId, storeId));
        return rows.map(row => ({ kind: "supplier", id: row.id, name: row.name, code: row.id,
          ...statementDirectoryPhone(row.phone), iqd: null, usd: null, metric: "none" }));
      },
      debt: async () => {
        const t = schema.debts;
        const rows = await db.select({ id: t.id, name: t.customerName, phone: t.customerPhone,
          currency: t.currency, direction: t.direction, remaining: t.remainingAmount }).from(t).where(eq(t.storeId, storeId));
        return rows.map(row => ({ kind: "debt", id: row.id, name: row.name, code: row.id,
          ...statementDirectoryPhone(row.phone), ...statementDirectoryCurrency(row.currency, row.remaining),
          metric: row.direction === "receivable" || row.direction === "payable" ? row.direction : "none" }));
      },
      installment: async () => {
        const t = schema.installments;
        const rows = await db.select({ id: t.id, name: t.customerName, phone: t.customerPhone,
          currency: t.currency, remaining: t.remainingAmount }).from(t).where(eq(t.storeId, storeId));
        return rows.map(row => ({ kind: "installment", id: row.id, name: row.name, code: row.id,
          ...statementDirectoryPhone(row.phone), ...statementDirectoryCurrency(row.currency, row.remaining), metric: "contract" }));
      },
      employee: async () => {
        const t = schema.hrEmployees;
        const rows = await db.select({ id: t.id, name: t.name }).from(t)
          .where(and(eq(t.storeId, storeId), eq(t.isArchived, false)));
        // hrEmployeesView does not grant payroll access. No salary, phone,
        // national ID, status, emergency contact or payroll query in this card.
        return rows.map(row => ({ kind: "employee", id: row.id, name: row.name, code: row.id,
          iqd: null, usd: null, metric: "none" }));
      },
      delivery: async () => {
        const t = schema.deliveryCompanies;
        // Match delivery.listCompanies (salesView + active + same store).
        const rows = await db.select({ id: t.id, name: t.name, phone: t.phone,
          iqd: t.pendingBalanceDinar, usd: t.pendingBalanceUSD }).from(t)
          .where(and(eq(t.storeId, storeId), eq(t.isActive, true)));
        return rows.map(row => ({ kind: "delivery", id: row.id, name: row.name, code: row.id,
          ...statementDirectoryPhone(row.phone), iqd: statementDirectoryNumber(row.iqd), usd: statementDirectoryNumber(row.usd), metric: "pending" }));
      },
      maintenance: async () => {
        const t = schema.externalMaintenance;
        // Every record is explicitly scoped, identified by its real PK. Never
        // merge repairs by customer text, and never read parts/labor costs.
        const rows = await db.select({ id: t.id, name: t.customerName, phone: t.customerPhone }).from(t).where(eq(t.storeId, storeId));
        return rows.map(row => ({ kind: "maintenance", id: row.id, name: row.name, code: row.id,
          ...statementDirectoryPhone(row.phone), iqd: null, usd: null, metric: "none" }));
      },
    };
    const results = await Promise.all(allowed.map(async kind => {
      try { return { kind, items: await loaders[kind](), incomplete: false }; }
      catch (error) {
        // Ownership corruption is not a missing-schema fallback. Preserve the
        // existing customer directory's integrity/authentication guards.
        if (error instanceof TRPCError && ["CONFLICT", "FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(error.code)) throw error;
        return { kind, items: [] as Card[], incomplete: true };
      }
    }));
    return { allowed, items: results.flatMap(result => result.items),
      incomplete: results.filter(result => result.incomplete).map(result => result.kind) };
  }),
  employeeExtras: protectedProcedure.use(requirePermission("accountingView", "hrEmployeesView", "hrPayrollView", "hrAdvancesView", "hrRewardsView"))
    .input(z.object({ employeeId: z.string().trim().min(1).max(64) }).strict())
    .query(async ({ ctx, input }) => {
      const storeId = ctx.user.storeId;
      if (!storeId?.trim() || storeId === "default") throw new TRPCError({ code: "FORBIDDEN", message: "اختر متجراً فعّالاً" });
      const t = schema.hrEmployees;
      const [employee] = await db.select({ id: t.id, storeId: t.storeId }).from(t)
        .where(and(eq(t.id, input.employeeId), eq(t.storeId, storeId))).limit(1);
      if (!employee || employee.id !== input.employeeId || employee.storeId !== storeId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "الموظف غير موجود في متجرك" });
      }
      const a = schema.hrAdvances, r = schema.hrRewardsPenalties;
      const [advances, rewards] = await Promise.all([
        db.select({ id: a.id, amount: a.amount, currency: a.currency, status: a.status }).from(a)
          .where(and(eq(a.storeId, storeId), eq(a.employeeId, employee.id))),
        // Rewards have no currency column in production; amounts are IQD.
        db.select({ id: r.id, amount: r.amount, type: r.type }).from(r)
          .where(and(eq(r.storeId, storeId), eq(r.employeeId, employee.id))),
      ]);
      return { advances, rewards };
    }),
});
