# Refactoring Progress

## Completed

### Phase 1: Analysis
- Analyzed routers.ts (3777 lines monolith)
- Identified all domain sections: sales, inventory, suppliers, maintenance, auth, settings, trash, permissions, backup, installments, returns, exchanges, categories, movements, alerts, audit
- Existing security: RLS middleware, permission middleware, security middleware (XSS/SQLi detection), rate limiting (IP-based)

### Phase 2: Modular Architecture (DONE)
Created `server/modules/` directory with:

**Shared Layer (`server/modules/shared/`):**
- `constants.ts` - All magic numbers centralized (PAGINATION, RATE_LIMITS, WARRANTY_PERIODS, STRING_LIMITS, SECURITY, CACHE_TTL)
- `errors.ts` - Custom error classes + TRPCError factories (unauthorizedError, forbiddenError, notFoundError, conflictError, rateLimitError, validationError)
- `schemas.ts` - Strict Zod schemas with sanitization transforms (safeString, optionalSafeString, all domain schemas)
- `queryHelpers.ts` - Reusable DB patterns (generateId, getNextInvoiceNumber, softDelete, batchLoadByForeignKey, buildPaginationResponse)
- `rateLimiting.ts` - Enhanced rate limiting with userId+storeId support (createRateLimiter factory, pre-configured limiters)
- `sanitizationMiddleware.ts` - Input sanitization (deepSanitize, stripDangerous)
- `index.ts` - Barrel exports

**Service Layers:**
- `sales/service.ts` - listSales (batch-loaded items), getSaleById, createSale, deleteSale
- `inventory/service.ts` - listInventory, listAvailable, getLowStock, validateImeiUniqueness, createInventoryItem, createBulkInventory
- `auth/service.ts` - login (with rate limiting), getCurrentUser, changePassword
- `suppliers/service.ts` - listSuppliers, getSupplierById, createSupplier, updateSupplier, deleteSupplier
- `maintenance/service.ts` - listMaintenance, listExternalMaintenance, validateStatusTransition, updateMaintenanceStatus
- `installments/service.ts` - listInstallments, getInstallmentById, createInstallment, recordPayment
- `audit/service.ts` - logAuditEvent, queryAuditLogs, getAuditStats, getAuditResources

## In Progress

### Phase 3: Security Hardening
- [x] Input validation via strict Zod schemas with .min/.max/.trim/.transform(sanitize) - DONE in schemas.ts
- [x] Rate limiting by userId+storeId - DONE in rateLimiting.ts
- [x] RLS middleware already exists in infrastructure/rowLevelSecurity.ts
- [ ] Need to wire the new sanitized schemas into the existing router (replace inline z.object() with shared schemas)
- [ ] Need to apply new rate limiters to sensitive endpoints

### Phase 4: Clean Code (DRY)
- [x] Constants extracted - DONE
- [x] Custom error classes - DONE
- [x] Helper functions extracted - DONE
- [ ] Need to add JSDoc to complex functions in routers.ts

### Phase 5: Performance
- [ ] Selective column queries (use .select({...}) instead of .select())
- [ ] Already done: batch loading in sales service (eliminates N+1)

## Key Schema Notes (from drizzle/schema.ts)
- inventory: NO soldAt column, has `status` varchar and `saleId` (sold_to_sale_id)
- sales: has invoiceNumber (unique), warrantyDays, warrantyNotes, discount fields, NO notes column
- saleItems: has userId, storeId, saleId, inventoryId, product details, pricing, purchaseCostDinar
- maintenance: has status, completedAt, NO updatedAt
- users: username/password nullable, has openId, storeId, role, isActive, storeName, logoUrl
- trash: id, userId, storeId, itemType, originalId, itemData, relatedData, deletedAt, deletedBy, expiresAt

## Important: Zero Breaking Changes Rule
- All tRPC procedure names MUST stay the same
- Input/Output schemas MUST remain compatible
- The modular services are additive - they don't replace the existing router yet
- The existing routers.ts continues to work as-is
- Services can be gradually adopted by individual procedures
