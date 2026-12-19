import { z } from "zod";
import { router, publicProcedure } from "./trpc";
import { db } from "./db";
import { createPlatformDelegationService, DELEGATION_TEMPLATES } from "./platformDelegationService";

const scope = { grantId: z.string().min(1).max(64), storeId: z.string().min(1).max(64) };
const reason = z.string().trim().min(1).max(1000);
const service = createPlatformDelegationService(db);
// Deliberately NOT protectedProcedure: delegates have no broad admin or store-subscription access.
// Each service call verifies the authenticated token, active session and fresh account itself.
export const platformDelegationRouter = router({
  access: publicProcedure.query(({ ctx }) => service.access(ctx.user)),
  whoHasAccess: publicProcedure.query(({ ctx }) => service.whoHasAccess(ctx.user)),
  previewGrant: publicProcedure.input(z.object({
    delegateId: z.string().min(1).max(64), template: z.enum(DELEGATION_TEMPLATES), storeId: scope.storeId,
    ticketId: z.string().min(1).max(64).optional(), expiresAt: z.date(), reason,
  }).strict()).query(({ ctx, input }) => service.previewGrant(ctx.user, input)),
  grant: publicProcedure.input(z.object({
    delegateId: z.string().min(1).max(64), template: z.enum(DELEGATION_TEMPLATES), storeId: scope.storeId,
    ticketId: z.string().min(1).max(64).optional(), expiresAt: z.date(), reason,
  }).strict()).mutation(({ ctx, input }) => service.grant(ctx.user, input)),
  revoke: publicProcedure.input(z.object({ grantId: scope.grantId, reason }).strict()).mutation(({ ctx, input }) => service.revoke(ctx.user, input)),
  ticket: publicProcedure.input(z.object({ ...scope, ticketId: z.string().min(1).max(64) }).strict()).query(({ ctx, input }) => service.ticket(ctx.user, input)),
  reply: publicProcedure.input(z.object({ ...scope, ticketId: z.string().min(1).max(64), message: z.string().trim().min(1).max(5000), reason }).strict()).mutation(({ ctx, input }) => service.reply(ctx.user, input)),
  operations: publicProcedure.input(z.object(scope).strict()).query(({ ctx, input }) => service.operations(ctx.user, input)),
  subscription: publicProcedure.input(z.object(scope).strict()).query(({ ctx, input }) => service.subscription(ctx.user, input)),
  propose: publicProcedure.input(z.object({ ...scope, subscriptionId: z.string().min(1).max(64), proposedPlanId: z.string().min(1).max(64), reason }).strict()).mutation(({ ctx, input }) => service.propose(ctx.user, input)),
});
