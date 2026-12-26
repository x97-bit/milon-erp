import { v2ledgerRouter } from "./v2ledgerRouter";
import { v2bankRouter } from "./v2bankRouter";
import { v2preturnRouter } from "./v2preturnRouter";
import { v2freightRouter } from "./v2freightRouter";
import { v2advancesRouter } from "./v2advancesRouter";
import { v2partyRouter } from "./v2partyRouter";
import { v2stockRouter } from "./v2stockRouter";
import { v2Enabled, v2Features } from "./v2Gate";
import { requirePermission } from "./permissionMiddleware";
import { operationRouter } from "./operationRouter";
import { unifiedRouter } from "./unifiedRouter";
import { partyDirectoryRouter } from "./partyDirectory";
import { partyBrowseRouter } from "./partyBrowse";
import { directStatementsRouter } from "./directStatements";
import { partyVouchersRouter } from "./partyVouchers";
import { router, publicProcedure, protectedProcedure } from "./trpc";
import { z } from "zod";

// ============ EXTRACTED DOMAIN ROUTERS ============
import { salesRouter } from "./salesRouter";
import { customerDirectoryRouter } from "./customerDirectoryRouter";
import { customerViewRouter } from "./customerViewRouter";
import { inventoryRouter } from "./inventoryRouter";
import { suppliersListRouter, supplierPurchasesRouter, supplierPaymentsRouter } from "./supplierRouter";
import { customerPurchasesRouter } from "./customerPurchaseRouter";
import { existingStockRouter } from "./existingStockRouter";
import { maintenanceListRouter, externalMaintenanceRouter } from "./maintenanceRouter";
import { returnsRouter, exchangesRouter } from "./returnsRouter";
import { usersRouter, permissionsRouter } from "./usersRouter";
import { trashRouter, backupDataRouter, auditLogRouter } from "./backupRouter";
import { productCategoriesRouter, settingsListRouter, inventoryMovementsRouter, lowStockAlertsRouter } from "./settingsRouter";
import { installmentsInlineRouter } from "./installmentsInlineRouter";

// ============ PREVIOUSLY EXTRACTED ROUTERS ============
import { accessoriesRouter } from "./accessoriesRouter";
import { statementDirectoryRouter } from "./statementDirectory";
import { accountingRouter } from "./accountingRouter";
import { statementActivityRouter } from "./statementActivity";
import { reportsRouter } from "./reportsRouter";
import { superAdminRouter } from "./superAdminRouter";
import { trialRouter } from "./trialRouter";
import { debtRouter } from "./debtRouter";
import { deliveryRouter } from "./deliveryRouter";
import { loyaltyRouter } from "./loyaltyRouter";
import { warrantyRouter } from "./warrantyRouter";
import { publicGameRouter } from "./publicGameRouter";
import { agentRouter } from "./agentRouter";
import { hrRouter } from "./hrRouter";
import { attendanceRouter } from "./attendanceRouter";
import { supportRouter } from "./supportRouter";
import { notificationRouter } from "./notificationRouter";
import { cashRegisterRouter } from "./cashRegisterRouter";
import { maintenancePortalRouter } from "./maintenancePortalRouter";
import { maintenanceEngagementRouter } from "./maintenanceEngagementRouter";
import { maintenanceAnalyticsRouter } from "./maintenanceAnalyticsRouter";
import { maintenanceEnterpriseRouter } from "./maintenanceEnterpriseRouter";
import { renewalRequestsRouter } from "./renewalRequestsRouter";
import { platformDelegationRouter } from "./platformDelegationRouter";
import { businessFreshnessRouter } from "./businessFreshnessRouter";

// ============ APP ROUTER (Aggregator) ============
export const appRouter = router({
  v2Capabilities: protectedProcedure.use(requirePermission('accountingView')).query(({ctx}) =>
    v2Features.filter(name=>v2Enabled(ctx.user.storeId,name))),
  v2ledger: v2ledgerRouter,
  v2bank: v2bankRouter,
  v2preturn: v2preturnRouter,
  v2freight: v2freightRouter,
  v2advances: v2advancesRouter,
  v2party: v2partyRouter,
  v2stock: v2stockRouter,

  // System health check - must remain public for deployment healthcheck probes
  // Returns minimal info only (no version, no timestamp, no internal details)
  system: router({
    health: publicProcedure.query(() => {
      return { status: "ok" };
    }),
  }),

  operations: operationRouter,
  freshness: businessFreshnessRouter,
  // Core business
  sales: salesRouter,
  customerDirectory: customerDirectoryRouter,
  customerView: customerViewRouter,
  inventory: inventoryRouter,
  suppliers: suppliersListRouter,
  supplierPurchases: supplierPurchasesRouter,
  customerPurchases: customerPurchasesRouter,
  existingStock: existingStockRouter,
  supplierPayments: supplierPaymentsRouter,
  returns: returnsRouter,
  exchanges: exchangesRouter,
  maintenance: maintenanceListRouter,
  externalMaintenance: externalMaintenanceRouter,
  maintenancePortal: maintenancePortalRouter,
  maintenanceEngagement: maintenanceEngagementRouter,
  maintenanceAnalytics: maintenanceAnalyticsRouter,
  maintenanceEnterprise: maintenanceEnterpriseRouter,

  // Users & Auth
  users: usersRouter,
  permissions: permissionsRouter,

  // Settings & Categories
  productCategories: productCategoriesRouter,
  settings: settingsListRouter,
  inventoryMovements: inventoryMovementsRouter,
  lowStockAlerts: lowStockAlertsRouter,

  // Backup & Audit
  trash: trashRouter,
  backup: backupDataRouter,
  auditLog: auditLogRouter,

  // Installments
  installments: installmentsInlineRouter,

  // Previously extracted
  accessories: accessoriesRouter,
  accounting: accountingRouter,
  statementDirectory: statementDirectoryRouter,
  unified: unifiedRouter,
  partyDirectory: partyDirectoryRouter,
  partyBrowse: partyBrowseRouter,
  directStatements: directStatementsRouter,
  partyVouchers: partyVouchersRouter,

  statementActivity: statementActivityRouter,
  // Reports hub (/reports): read-only sales/purchases/returns/stock aggregates
  reports: reportsRouter,
  debts: debtRouter,
  delivery: deliveryRouter,
  cashRegister: cashRegisterRouter,
  warranties: warrantyRouter,
  loyalty: loyaltyRouter,
  game: publicGameRouter,

  // HR / Employee Management
  hr: hrRouter,
  attendance: attendanceRouter,

  // Support Tickets
  support: supportRouter,

  // Unified Notifications
  storeNotifications: notificationRouter,

  // Admin
  superAdmin: superAdminRouter,
  trial: trialRouter,
  agent: agentRouter,
  platformDelegation: platformDelegationRouter,
  renewals: renewalRequestsRouter,
});

export type AppRouter = typeof appRouter;
