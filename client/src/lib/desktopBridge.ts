import { confirmWorkspaceLeave } from "./navigationLeaveGuard";
import contract from "../../../electron/contract.cjs";

/** The renderer owns routes and permissions; the installed shell sends action IDs only. */
export const DESKTOP_COMMANDS = {
  "new-sale": { path: "/new-sale", permissions: ["salesAdd"] },
  dashboard: { path: "/dashboard", permissions: [] },
  purchases: { path: "/purchases", permissions: ["purchasesView"] },
  inventory: { path: "/inventory", permissions: ["inventoryView"] },
  maintenance: { path: "/maintenance", permissions: ["maintenanceView"] },
  returns: { path: "/sales", permissions: ["salesView", "returnsManage", "salesEdit"] },
  reports: { path: "/reports", permissions: ["reportsView"] },
  settings: { path: "/settings", permissions: ["settingsAccess"] },
} as const;
export const DESKTOP_PROTOCOL_VERSION = contract.protocolVersion;
export const DESKTOP_REQUIRED_CAPABILITIES = contract.requiredCapabilities;
export const DESKTOP_MINIMUM_SHELL_VERSION = contract.minimumShellVersion;
export const DESKTOP_ONLINE_ONLY = Object.freeze({ offlinePosting: false, automaticMutationReplay: false, fullRestore: false });
export type DesktopCompatibility = {
  status: "web" | "compatible" | "upgrade-required";
  shellVersion: string | null;
  webBuildId: string | null;
  protocolVersion: number | null;
  missingCapabilities: string[];
  reason?: "protocol" | "capabilities" | "shell-version" | "web-build";
  minimumShellVersion?: string;
  updateMode: "manual";
  verifiedLatest: false;
};
export type DesktopResult = { operation: string; status: string; requestId?: string; error?: string; verified?: string };
export interface DesktopAPI {
  isElectron?: boolean;
  getVersion?: () => Promise<unknown>;
  getBridgeInfo?: () => Promise<unknown>;
  bridgeReady?: (info: { protocolVersion: number; capabilities: string[]; webBuildId: string | null; bridgeId: string; minimumShellVersion: string }) => Promise<boolean>;
  disposeBridge?: (bridgeId: string) => Promise<unknown>;
  onDesktopCommand?: (callback: (payload: unknown) => void) => (() => void);
  onRequestBackup?: (callback: (payload: unknown) => void) => (() => void);
  onOperationResult?: (callback: (payload: DesktopResult) => void) => (() => void);
  sendBackupData?: (payload: { requestId: string; data?: unknown; error?: string }) => void;
  onRestoreBackup?: (callback: (payload: unknown) => void) => (() => void);
  sendRestoreResult?: (payload: { requestId: string; receipt?: unknown; reconciliation?: unknown; error?: string }) => void;
}
export interface DesktopSession {
  /** Must include storeId + userId + session/access generation, never a credential. */
  key: string;
  /** Explicit current tenant required for independent recovery adapters. */
  storeId?: string;
  /** True only after StoreAccessBoundary's current identity/subscription/permission checks. */
  ready: boolean;
  isStoreAdmin: boolean;
  permissions: Readonly<Record<string, boolean | undefined>>;
}
export interface DesktopBridgeOptions {
  api?: DesktopAPI;
  webBuildId?: string | null;
  getSession: () => DesktopSession | null;
  currentHref: () => string;
  navigate: (path: string) => void;
  confirmLeave?: (from: string, to: string) => boolean;
  /** Exactly backup.export.query(undefined): a partial portable export, NOT full recovery. */
  exportPortableBackup?: () => Promise<unknown>;
  /** No portable import fallback. An authorized server adapter must allocate an
   * independent empty DB and reconcile it through fresh connections after COMMIT. */
  recovery?: {
    prepare: (request: { requestId: string; archive: unknown }) => Promise<unknown>;
    recover: (request: { requestId: string; archive: unknown; target: unknown }) => Promise<unknown>;
    reconcile: (request: { requestId: string; receipt: unknown; archive: unknown }) => Promise<unknown>;
  };
  onCompatibility: (compatibility: DesktopCompatibility) => void;
  /** Localized UI owns copy; do not expose raw transport errors to users. */
  onResult: (result: DesktopResult) => void;
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function metadata(value: unknown): string | null {
  return contract.metadata(value);
}
export function inspectDesktopCompatibility(info: unknown, webBuildId?: string | null): DesktopCompatibility {
  const item = object(info) ? info : {};
  const caps = Array.isArray(item.capabilities) ? item.capabilities : [];
  const missingCapabilities: string[] = DESKTOP_REQUIRED_CAPABILITIES.filter(cap => !caps.includes(cap));
  const shellVersion = metadata(item.shellVersion), build = metadata(webBuildId);
  const minimum = metadata(item.minimumShellVersion) ?? DESKTOP_MINIMUM_SHELL_VERSION;
  const reason = item.protocolVersion !== DESKTOP_PROTOCOL_VERSION ? "protocol" :
    !contract.versionAtLeast(shellVersion, DESKTOP_MINIMUM_SHELL_VERSION) || !contract.versionAtLeast(shellVersion, minimum) ? "shell-version" :
    !build ? "web-build" : missingCapabilities.length ? "capabilities" : undefined;
  return {
    status: reason ? "upgrade-required" : "compatible", reason, minimumShellVersion: minimum,
    shellVersion, webBuildId: build,
    protocolVersion: typeof item.protocolVersion === "number" ? item.protocolVersion : null,
    missingCapabilities, updateMode: "manual", verifiedLatest: false,
  };
}
export function desktopAPI(win: Window = window): DesktopAPI | undefined {
  return (win as Window & { electronAPI?: DesktopAPI }).electronAPI;
}
let bridgeSequence = 0;

/** Mount ONCE in the authenticated store shell; dispose on unmount. No mutations, outbox or timers replay writes. */
export function installDesktopBridge(options: DesktopBridgeOptions): { ready: Promise<DesktopCompatibility>; dispose: () => void } {
  const api = options.api ?? (typeof window === "undefined" ? undefined : desktopAPI());
  const bridgeId = globalThis.crypto?.randomUUID?.() ?? `desktop-${Date.now()}-${++bridgeSequence}`;
  let disposed = false;
  let compatible = false;
  let registered = false;
  const cleanup: Array<() => void> = [];
  const activeBackupIds = new Set<string>();
  const handledBackupIds = new Set<string>();
  const activeRestoreIds = new Set<string>();
  const session = () => {
    const value = options.getSession();
    return value?.ready && value.key ? value : null;
  };
  const result = (value: DesktopResult) => { if (!disposed) options.onResult(value); };
  const navigate = (payload: unknown) => {
    if (disposed || !compatible || !object(payload) || typeof payload.action !== "string") return;
    const command = Object.prototype.hasOwnProperty.call(DESKTOP_COMMANDS, payload.action)
      ? DESKTOP_COMMANDS[payload.action as keyof typeof DESKTOP_COMMANDS] : null;
    if (!command) return;
    const actor = session();
    if (!actor || (!actor.isStoreAdmin && command.permissions.some(permission => actor.permissions[permission] !== true))) {
      result({ operation: payload.action, status: "denied" }); return;
    }
    const from = options.currentHref();
    const to = new URL(command.path, from).href;
    if (!(options.confirmLeave ?? confirmWorkspaceLeave)(from, to)) {
      result({ operation: payload.action, status: "cancelled" }); return;
    }
    // Confirmation may synchronously change the session; never carry permission across it.
    const current = session();
    if (!current || current.key !== actor.key || (!current.isStoreAdmin && command.permissions.some(permission => current.permissions[permission] !== true))) {
      result({ operation: payload.action, status: "denied" }); return;
    }
    options.navigate(command.path);
    result({ operation: payload.action, status: payload.action === "returns" ? "select-invoice-for-return" : "navigated" });
  };
  const backup = async (payload: unknown) => {
    if (disposed || !compatible || !object(payload) || typeof payload.requestId !== "string" || payload.requestId.length > 128 || payload.protocolVersion !== 1 || payload.format !== "portable-operational-export") return;
    const requestId = payload.requestId;
    if (handledBackupIds.has(requestId)) return;
    handledBackupIds.add(requestId);
    // Main expires IDs at 60s and generates unique ones; bound renderer memory.
    if (handledBackupIds.size > 128) handledBackupIds.delete(handledBackupIds.values().next().value!);
    const actor = session();
    if (!actor || (!actor.isStoreAdmin && actor.permissions.backupAccess !== true) || !options.exportPortableBackup) {
      api?.sendBackupData?.({ requestId, error: "PORTABLE_BACKUP_UNAVAILABLE_OR_DENIED" });
      result({ operation: "portable-backup", requestId, status: "denied" }); return;
    }
    activeBackupIds.add(requestId);
    try {
      const data = await options.exportPortableBackup();
      const current = session();
      if (disposed || !activeBackupIds.has(requestId)) return;
      if (!current || current.key !== actor.key || (!current.isStoreAdmin && current.permissions.backupAccess !== true)) {
        api?.sendBackupData?.({ requestId, error: "SESSION_CHANGED_OR_ACCESS_REVOKED" }); return;
      }
      if (!object(data) || !metadata(data.version) || !object(data.data) || typeof data.exportDate !== "string") throw new Error("INVALID_PORTABLE_EXPORT");
      api?.sendBackupData?.({ requestId, data });
      result({ operation: "portable-backup", requestId, status: "verifying-file" });
    } catch {
      if (!disposed && activeBackupIds.has(requestId)) api?.sendBackupData?.({ requestId, error: "PORTABLE_EXPORT_FAILED" });
    } finally { activeBackupIds.delete(requestId); }
  };
  const restore = async (payload: unknown) => {
    if (disposed || !compatible || !object(payload) || !metadata(payload.requestId) || payload.protocolVersion !== DESKTOP_PROTOCOL_VERSION ||
        payload.format !== "xm-independent-recovery" || !contract.validRecoveryArchive(payload.archive)) return;
    const requestId = payload.requestId as string;
    if (handledBackupIds.has(`restore:${requestId}`)) return;
    handledBackupIds.add(`restore:${requestId}`);
    if (handledBackupIds.size > 128) handledBackupIds.delete(handledBackupIds.values().next().value!);
    const actor = session();
    if (!actor?.isStoreAdmin || !metadata(actor.storeId) || !object(payload.archive) ||
        actor.storeId !== payload.archive.sourceStoreId || !options.recovery) {
      api?.sendRestoreResult?.({ requestId, error: "INDEPENDENT_RESTORE_UNAVAILABLE_OR_DENIED" });
      result({ operation: "independent-restore", requestId, status: "denied" }); return;
    }
    activeRestoreIds.add(requestId);
    const authorized = () => {
      const current = session();
      return !disposed && activeRestoreIds.has(requestId) && current?.isStoreAdmin && current.key === actor.key && current.storeId === actor.storeId;
    };
    let submitted = false;
    try {
      const target = await options.recovery.prepare({ requestId, archive: payload.archive });
      if (!authorized()) throw new Error("SESSION_CHANGED");
      if (!contract.validRecoveryTarget(target, payload.archive)) throw new Error("NON_INDEPENDENT_TARGET");
      submitted = true;
      const receipt = await options.recovery.recover({ requestId, archive: payload.archive, target });
      if (!authorized()) throw new Error("SESSION_CHANGED");
      if (!contract.validRecoveryReceipt(receipt, requestId, payload.archive) || !object(receipt) || !object(target) ||
          receipt.destinationDatabaseId !== target.databaseId || receipt.targetReservationId !== target.reservationId) throw new Error("INVALID_RECOVERY_RECEIPT");
      result({ operation: "independent-restore", requestId, status: "reconciling" });
      const reconciliation = await options.recovery.reconcile({ requestId, receipt, archive: payload.archive });
      if (!authorized()) throw new Error("SESSION_CHANGED");
      if (!contract.validReconciliation(reconciliation, receipt)) throw new Error("INDEPENDENT_RECONCILIATION_REQUIRED");
      api?.sendRestoreResult?.({ requestId, receipt, reconciliation });
      // Only native main's matched acceptance can produce a completed result.
    } catch {
      if (!disposed && activeRestoreIds.has(requestId)) {
        api?.sendRestoreResult?.({ requestId, error: submitted ? "RECOVERY_UNCONFIRMED" : "RECOVERY_NOT_STARTED" });
        result({ operation: "independent-restore", requestId, status: submitted ? "unconfirmed" : "failed" });
      }
    } finally { activeRestoreIds.delete(requestId); }
  };
  const ready = (async (): Promise<DesktopCompatibility> => {
    if (!api?.isElectron) {
      const web: DesktopCompatibility = { status: "web", shellVersion: null, webBuildId: metadata(options.webBuildId), protocolVersion: null, missingCapabilities: [], updateMode: "manual", verifiedLatest: false };
      if (!disposed) options.onCompatibility(web);
      return web;
    }
    let info: unknown = null;
    try { info = await api.getBridgeInfo?.(); } catch { /* Legacy shell has no handler. */ }
    let state = inspectDesktopCompatibility(info, options.webBuildId);
    const methodsPresent = api.onDesktopCommand && api.onRequestBackup && api.onOperationResult && api.sendBackupData && api.bridgeReady;
    if (state.status === "compatible" && !methodsPresent) state = { ...state, status: "upgrade-required", missingCapabilities: [...state.missingCapabilities, "preload-consumer-v1"] };
    if (disposed) return state;
    if (state.status === "compatible") {
      cleanup.push(api.onDesktopCommand!(navigate), api.onRequestBackup!(payload => { void backup(payload); }), api.onOperationResult!(value => {
        if (value.requestId && value.operation === "portable-backup" && ["failed", "cancelled", "completed"].includes(value.status)) activeBackupIds.delete(value.requestId);
        if (value.requestId && value.operation === "independent-restore" && ["failed", "cancelled", "completed", "unconfirmed"].includes(value.status)) activeRestoreIds.delete(value.requestId);
        result(value);
      }));
      if (options.recovery && api.onRestoreBackup && api.sendRestoreResult) cleanup.push(api.onRestoreBackup(payload => { void restore(payload); }));
      try {
        const capabilities = [...DESKTOP_REQUIRED_CAPABILITIES] as string[];
        if (options.exportPortableBackup && object(info) && Array.isArray(info.capabilities) && info.capabilities.includes("portable-backup-v1")) capabilities.push("portable-backup-v1");
        if (options.recovery && api.onRestoreBackup && api.sendRestoreResult && object(info) && Array.isArray(info.capabilities) && info.capabilities.includes("independent-restore-v1")) capabilities.push("independent-restore-v1");
        if (!await api.bridgeReady!({ protocolVersion: DESKTOP_PROTOCOL_VERSION, capabilities, webBuildId: state.webBuildId, bridgeId, minimumShellVersion: DESKTOP_MINIMUM_SHELL_VERSION })) throw new Error("BRIDGE_REJECTED");
        registered = true;
        if (disposed) {
          await api.disposeBridge?.(bridgeId);
          registered = false;
          return state;
        }
        compatible = true;
      } catch {
        compatible = false;
        cleanup.splice(0).forEach(fn => fn());
        state = { ...state, status: "upgrade-required" };
      }
    }
    if (!disposed) options.onCompatibility(state);
    return state;
  })();
  return { ready, dispose: () => {
    if (disposed) return;
    disposed = true;
    compatible = false;
    activeBackupIds.clear();
    activeRestoreIds.clear();
    cleanup.splice(0).forEach(fn => fn());
    if (registered) void api?.disposeBridge?.(bridgeId).catch(() => undefined);
  } };
}
