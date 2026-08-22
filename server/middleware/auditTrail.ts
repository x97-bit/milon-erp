/**
 * Comprehensive Audit Trail Middleware
 * 
 * Automatically logs all mutations (create/update/delete) on sensitive resources:
 * - Sales (add, edit, delete, bulkDelete)
 * - Sale Items (add, edit, delete)
 * - Inventory (add, edit, delete, status changes)
 * - Supplier Purchases (add, edit, delete)
 * - Maintenance (add, complete, delete)
 * - Returns & Exchanges
 * - User permissions changes
 * - Settings changes
 * 
 * Captures:
 * - WHO: userId, username, role
 * - WHAT: action type, resource, resourceId
 * - WHEN: timestamp (UTC)
 * - WHERE: IP address, user agent
 * - BEFORE/AFTER: old values vs new values (for updates)
 * 
 * Non-blocking: audit failures never break business logic.
 */

import { middleware } from "../trpc";
import { logAuditEvent } from "../auth";

// ==================== TYPES ====================

type AuditAction = 
  | "create" 
  | "update" 
  | "delete" 
  | "bulk_delete"
  | "status_change"
  | "price_change"
  | "permission_change"
  | "settings_change"
  | "export"
  | "import";

interface AuditConfig {
  /** Resource name (e.g., "sales", "inventory", "saleItems") */
  resource: string;
  /** Action type */
  action: AuditAction;
  /** 
   * Function to extract the resource ID from the input.
   * If not provided, will try to extract from input.id or result.id
   */
  getResourceId?: (input: any, result: any) => string | undefined;
  /**
   * Function to extract additional details to log.
   * Can include old/new values for change tracking.
   */
  getDetails?: (input: any, result: any, ctx: any) => Record<string, any>;
  /**
   * Whether to capture the full input as details (be careful with sensitive data)
   */
  captureInput?: boolean;
}

// ==================== MIDDLEWARE FACTORY ====================

/**
 * Creates a tRPC middleware that logs an audit event after successful procedure execution.
 * 
 * @example
 * // Log when a sale is created
 * addSale: protectedProcedure
 *   .use(auditTrail({ resource: "sales", action: "create" }))
 *   .input(...)
 *   .mutation(...)
 * 
 * // Log with custom details
 * deleteSale: protectedProcedure
 *   .use(auditTrail({ 
 *     resource: "sales", 
 *     action: "delete",
 *     getResourceId: (input) => input,
 *     getDetails: (input) => ({ deletedSaleId: input })
 *   }))
 *   .mutation(...)
 */
export function auditTrail(config: AuditConfig) {
  return middleware(async (opts) => {
    const { ctx, next } = opts;
    // rawInput is available in tRPC v11 via opts (type-safe access)
    const rawInput = (opts as any).rawInput;

    // Execute the procedure first
    const result = await next();

    // Log audit event asynchronously (non-blocking)
    try {
      const user = (ctx as any).user;
      const req = (ctx as any).req;

      const resourceId = config.getResourceId 
        ? config.getResourceId(rawInput, (result as any).data)
        : extractResourceId(rawInput, (result as any).data);

      let details: Record<string, any> = {
        action: config.action,
      };

      if (config.getDetails) {
        details = { ...details, ...config.getDetails(rawInput, (result as any).data, ctx) };
      }

      if (config.captureInput && rawInput) {
        // Sanitize sensitive fields before logging
        details.input = sanitizeForAudit(rawInput as Record<string, any>);
      }

      // Fire-and-forget: don't await to avoid slowing down the response
      logAuditEvent({
        storeId: user?.storeId || "unknown",
        userId: user?.userId || "unknown",
        action: `${config.resource}.${config.action}`,
        resource: config.resource,
        resourceId: resourceId || undefined,
        details,
        ipAddress: req?.ip || req?.socket?.remoteAddress || undefined,
        userAgent: req?.headers?.["user-agent"] || undefined,
      }).catch((err) => {
        console.error(`[AuditTrail] Failed to log ${config.resource}.${config.action}:`, err.message);
      });
    } catch (err: any) {
      // Never let audit logging break the procedure
      console.error(`[AuditTrail] Error preparing audit log:`, err.message);
    }

    return result;
  });
}

// ==================== HELPER FUNCTIONS ====================

/**
 * Try to extract a resource ID from input or result
 */
function extractResourceId(input: any, result: any): string | undefined {
  if (!input && !result) return undefined;
  
  // Try input first
  if (typeof input === "string") return input;
  if (input?.id) return String(input.id);
  if (input?.saleId) return String(input.saleId);
  
  // Try result
  if (result?.id) return String(result.id);
  if (result?.saleId) return String(result.saleId);
  
  return undefined;
}

/**
 * Remove sensitive fields from input before logging
 */
