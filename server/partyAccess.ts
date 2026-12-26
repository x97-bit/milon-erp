import { readFileSync } from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { db, schema } from "./db";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { xmParties, xmPartyLinks } from "../drizzle/partyDirectory";
import { userHasPermission } from "./permissionMiddleware";
import type { TRPCContext } from "./trpc";
import { customerDirectoryWritesEnabled } from "./customerProfileGate";
import { customerWorkflowEnabled } from "./customerWorkflow";
export type PartyReader = Pick<typeof db, "select">;
export const partyDenied = (): never => {
  throw new TRPCError({
    code: "FORBIDDEN",
    message: "Party unavailable in this store or scope",
  });
};
// Server bundle is releases/<release>/dist/index.js. Activation belongs to the
// deployment root, never to the asset tree. Do not cache the operator's write fence.
export function assertPartyActivated() {
  if (process.env.NODE_ENV !== "production") return;
  try {
    if (
      readFileSync(
        new URL("../../../.xm-party-v1-active", import.meta.url),
        "utf8",
      ).trim() === "xm-party-v1"
    )
      return;
  } catch {
    /* fail closed */
  }
  throw new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "Account directory is read-only during release verification",
  });
}
export async function requirePartyStore(
  reader: PartyReader,
  ctx: TRPCContext,
  write = false,
  lock = write,
) {
  if (write) assertPartyActivated();
  const store = ctx.user?.storeId;
  if (
    !store?.trim() ||
    store === "default" ||
    store.trim() !== store ||
    !ctx.user?.userId ||
    !customerWorkflowEnabled() ||
    !(await userHasPermission(ctx.user, "accountingView")) ||
    (write &&
      (!customerDirectoryWritesEnabled() ||
        !(await userHasPermission(ctx.user, "accountingManage"))))
  )
    return partyDenied();
  const q = reader
    .select({ id: schema.stores.id })
    .from(schema.stores)
    .where(and(eq(schema.stores.id, store), eq(schema.stores.isActive, true)))
    .limit(1);
  const [row] = lock ? await q.for("update") : await q;
  if (row?.id !== store) return partyDenied();
  return store;
}
export async function requireParty(
  reader: PartyReader,
  ctx: TRPCContext,
  partyKey: string,
  write: boolean,
  lock = write,
) {
  const storeId = await requirePartyStore(reader, ctx, write, lock);
  const match =
    /^(customer|supplier|party|employee|delivery):([A-Za-z0-9_-]{1,64})$/.exec(
      partyKey,
    );
  if (!match) return partyDenied();
  const [, kind, id] = match;
  const allowed = async (...ps: Parameters<typeof userHasPermission>[1][]) =>
    (await Promise.all(ps.map((p) => userHasPermission(ctx.user, p)))).every(
      Boolean,
    );
  if (
    (kind === "supplier" &&
      !(await allowed("suppliersView", "purchasesView"))) ||
    (kind === "employee" &&
      !(await allowed(
        "hrEmployeesView",
        "hrPayrollView",
        "hrAdvancesView",
        "hrRewardsView",
      ))) ||
    (kind === "employee" && write && !(await allowed("hrEmployeesManage"))) ||
    (kind === "delivery" && !(await allowed("salesView")))
  )
    return partyDenied();
  // Physical links remain sensitive even when the new UI is disabled. Otherwise
  // a legacy party detail/document endpoint would bypass the source's HR rights.
  if (kind === "party") {
    const roles = await reader.select({ role: xmPartyLinks.role }).from(xmPartyLinks)
      .where(and(eq(xmPartyLinks.storeId, storeId), eq(xmPartyLinks.partyId, id),
        inArray(xmPartyLinks.role, ["employee", "delivery"])));
    if (roles.some(row => row.role === "employee") &&
        (!(await allowed("hrEmployeesView", "hrPayrollView", "hrAdvancesView", "hrRewardsView")) ||
          write && !(await allowed("hrEmployeesManage")))) return partyDenied();
    if (roles.some(row => row.role === "delivery") && !(await allowed("salesView"))) return partyDenied();
  }
  const t =
    kind === "customer"
      ? storeCustomers
      : kind === "supplier"
        ? schema.suppliers
        : kind === "employee"
          ? schema.hrEmployees
          : kind === "delivery"
            ? schema.deliveryCompanies
            : xmParties;
  const q = reader
    .select({ name: t.name, id: t.id, store: t.storeId })
    .from(t)
    .where(
      and(
        eq(t.storeId, storeId),
        eq(t.id, id),
        write && kind === "party" ? eq(xmParties.archived, false) : undefined,
        write && kind === "employee"
          ? eq(schema.hrEmployees.isArchived, false)
          : undefined,
        write && kind === "delivery"
          ? eq(schema.deliveryCompanies.isActive, true)
          : undefined,
      ),
    )
    .limit(1);
  const [row] = lock ? await q.for("update") : await q;
  if (!row || row.id !== id || row.store !== storeId || !row.name.trim())
    return partyDenied();
  return { storeId, name: row.name };
}
