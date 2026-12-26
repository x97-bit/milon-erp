import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "./trpc";
import { businessFreshnessHints } from "./businessFreshness";

export const businessFreshnessRouter = router({
  changes: protectedProcedure.input(z.object({
    cursor: z.object({ epoch: z.string().uuid(), revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict().nullish(),
  }).strict()).query(({ ctx, input }) => {
    // No store parameter, admin impersonation, client publish endpoint or data
    // payload. All subsequent reads retain their own permission checks.
    const store = ctx.user.storeId;
    if (!store || store === "default" || store.length > 128 || ["admin", "root"].includes(ctx.user.role)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Store access required" });
    }
    ctx.res.setHeader?.("Cache-Control", "private, no-store");
    ctx.res.vary?.("Cookie");
    ctx.res.vary?.("Authorization");
    return businessFreshnessHints.read(store, input.cursor);
  }),
});
