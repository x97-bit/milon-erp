import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Shared Module Exports
 * 
 * Central barrel file for all shared utilities.
 * Import from "@modules/shared" in domain modules.
 */
export * from "./constants";
export * from "./errors";
export * from "./schemas";
export * from "./queryHelpers";
export * from "./rlsEnforcer";
// validationSchemas has overlapping names with schemas - import directly when needed
// import { enhancedCreateSaleSchema, ... } from "./validationSchemas"
