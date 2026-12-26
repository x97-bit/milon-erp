import { TRPCError } from "@trpc/server";
import { directoryRights, linkedAlias, unassignedParties } from './accountAlias';
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "./db";
import { liveSessionProcedure, protectedProcedure, router, type TRPCContext } from "./trpc";
import { requireAnyPermission, userHasPermission } from "./permissionMiddleware";
import { customerDirectoryEnabled, customerDirectoryWritesEnabled } from "./customerProfileGate";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { customerIdentityReviewSchema, customerDirectoryCreateSchema, customerDirectorySearchSchema, customerDirectoryDetailSchema, customerDirectoryExactPhoneSchema, customerDirectoryUpdateSchema, normalizeNewCustomerPhone, type CustomerDirectoryScope } from "../shared/customerDirectory";
import { reviewDirectoryIdentity } from "./customerIdentityGuard";
import { createDirectoryCustomer, searchCustomerDirectory, exactDirectoryPhone, readDirectoryCustomer, readMaintenanceDirectoryCustomer, updateDirectoryCustomer } from "./customerDirectoryService";

async function activeStoreId(ctx: TRPCContext): Promise<string> {
  const storeId = ctx.user?.storeId;
  if (!storeId || !storeId.trim() || storeId === "default") throw new TRPCError({ code: "FORBIDDEN", message: "يجب اختيار متجر فعّال" });
  const [store] = await db.select({ id: schema.stores.id }).from(schema.stores)
    .where(and(eq(schema.stores.id, storeId), eq(schema.stores.isActive, true))).limit(1);
  if (!store) throw new TRPCError({ code: "FORBIDDEN", message: "المتجر غير فعّال" });
  return storeId;
}

