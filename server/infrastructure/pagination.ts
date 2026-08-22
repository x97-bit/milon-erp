/**
 * Milon ERP: Server-Side Pagination Utilities
 * 
 * Provides reusable pagination schemas and helpers for tRPC procedures.
 * Applied to all list queries to prevent loading thousands of records at once.
 * 
 * USAGE IN ROUTERS:
 * ```ts
 * import { paginationInput, paginatedResponse } from "./infrastructure/pagination";
 * 
 * list: protectedProcedure
 *   .input(paginationInput.extend({ status: z.string().optional() }))
 *   .query(async ({ input, ctx }) => {
 *     const { page, limit, offset } = parsePagination(input);
 *     const [items, total] = await Promise.all([
 *       db.select().from(table).where(...).limit(limit).offset(offset),
 *       db.select({ count: sql`COUNT(*)` }).from(table).where(...)
 *     ]);
 *     return buildPaginatedResponse(items, total, page, limit);
 *   })
 * ```
 */

import { z } from "zod";

// ============================================================
// PAGINATION INPUT SCHEMA
// ============================================================

/**
 * Standard pagination input - use .extend() to add custom filters
 */
export const paginationInput = z.object({
  page: z.number().min(1).default(1),
  limit: z.number().min(1).max(200).default(50),
  search: z.string().optional(),
  sortBy: z.string().optional(),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

export type PaginationInput = z.infer<typeof paginationInput>;

// ============================================================
// PAGINATION HELPERS
// ============================================================

/**
 * Parse pagination input and calculate offset
 */
export function parsePagination(input: PaginationInput) {
  const page = input.page || 1;
  const limit = input.limit || 50;
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

/**
 * Build standardized paginated response
 */
export function buildPaginatedResponse<T>(
  items: T[],
  totalCount: number,
  page: number,
  limit: number
) {
  return {
    items,
    pagination: {
      page,
      limit,
      total: totalCount,
      totalPages: Math.ceil(totalCount / limit),
      hasNext: page * limit < totalCount,
      hasPrev: page > 1,
    },
  };
}

// ============================================================
// CURSOR-BASED PAGINATION (for infinite scroll)
// ============================================================

export const cursorPaginationInput = z.object({
  cursor: z.string().nullish(), // ID of last item
  limit: z.number().min(1).max(100).default(30),
  search: z.string().optional(),
});

export type CursorPaginationInput = z.infer<typeof cursorPaginationInput>;

/**
 * Build cursor-based paginated response
 */
export function buildCursorResponse<T extends { id: string }>(
  items: T[],
  limit: number
) {
  const hasMore = items.length > limit;
  const resultItems = hasMore ? items.slice(0, limit) : items;
  const nextCursor = hasMore ? resultItems[resultItems.length - 1]?.id : null;

  return {
    items: resultItems,
    nextCursor,
    hasMore,
  };
}
