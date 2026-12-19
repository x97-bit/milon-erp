import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { router, publicProcedure, liveSessionProcedure, superAdminProcedure } from "./trpc";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { decisionInput, detailInput, queueFilterInput, replyInput, submitInput } from "./renewalRequestDomainInputs";
import { mine, submit, reply, listForOperator, detailForOperator, decideForOperator } from "./renewalRequestsService";

const empty = z.void();
const requireEnabled = () => {
  if (!renewalRequestsEnabled()) throw new TRPCError({ code: "NOT_FOUND", message: "طلبات التفعيل غير متاحة حالياً" });
};
// Separate transport: NEVER protectedProcedure and NEVER any inventory/business endpoint.
// Service rechecks live user, authoritative stores.ownerOpenId, store and entitlement state.
const ownerProcedure = liveSessionProcedure.use(({ next }) => { requireEnabled(); return next(); });
const operatorProcedure = superAdminProcedure.use(({ next }) => { requireEnabled(); return next(); });
export const renewalRequestsRouter = router({
  enabled: publicProcedure.input(empty).query(() => renewalRequestsEnabled()),
  mine: ownerProcedure.input(empty).query(({ ctx }) => mine(ctx.user)),
  submit: ownerProcedure.input(submitInput).mutation(({ ctx, input }) => submit(ctx.user, input)),
  reply: ownerProcedure.input(replyInput).mutation(({ ctx, input }) => reply(ctx.user, input)),
  queue: operatorProcedure.input(queueFilterInput).query(({ ctx, input }) => listForOperator({ role: "admin", id: ctx.user.userId }, input)),
  detail: operatorProcedure.input(detailInput).query(({ ctx, input }) => detailForOperator({ role: "admin", id: ctx.user.userId }, input.id)),
  decide: operatorProcedure.input(decisionInput).mutation(({ ctx, input }) => decideForOperator({ role: "admin", id: ctx.user.userId }, input)),
});