async function scopeGranted(ctx: TRPCContext, scope: CustomerDirectoryScope = "sale") {
  // Financial grants do not imply salesAdd, or permission to browse other scopes.
  if (scope !== "sale" && !customerWorkflowEnabled()) return false;
  if (scope === "maintenance") return userHasPermission(ctx.user, "maintenanceReceive");
  return userHasPermission(ctx.user, scope === "debt" ? "debtsManage" : scope === "installment" ? "installmentsManage" : "salesAdd");
}
async function authorizeScope(ctx: TRPCContext, scope?: CustomerDirectoryScope) {
  if (!await scopeGranted(ctx, scope)) throw new TRPCError({ code: "FORBIDDEN", message: "ليس لديك صلاحية لهذا الإجراء" });
}
async function profileOwner(ctx: TRPCContext, storeId: string) {
  const [store] = await db.select({ owner: schema.stores.ownerOpenId }).from(schema.stores)
    .where(and(eq(schema.stores.id, storeId), eq(schema.stores.isActive, true))).limit(1);
  return Boolean(store && store.owner === ctx.user?.userId);
}
const directoryProcedure = protectedProcedure.use(async ({ next }) => {
  if (!customerDirectoryWritesEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل الزبائن غير مفعّل" });
  return next();
});
const detailProcedure = protectedProcedure.use(async ({ next }) => {
  if (!customerDirectoryEnabled() || !customerWorkflowEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل الزبائن غير مفعّل" });
  return next();
}).use(requireAnyPermission("salesAdd"));

export const customerDirectoryRouter = router({
  // No directory/store/permission query while OFF; workflow must never be inferred from enabled.
  availability: liveSessionProcedure.query(async ({ ctx }) => {
    const workflow = customerWorkflowEnabled();
    if (!customerDirectoryWritesEnabled()) return { enabled: false, workflow };
    if (!await userHasPermission(ctx.user, "salesAdd")) return { enabled: false, workflow };
    try { await activeStoreId(ctx); return { enabled: true, workflow }; }
    catch (error) { if (error instanceof TRPCError && error.code === "FORBIDDEN") return { enabled: false, workflow }; throw error; }
  }),
  workflowAvailability: liveSessionProcedure.input(z.object({ scope: z.enum(["debt", "installment", "maintenance"]) }).strict()).query(async ({ ctx, input }) => {
    const required = customerWorkflowEnabled();
    if (!required || !customerDirectoryWritesEnabled()) return { enabled: false, required };
    if (!await scopeGranted(ctx, input.scope)) return { enabled: false, required };
    try { await activeStoreId(ctx); return { enabled: true, required }; }
    catch (error) { if (error instanceof TRPCError && error.code === "FORBIDDEN") return { enabled: false, required }; throw error; }
  }),
  search: directoryProcedure.input(customerDirectorySearchSchema).query(async ({ ctx, input }) => {
    await authorizeScope(ctx, input.scope);
    const store = await activeStoreId(ctx);
    const rights = await directoryRights(ctx);
    if (!rights) return { ...await searchCustomerDirectory(db, store, input), unlinkedHasMore: false };
    const [result, unlinkedPage] = await Promise.all([
      searchCustomerDirectory(db, store, input, linkedAlias(rights, input.query)),
      unassignedParties(db, rights, input.query, input.unlinkedOffset ?? 0),
    ]);
    return { ...result, ...unlinkedPage };
  }),
  debtById: directoryProcedure.input(customerDirectoryDetailSchema).query(async ({ctx,input})=>{
    await authorizeScope(ctx,'debt');
    return readMaintenanceDirectoryCustomer(db,await activeStoreId(ctx),input.id);
  }),
  // Intake identity gets only the fields already visible in maintenance search.
  // Keep the sales-only detail permission and private profile fields separate.
  maintenanceById: directoryProcedure.input(customerDirectoryDetailSchema).query(async ({ ctx, input }) => {
    if (!customerWorkflowEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل الزبائن غير مفعّل" });
    await authorizeScope(ctx, "maintenance");
    return readMaintenanceDirectoryCustomer(db, await activeStoreId(ctx), input.id);
  }),
  exactPhone: directoryProcedure.input(customerDirectoryExactPhoneSchema).query(async ({ ctx, input }) => {
    if (!customerWorkflowEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل الزبائن غير مفعّل" });
    await authorizeScope(ctx, input.scope);
    return exactDirectoryPhone(db, await activeStoreId(ctx), input);
  }),
  identityReview: directoryProcedure.input(customerIdentityReviewSchema).query(async ({ ctx, input }) => {
    if (!customerWorkflowEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل الزبائن غير مفعّل" });
    const storeId = await activeStoreId(ctx);
    if (input.id) {
      if (!(await profileOwner(ctx, storeId))) throw new TRPCError({ code: "FORBIDDEN", message: "تعديل الملف مخصص لمالك المتجر" });
    } else await authorizeScope(ctx, input.scope);
    const rights = await directoryRights(ctx);
    return reviewDirectoryIdentity(db, storeId, ctx.user.userId, input, false, input.id ? rights ?? false : Boolean(rights?.manage && rights.phone));
  }),
  create: directoryProcedure.input(customerDirectoryCreateSchema).mutation(async ({ ctx, input }) => {
    await authorizeScope(ctx, input.scope);
    // The new workflow validates new Iraqi numbers; the old client contract stays unchanged while OFF.
    if (customerWorkflowEnabled() && input.phone?.trim()) {
      const phone = normalizeNewCustomerPhone(input.phone);
      if (!phone) throw new TRPCError({ code: "BAD_REQUEST", message: "أدخل رقم هاتف عراقي صحيح" });
      input = { ...input, phone };
    }
    const rights = await directoryRights(ctx);
    return createDirectoryCustomer(db, await activeStoreId(ctx), input, ctx.user.userId, Boolean(rights?.manage && rights.phone));
  }),
  detail: detailProcedure.input(customerDirectoryDetailSchema).query(async ({ ctx, input }) => {
    const storeId = await activeStoreId(ctx);
    const profile = await readDirectoryCustomer(db, storeId, input.id);
    return { ...profile, canEdit: customerDirectoryWritesEnabled() && await profileOwner(ctx, storeId) };
  }),
  update: directoryProcedure.input(customerDirectoryUpdateSchema).mutation(async ({ ctx, input }) => {
    if (!customerWorkflowEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل الزبائن غير مفعّل" });
    const storeId = await activeStoreId(ctx);
    if (!await profileOwner(ctx, storeId)) throw new TRPCError({ code: "FORBIDDEN", message: "تعديل الملف مخصص لمالك المتجر" });
    const rights = await directoryRights(ctx);
    return updateDirectoryCustomer(db, storeId, ctx.user!.userId, input, rights);
  }),
});
