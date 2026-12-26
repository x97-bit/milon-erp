/** Unreachable Phase-2 prototypes, retained for history only.
 * Live registration: server/index.ts -> server/routers.ts -> server/salesRouter.ts.
 * No opt-in switch: reconnecting this tree requires a reviewed migration to the
 * live contracts, not accidentally importing obsolete financial rules.
 * This leaf fails BEFORE legacy database/security dependencies are evaluated.
 */
throw new Error("XM_RETIRED_MODULE: server/modules is historical; use the registered live router/service");
export {};
