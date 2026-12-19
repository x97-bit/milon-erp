import { z } from "zod";
import { router, superAdminProcedure } from "./trpc";
import { db } from "./db";
import { approvePlan, approvePlanInput, changePlanLifecycle, commitSettlement, lifecyclePlanInput, planApprovalV2Enabled, previewSettlement, proposePlan, proposePlanInput, reviewPlan, settlementCommitInput, settlementReviewInput, settlementV2Enabled } from "./platformFinance";

// All writes are super-admin only; tests inject a private synthetic database into the services.
export const platformFinanceRoutes = router({
  flags: superAdminProcedure.query(() => ({ settlements: settlementV2Enabled(), planApprovals: planApprovalV2Enabled() })),
  settlementReview: superAdminProcedure.input(settlementReviewInput).mutation(({ input }) => previewSettlement(db, input)),
  settlementCommit: superAdminProcedure.input(settlementCommitInput).mutation(({ input, ctx }) => commitSettlement(db, input, ctx.user.userId)),
  planReview: superAdminProcedure.input(z.object({ planId: z.string().min(1).max(64) }).strict()).query(({ input }) => reviewPlan(db, input.planId)),
  planPropose: superAdminProcedure.input(proposePlanInput).mutation(({ input, ctx }) => proposePlan(db, input, ctx.user.userId)),
  planApprove: superAdminProcedure.input(approvePlanInput).mutation(({ input, ctx }) => approvePlan(db, input, ctx.user.userId)),
  planSuspend: superAdminProcedure.input(lifecyclePlanInput).mutation(({ input, ctx }) => changePlanLifecycle(db, input, ctx.user.userId, "suspend")),
  planReactivate: superAdminProcedure.input(lifecyclePlanInput).mutation(({ input, ctx }) => changePlanLifecycle(db, input, ctx.user.userId, "reactivate")),
});
