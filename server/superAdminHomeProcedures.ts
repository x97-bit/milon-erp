import { z } from "zod";
import { db } from "./db";
import { superAdminProcedure } from "./trpc";
import { readHomeOverview, readHomeSalesTrend } from "./superAdminHome";

/** Existing identity/capability middleware is preserved, not replaced by UI hints. */
export const superAdminHomeProcedures = {
  overview: superAdminProcedure.query(() => readHomeOverview(db)),
  salesTrend: superAdminProcedure
    .input(
      z
        .object({ days: z.number().int().min(1).max(366).default(30) })
        .optional(),
    )
    .query(({ input }) => readHomeSalesTrend(db, input?.days)),
};
