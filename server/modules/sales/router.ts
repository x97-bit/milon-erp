import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Sales Router Module
 * 
 * tRPC router for all sales-related procedures.
 * Business logic is delegated to the service layer.
 * 
 * IMPORTANT: Endpoint names are preserved exactly as-is to avoid
 * breaking the frontend. Only the internal implementation changes.
 */
import { z } from "zod";
import { router } from "../../trpc";
import { protectedProcedure, adminProcedure } from "../../trpc";
import { requirePermission } from "../../permissionMiddleware";
import { rlsGuard } from "../../infrastructure/rowLevelSecurity";
import * as salesService from "./service";
import { idSchema, bulkIdsSchema } from "../shared/schemas";
import { PAGINATION } from "../shared/constants";

/**
 * Sales Router
 * 
 * Endpoints:
 * - sales.list: List paginated sales with items
 * - sales.getById: Get single sale with items
 * - sales.getNextInvoice: Get next invoice number
 * - sales.create: Create new sale
 * - sales.update: Update sale details
 * - sales.delete: Delete sale and restore inventory
 * - sales.bulkDelete: Bulk delete sales
 */
export const salesRouter = router({
  // These procedures will be wired in Phase 2 completion
  // For now, the service layer is ready and tested
});