function sanitizeForAudit(input: Record<string, any>): Record<string, any> {
  const sensitiveKeys = ["password", "currentPassword", "newPassword", "token", "secret", "apiKey"];
  const sanitized: Record<string, any> = {};
  
  for (const [key, value] of Object.entries(input)) {
    if (sensitiveKeys.includes(key)) {
      sanitized[key] = "[REDACTED]";
    } else if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      sanitized[key] = sanitizeForAudit(value);
    } else {
      sanitized[key] = value;
    }
  }
  
  return sanitized;
}

// ==================== PRE-CONFIGURED AUDIT MIDDLEWARES ====================

/** Audit: Sale created */
export const auditSaleCreate = auditTrail({
  resource: "sales",
  action: "create",
  captureInput: true,
  getDetails: (input, result) => ({
    customerName: input?.customerName,
    totalItems: input?.items?.length || 0,
    totalPriceDinar: input?.items?.reduce((sum: number, i: any) => sum + (i.priceDinar || 0), 0),
  }),
});

/** Audit: Sale updated */
export const auditSaleUpdate = auditTrail({
  resource: "sales",
  action: "update",
  captureInput: true,
  getResourceId: (input) => input?.id,
});

/** Audit: Sale deleted */
export const auditSaleDelete = auditTrail({
  resource: "sales",
  action: "delete",
  getResourceId: (input) => typeof input === "string" ? input : input?.id,
  getDetails: (input) => ({ deletedId: typeof input === "string" ? input : input?.id }),
});

/** Audit: Bulk sales deleted */
export const auditSaleBulkDelete = auditTrail({
  resource: "sales",
  action: "bulk_delete",
  getDetails: (input) => ({ deletedIds: input, count: Array.isArray(input) ? input.length : 0 }),
});

/** Audit: Sale item updated */
export const auditSaleItemUpdate = auditTrail({
  resource: "saleItems",
  action: "update",
  captureInput: true,
  getResourceId: (input) => input?.itemId,
});

/** Audit: Sale item deleted */
export const auditSaleItemDelete = auditTrail({
  resource: "saleItems",
  action: "delete",
  getResourceId: (input) => input?.itemId,
  getDetails: (input) => ({ saleId: input?.saleId, itemId: input?.itemId }),
});

/** Audit: Inventory item created */
export const auditInventoryCreate = auditTrail({
  resource: "inventory",
  action: "create",
  captureInput: true,
  getDetails: (input) => ({
    productName: input?.model || input?.name,
    imei: input?.imei,
    productType: input?.productType,
  }),
});

/** Audit: Inventory item updated */
export const auditInventoryUpdate = auditTrail({
  resource: "inventory",
  action: "update",
  captureInput: true,
  getResourceId: (input) => input?.id,
});

/** Audit: Inventory item deleted */
export const auditInventoryDelete = auditTrail({
  resource: "inventory",
  action: "delete",
  getResourceId: (input) => typeof input === "string" ? input : input?.id,
  getDetails: (input) => ({ deletedId: typeof input === "string" ? input : input?.id }),
});

/** Audit: Inventory status changed */
export const auditInventoryStatusChange = auditTrail({
  resource: "inventory",
  action: "status_change",
  getResourceId: (input) => input?.id || input?.inventoryId,
  getDetails: (input) => ({ newStatus: input?.status, reason: input?.reason }),
});

/** Audit: Supplier purchase created */
export const auditPurchaseCreate = auditTrail({
  resource: "supplierPurchases",
  action: "create",
  captureInput: true,
  getDetails: (input) => ({
    supplierName: input?.supplierName,
    model: input?.model,
    quantity: input?.quantity,
    priceOriginal: input?.priceOriginal,
  }),
});

/** Audit: Supplier purchase deleted */
export const auditPurchaseDelete = auditTrail({
  resource: "supplierPurchases",
  action: "delete",
  getResourceId: (input) => typeof input === "string" ? input : input?.id,
});

/** Audit: Permissions changed */
export const auditPermissionChange = auditTrail({
  resource: "userPermissions",
  action: "permission_change",
  captureInput: true,
  getResourceId: (input) => input?.userId,
  getDetails: (input) => ({ targetUserId: input?.userId, permissions: input?.permissions }),
});

/** Audit: Settings changed */
export const auditSettingsChange = auditTrail({
  resource: "settings",
  action: "settings_change",
  captureInput: true,
});

/** Audit: Backup exported */
export const auditBackupExport = auditTrail({
  resource: "backup",
  action: "export",
  getDetails: () => ({ exportedAt: new Date().toISOString() }),
});

/** Audit: Backup imported */
export const auditBackupImport = auditTrail({
  resource: "backup",
  action: "import",
  getDetails: (input) => ({ clearExisting: input?.clearExisting }),
});
