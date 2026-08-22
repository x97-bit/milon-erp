import { router, publicProcedure } from "./trpc";
import { z } from "zod";

// ============ EXTRACTED DOMAIN ROUTERS ============
import { salesRouter } from "./salesRouter";
import { inventoryRouter } from "./inventoryRouter";
import { suppliersListRouter, supplierPurchasesRouter, supplierPaymentsRouter } from "./supplierRouter";
import { maintenanceListRouter, externalMaintenanceRouter } from "./maintenanceRouter";
import { returnsRouter, exchangesRouter } from "./returnsRouter";
import { usersRouter, permissionsRouter } from "./usersRouter";
import { trashRouter, backupDataRouter, auditLogRouter } from "./backupRouter";
import { productCategoriesRouter, settingsListRouter, inventoryMovementsRouter, lowStockAlertsRouter } from "./settingsRouter";
import { installmentsInlineRouter } from "./installmentsInlineRouter";

// ============ PREVIOUSLY EXTRACTED ROUTERS ============
import { accessoriesRouter } from "./accessoriesRouter";
import { accountingRouter } from "./accountingRouter";
import { superAdminRouter } from "./superAdminRouter";
import { trialRouter } from "./trialRouter";
import { debtRouter } from "./debtRouter";
import { deliveryRouter } from "./deliveryRouter";
import { loyaltyRouter } from "./loyaltyRouter";
import { warrantyRouter } from "./warrantyRouter";
import { publicGameRouter } from "./publicGameRouter";
import { agentRouter } from "./agentRouter";
import { hrRouter } from "./hrRouter";
import { supportRouter } from "./supportRouter";
import { notificationRouter } from "./notificationRouter";
import { cashRegisterRouter } from "./cashRegisterRouter";

// ============ APP ROUTER (Aggregator) ============
export const appRouter = router({
  // System health check - must remain public for deployment healthcheck probes
  // Returns minimal info only (no version, no timestamp, no internal details)
  system: router({
    health: publicProcedure.query(() => {
      return { status: "ok" };
    }),
  }),

  // Core business
  sales: salesRouter,
  inventory: inventoryRouter,
  suppliers: suppliersListRouter,
  supplierPurchases: supplierPurchasesRouter,
  supplierPayments: supplierPaymentsRouter,
  returns: returnsRouter,
  exchanges: exchangesRouter,
  maintenance: maintenanceListRouter,
  externalMaintenance: externalMaintenanceRouter,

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
  debts: debtRouter,
  delivery: deliveryRouter,
  cashRegister: cashRegisterRouter,
  warranties: warrantyRouter,
  loyalty: loyaltyRouter,
  game: publicGameRouter,

  // HR / Employee Management
  hr: hrRouter,

  // Support Tickets
  support: supportRouter,

  // Unified Notifications
  storeNotifications: notificationRouter,

  // Admin
  superAdmin: superAdminRouter,
  trial: trialRouter,
  agent: agentRouter,
});

export type AppRouter = typeof appRouter;
