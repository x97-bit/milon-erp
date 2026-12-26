import { z } from "zod";
import { db } from "./db";
import { protectedProcedure, router } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { partyRoles } from "../shared/unified";
import {
  access,
  authorized,
  byId,
  directory,
  identityId,
  lookupSchema,
  sourcePage,
  searchSchema,
  selectionContext,
  type Tx,
} from "./unifiedDirectory";
import { addRoleSchema, createRole } from "./unifiedRole";
import { readStatement, statementSchema } from "./unifiedStatement";
import { isUnifiedOn } from "./unifiedGate";
import { readHistory, historySchema } from "./unifiedHistory";
import { readReview, reviewSchema } from "./unifiedReview";
import { allocateAdvanceProcedure, setoffProcedure, reverseAllocationProcedure, refundAdvanceProcedure, linkObligationProcedure, partyFinanceBalancesProcedure, partyFinanceClaimsProcedure } from "./partySettlement";
const view = protectedProcedure.use(requirePermission("accountingView"));
const snapshot = <T>(fn: (tx: Tx) => Promise<T>) =>
  db.transaction(fn, { isolationLevel: "repeatable read" });
export const unifiedRouter = router({
  allocateAdvance: allocateAdvanceProcedure,
  setoff: setoffProcedure,
  reverseAllocation: reverseAllocationProcedure,
  refundAdvance: refundAdvanceProcedure,
  linkObligation: linkObligationProcedure,
  financeBalances: partyFinanceBalancesProcedure,
  financeClaims: partyFinanceClaimsProcedure,
  capabilities: protectedProcedure.query(async ({ ctx }) => {
    if (!isUnifiedOn(ctx.user.storeId, "read"))
      return { enabled: false, write: false, roles: [], visible: [] };
    const { enabled, write, roles, visible } = await access(ctx);
    return {
      enabled,
      write,
      roles,
      visible: enabled ? partyRoles.filter(r => visible[r]) : [],
    };
  }),
  search: view.input(searchSchema).query(({ ctx, input }) =>
    snapshot(async tx => {
      const { storeId, rights } = await authorized(tx, ctx);
      return directory(tx, storeId, rights, input);
    })
  ),
  sources: view
    .input(lookupSchema.extend({ role: z.enum(partyRoles) }))
    .query(({ ctx, input }) =>
      snapshot(async tx => {
        const { storeId, rights } = await authorized(tx, ctx);
        return sourcePage(tx, storeId, rights, input);
      })
    ),
  byId: view
    .input(z.object({ id: identityId, context: selectionContext }).strict())
    .query(({ ctx, input }) =>
      snapshot(async tx => {
        const { storeId, rights } = await authorized(tx, ctx);
        return byId(tx, storeId, rights, input.id, input.context);
      })
    ),
  review: view.use(requirePermission("accountingManage")).input(reviewSchema)
    .query(({ctx, input}) => snapshot(tx => readReview(tx, ctx, input))),
  history: view.input(historySchema)
    .query(({ctx, input}) => snapshot(tx => readHistory(tx, ctx, input))),
  statement: view
    .input(statementSchema)
    .query(({ ctx, input }) => snapshot(tx => readStatement(tx, ctx, input))),
  addRole: view
    .use(requirePermission("accountingManage"))
    .input(addRoleSchema)
    .mutation(({ ctx, input }) =>
      db.transaction(tx => createRole(tx, ctx, input))
    ),
});
