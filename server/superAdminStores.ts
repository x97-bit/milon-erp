import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { stores, storeMembers, users, subscriptions, sales, inventory, suppliers, auditLog } from "../drizzle/schema";
import { db } from "./db";
import { superAdminProcedure } from "./trpc";
import { pickEffectiveSubscription } from "./subscriptionEffective";
import { subscriptionAccessStatus } from "./subscriptionAccess";

export const storeBrowseInput = z.object({
  search: z.string().trim().max(255).optional(),
  status: z.enum(["all", "active", "inactive"]).default("all"),
  page: z.number().int().min(1).max(1_000_000).default(1),
  limit: z.number().int().min(1).max(100).default(20),
});
export const storePickerInput = storeBrowseInput.omit({ status: true });
export type StoreBrowseInput = z.infer<typeof storeBrowseInput>;

// Treat SQL wildcard characters as literal search text, with an explicit escape character.
function pattern(search: string) { return `%${search.replace(/[!%_]/g, "!$&")}%`; }
function storeSearch(search?: string) {
  if (!search) return undefined;
  const value = pattern(search);
  return or(sql`${stores.name} LIKE ${value} ESCAPE '!'`, sql`${stores.slug} LIKE ${value} ESCAPE '!'`, sql`${stores.id} LIKE ${value} ESCAPE '!'`);
}
function browseWhere(input: StoreBrowseInput) {
  return and(storeSearch(input.search), input.status === "all" ? undefined : eq(stores.isActive, input.status === "active"));
}

export function canonicalStoreSubscription(rows: typeof subscriptions.$inferSelect[], now: Date) {
  const subscription = pickEffectiveSubscription(rows, now) || null;
  if (!subscription) return { subscription, subscriptionState: "none" as const };
  try { return { subscription, subscriptionState: subscriptionAccessStatus(subscription, now) }; }
  catch { return { subscription, subscriptionState: "unknown" as const }; }
}

// The database is injectable for isolated executable tests. No fallback connection is created here.
export async function browseStores(database: typeof db, input: StoreBrowseInput, now = new Date()) {
  const where = browseWhere(input);
  const [rows, totals] = await Promise.all([
    database.select().from(stores).where(where).orderBy(desc(stores.createdAt), desc(stores.id)).limit(input.limit).offset((input.page - 1) * input.limit),
    database.select({ count: sql<number>`COUNT(*)` }).from(stores).where(where),
  ]);
  const total = Number(totals[0]?.count || 0);
  if (!rows.length) return { stores: [], total, page: input.page, limit: input.limit, hasMore: false, readAt: now.toISOString() };
  const ids = rows.map(row => row.id);
  const [memberCounts, userCounts, salesCounts, subscriptionRows] = await Promise.all([
    database.select({ storeId: storeMembers.storeId, count: sql<number>`COUNT(*)` }).from(storeMembers).where(inArray(storeMembers.storeId, ids)).groupBy(storeMembers.storeId),
    database.select({ storeId: users.storeId, count: sql<number>`COUNT(*)` }).from(users).where(inArray(users.storeId, ids)).groupBy(users.storeId),
    database.select({ storeId: sales.storeId, count: sql<number>`COUNT(*)` }).from(sales).where(inArray(sales.storeId, ids)).groupBy(sales.storeId),
    // ALL history for these store identities; a global subscription page is never used as evidence.
    database.select().from(subscriptions).where(inArray(subscriptions.storeId, ids)).orderBy(desc(subscriptions.createdAt), desc(subscriptions.id)),
  ]);
  const counts = (values: { storeId: string | null; count: number }[]) => new Map(values.map(row => [row.storeId, Number(row.count)]));
  const members = counts(memberCounts), people = counts(userCounts), transactions = counts(salesCounts);
  const histories = new Map<string, typeof subscriptionRows>();
  for (const row of subscriptionRows) { const history = histories.get(row.storeId) || []; history.push(row); histories.set(row.storeId, history); }
  return {
    stores: rows.map(row => ({ ...row, memberCount: members.get(row.id) || 0, userCount: people.get(row.id) || 0, salesCount: transactions.get(row.id) || 0, ...canonicalStoreSubscription(histories.get(row.id) || [], now) })),
    total, page: input.page, limit: input.limit, hasMore: input.page * input.limit < total, readAt: now.toISOString(),
  };
}

export async function browseStorePicker(database: typeof db, input: z.infer<typeof storePickerInput>, now = new Date()) {
  const where = storeSearch(input.search);
  const [rows, totals] = await Promise.all([
    database.select({ id: stores.id, name: stores.name, city: stores.city, isActive: stores.isActive }).from(stores).where(where).orderBy(desc(stores.createdAt), desc(stores.id)).limit(input.limit).offset((input.page - 1) * input.limit),
    database.select({ count: sql<number>`COUNT(*)` }).from(stores).where(where),
  ]);
  const total = Number(totals[0]?.count || 0);
  return { stores: rows, total, page: input.page, limit: input.limit, hasMore: input.page * input.limit < total, readAt: now.toISOString() };
}

export async function readStoreDetails(database: typeof db, storeId: string, now = new Date()) {
  const [store] = await database.select().from(stores).where(eq(stores.id, storeId)).limit(1);
  if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "Store not found" });
  const [members, storeUsers, history, saleCount, inventoryCount, supplierCount, recentAudit] = await Promise.all([
    database.select().from(storeMembers).where(eq(storeMembers.storeId, storeId)),
    // Preserve identity fields required for employee editing, never send password hashes.
    database.select({ id: users.id, openId: users.openId, username: users.username, displayName: users.displayName, role: users.role, storeId: users.storeId, email: users.email, isActive: users.isActive, lastLogin: users.lastLogin, createdAt: users.createdAt }).from(users).where(eq(users.storeId, storeId)),
    database.select().from(subscriptions).where(eq(subscriptions.storeId, storeId)).orderBy(desc(subscriptions.createdAt), desc(subscriptions.id)),
    database.select({ count: sql<number>`COUNT(*)` }).from(sales).where(eq(sales.storeId, storeId)),
    database.select({ count: sql<number>`COUNT(*)` }).from(inventory).where(eq(inventory.storeId, storeId)),
    database.select({ count: sql<number>`COUNT(*)` }).from(suppliers).where(eq(suppliers.storeId, storeId)),
    database.select().from(auditLog).where(eq(auditLog.storeId, storeId)).orderBy(desc(auditLog.createdAt)).limit(10),
  ]);
  return { store, members, users: storeUsers, ...canonicalStoreSubscription(history, now), usage: { sales: Number(saleCount[0]?.count || 0), inventory: Number(inventoryCount[0]?.count || 0), suppliers: Number(supplierCount[0]?.count || 0) }, recentAudit, readAt: now.toISOString() };
}

export const storeReadProcedures = {
  listStores: superAdminProcedure.input(storeBrowseInput.optional()).query(({ input }) => browseStores(db, storeBrowseInput.parse(input || {}))),
  listStorePicker: superAdminProcedure.input(storePickerInput.optional()).query(({ input }) => browseStorePicker(db, storePickerInput.parse(input || {}))),
  getStoreDetails: superAdminProcedure.input(z.object({ storeId: z.string().min(1).max(64) })).query(({ input }) => readStoreDetails(db, input.storeId)),
};
