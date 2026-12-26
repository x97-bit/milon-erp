import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as path from "node:path";
import { runInNewContext } from "node:vm";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { DESKTOP_COMMANDS, DESKTOP_REQUIRED_CAPABILITIES, DESKTOP_ONLINE_ONLY, installDesktopBridge, inspectDesktopCompatibility, type DesktopAPI, type DesktopSession } from "../client/src/lib/desktopBridge";
import contract from "../electron/contract.cjs";
import { desktop, renderer, tick } from "./rem24desktopHarness";
const source = readFileSync(resolve("electron/main.cjs"), "utf8");
const preload = readFileSync(resolve("electron/preload.cjs"), "utf8");
const base = "https://mustafa.manus.space";
const data = { version: "2.0", exportDate: "2026-12-24T09:00:00Z", data: { sales: [{ id: "synthetic-sale", total: 50000 }], inventory: [] } };

describe("REM24 desktop hosted connection lifecycle (real main source in VM)", () => {
  it("starts disconnected, never marks a local loading document online", () => {
    const d = desktop();
    d.contents.emit("did-finish-load");
    expect(d.handlers.get("is-online")!()).toBe(false);
    expect(d.notifications).toHaveLength(0);
  });
  it("cold failure retries the intended hosted URL, not the data page; rejects another renderer", async () => {
    const d = desktop(); await d.context.loadApp();
    d.fail(base);
    d.contents.emit("did-finish-load");
    expect(d.handlers.get("is-online")!()).toBe(false);
    expect(d.notifications).toHaveLength(0);
    expect(decodeURIComponent(d.contents.url)).toContain("retryConnection()");
    expect(decodeURIComponent(d.contents.url)).not.toContain("location.reload()");
    expect(d.handlers.get("retry-app-connection")!({ sender: {} }).status).toBe("denied");
    await d.handlers.get("retry-app-connection")!(d.event());
    expect(d.window.loadURL).toHaveBeenLastCalledWith(base);
    d.contents.emit("did-finish-load");
    expect(d.handlers.get("is-online")!()).toBe(true);
    expect(d.notifications).toHaveLength(1);
    expect(d.writes).toHaveLength(0);
  });
  it("supports three failure/recovery cycles after initial success without listener loss or write replay", async () => {
    const d = desktop(); await d.loaded();
    for (let i = 0; i < 3; i++) {
      d.fail(); d.contents.emit("did-finish-load");
      expect(d.handlers.get("is-online")!()).toBe(false);
      await d.handlers.get("retry-app-connection")!(d.event());
      expect(d.window.loadURL).toHaveBeenLastCalledWith(`${base}/sales`);
      d.contents.emit("did-finish-load");
      expect(d.handlers.get("is-online")!()).toBe(true);
    }
    expect(d.contents.listenerCount("did-fail-load")).toBe(1);
    expect(d.writes).toEqual([]);
    expect(d.contents.send.mock.calls.flat().join(" ")).not.toContain("mutation");
  });
  it("ignores subframe, abort and obsolete navigation failures", async () => {
    const d = desktop(); await d.loaded(`${base}/inventory`);
    const count = d.window.loadURL.mock.calls.length;
    d.fail(`${base}/inventory`, false); d.fail(`${base}/inventory`, true, -3); d.fail(`${base}/sales`);
    expect(d.window.loadURL).toHaveBeenCalledTimes(count);
    expect(d.handlers.get("is-online")!()).toBe(true);
  });
  it("remembers SPA route for retry and clears capabilities on document navigation", async () => {
    const d = desktop(); await d.loaded(); d.ready();
    d.contents.emit("did-navigate-in-page", {}, `${base}/inventory?filter=a`, true);
    d.fail(`${base}/inventory?filter=a`);
    await d.handlers.get("retry-app-connection")!(d.event());
    expect(d.window.loadURL).toHaveBeenLastCalledWith(`${base}/inventory?filter=a`);
    d.contents.emit("did-start-navigation", {}, `${base}/inventory`, false, true);
    expect(d.context.navigateTo("new-sale").status).toBe("unsupported");
  });
  it("honors beforeunload's veto and preserves the existing document and bridge", async () => {
    const d = desktop(); await d.loaded(); d.ready();
    d.contents.emit("did-start-navigation", {}, `${base}/new-sale`, false, true);
    const event = { preventDefault: vi.fn() };
    d.contents.emit("will-prevent-unload", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(d.handlers.get("is-online")!()).toBe(true);
    expect(d.context.navigateTo("inventory").status).toBe("started");
    expect(d.writes).toEqual([]);
  });
  it("falls back on a rejected loadURL even without an emitted failure event", async () => {
    const d = desktop();
    d.window.loadURL.mockRejectedValueOnce(new Error("synthetic load failure"));
    await d.context.loadApp();
    expect(d.contents.url.startsWith("data:")).toBe(true);
    expect(d.handlers.get("is-online")!()).toBe(false);
  });
});

describe("REM24 desktop controlled printing", () => {
  it("allows only application-owned blank documents without Node/preload; no about:blank OS launch", async () => {
    const d = desktop();
    expect(d.contents.windowOpen({ url: "about:blank" }).action).toBe("deny");
    await d.loaded();
    const blank = d.contents.windowOpen({ url: "about:blank" });
    expect(blank.action).toBe("allow");
    expect(blank.overrideBrowserWindowOptions.webPreferences).toEqual({ nodeIntegration: false, contextIsolation: true, sandbox: true, preload: "" });
    expect(d.external).not.toHaveBeenCalled();
    expect(d.contents.windowOpen({ url: "https://example.invalid/help" }).action).toBe("deny");
    expect(d.external).toHaveBeenCalledWith("https://example.invalid/help");
    d.contents.windowOpen({ url: "file:///synthetic" });
    expect(d.external).toHaveBeenCalledTimes(1);
  });
  it("blocks print-child navigation and recursive popups and enforces a bounded pool", async () => {
    const d = desktop(); await d.loaded();
    const child = () => ({ on: vi.fn(), close: vi.fn(), webContents: Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() }) });
    const first = child(); d.contents.emit("did-create-window", first, { url: "about:blank" });
    const event = { preventDefault: vi.fn() };
    first.webContents.emit("will-navigate", event, "https://example.invalid");
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(first.webContents.setWindowOpenHandler.mock.calls[0][0]({ url: "about:blank" })).toEqual({ action: "deny" });
    d.contents.emit("did-create-window", child(), { url: "about:blank" });
    d.contents.emit("did-create-window", child(), { url: "about:blank" });
    expect(d.contents.windowOpen({ url: "about:blank" }).action).toBe("deny");
    first.on.mock.calls.find((call: any[]) => call[0] === "closed")![1]();
    expect(d.contents.windowOpen({ url: "about:blank" }).action).toBe("allow");
  });
  it.each([[true, undefined, "submitted"], [false, "cancelled", "cancelled"], [false, "Print job canceled", "cancelled"], [false, "printer unavailable", "failed"]])("waits for print callback (%s, %s)", async (ok, error, status) => {
    const d = desktop(); await d.loaded();
    let complete = false;
    const result = d.handlers.get("print-page")!(d.event()).then((r: any) => { complete = true; return r; });
    await Promise.resolve(); expect(complete).toBe(false);
    d.contents.printCallback(ok, error);
    expect((await result).status).toBe(status);
    expect(d.notifications.filter(n => n.title === "طباعة")).toHaveLength(ok ? 1 : 0);
  });
  it("returns failed for a synchronous printer error and denies untrusted IPC", async () => {
    const d = desktop(); await d.loaded();
    d.contents.print.mockImplementation(() => { throw new Error("synthetic printer failure"); });
    expect((await d.handlers.get("print-page")!(d.event())).status).toBe("failed");
    expect(d.handlers.get("print-page")!({ sender: {} })).toBe(false);
  });
});

describe("REM24 desktop menu actions, backup truthfulness and compatibility", () => {
  it("routes every menu command through one renderer contract, never full page load", async () => {
    const d = desktop(); await d.loaded(); d.ready();
    const labels = ["بيع جديد", "لوحة التحكم", "المشتريات", "إدارة المخزون", "الصيانة", "المرتجعات", "الإحصائيات والأرباح", "الإعدادات"];
    const actions = ["new-sale", "dashboard", "purchases", "inventory", "maintenance", "returns", "reports", "settings"];
    d.window.loadURL.mockClear();
    labels.forEach(label => d.item(label).click());
    expect(d.contents.send.mock.calls).toEqual(actions.map(action => ["desktop-command", { action }]));
    expect(d.window.loadURL).not.toHaveBeenCalled();
  });
  it("does not start backup or touch files with no connected consumer; restore is explicitly unsupported", async () => {
    const d = desktop(); await d.loaded();
    expect((await d.context.handleBackup()).status).toBe("unsupported");
    expect(d.dialog.showSaveDialog).not.toHaveBeenCalled();
    expect((await d.context.handleRestore()).status).toBe("unsupported");
    expect(d.dialog.showOpenDialog).not.toHaveBeenCalled();
    expect(d.writes).toEqual([]);
    expect(d.notifications.some(n => /استعادة/.test(n.title))).toBe(false);
  });
  it("announces started rather than success, matches request ID, persists snapshot and verifies file readback once", async () => {
    const d = desktop(); await d.loaded(); d.ready();
    const started = await d.context.handleBackup();
    expect(started).toMatchObject({ status: "started", success: false });
    expect(d.writes).toEqual([]);
    d.events.get("backup-data-ready")!(d.event(), { requestId: "wrong", data });
    expect(d.writes).toEqual([]);
    d.events.get("backup-data-ready")!(d.event(), { requestId: started.requestId, data });
    expect(JSON.parse(d.files.get("/synthetic/export.json")!)).toEqual(data);
    expect(d.contents.send).toHaveBeenLastCalledWith("desktop-operation-result", expect.objectContaining({ requestId: started.requestId, status: "completed", verified: "file-readback", format: "portable-operational-export" }));
    d.events.get("backup-data-ready")!(d.event(), { requestId: started.requestId, data });
    expect(d.writes).toHaveLength(1);
  });
  it("rejects concurrent backups, missing payload, timeout and late response without false success", async () => {
    const d = desktop(); await d.loaded(); d.ready();
    const started = await d.context.handleBackup();
    expect((await d.context.handleBackup()).status).toBe("busy");
    const timer = d.timers.find(t => t.ms === 60000)!; timer.fn();
    d.events.get("backup-data-ready")!(d.event(), { requestId: started.requestId, data });
    expect(d.writes).toEqual([]);
    expect(d.dialog.showErrorBox).toHaveBeenCalled();
    const next = await d.context.handleBackup();
    d.events.get("backup-data-ready")!(d.event(), { requestId: next.requestId, data: {} });
    expect(d.writes).toEqual([]);
    expect(d.notifications.filter(n => n.title === "تصدير محمول")).toHaveLength(0);
  });
  it("backup cancellation, renderer error, and reload fail explicitly without stale write", async () => {
    const d = desktop(); await d.loaded(); d.ready();
    d.dialog.showSaveDialog.mockResolvedValueOnce({ filePath: "", canceled: true });
    expect((await d.context.handleBackup()).status).toBe("cancelled");
    const started = await d.context.handleBackup();
    d.events.get("backup-data-ready")!(d.event(), { requestId: started.requestId, error: "denied" });
    expect(d.writes).toEqual([]);
    const reload = await d.context.handleBackup();
    d.contents.emit("did-start-navigation", {}, `${base}/sales`, false, true);
    d.events.get("backup-data-ready")!(d.event(), { requestId: reload.requestId, data });
    expect(d.writes).toEqual([]);
  });
  it("rejects oversized data before writing and fails verification if readback differs", async () => {
    const d = desktop(); await d.loaded(); d.ready();
    const started = await d.context.handleBackup();
    d.events.get("backup-data-ready")!(d.event(), { requestId: started.requestId, data: { ...data, data: { large: "x".repeat(10 * 1024 * 1024) } } });
    expect(d.writes).toEqual([]);
    const second = await d.context.handleBackup();
    // The writer's own filesystem result is never treated as verification.
    const originalGet = d.files.get.bind(d.files);
    d.files.get = () => "synthetic readback mismatch";
    d.events.get("backup-data-ready")!(d.event(), { requestId: second.requestId, data });
    expect(d.contents.send).toHaveBeenLastCalledWith("desktop-operation-result", expect.objectContaining({ status: "failed" }));
    expect(d.notifications.filter(n => n.title === "تصدير محمول")).toHaveLength(0);
    d.files.get = originalGet;
  });
  it("reports a bad extension and dialog error without silently waiting", async () => {
    const d = desktop(); await d.loaded(); d.ready();
    d.dialog.showSaveDialog.mockResolvedValueOnce({ filePath: "/synthetic/export.txt", canceled: false });
    expect((await d.context.handleBackup()).status).toBe("failed");
    d.dialog.showSaveDialog.mockRejectedValueOnce(new Error("synthetic dialog failure"));
    expect((await d.context.handleBackup()).status).toBe("failed");
    expect(d.writes).toEqual([]);
  });
  it("advertises honest version, web build, online-only disabled capabilities and manual unverified update mode", async () => {
    const d = desktop(); await d.loaded(); d.ready();
    expect(d.handlers.get("get-desktop-bridge-info")!(d.event())).toMatchObject({ shellVersion: "2.1.0", protocolVersion: 1, webBuildId: "web-20261224", offlinePosting: false, fullRestore: false, onlineOnly: true, update: { mode: "manual", providerConfigured: false, verifiedLatest: false } });
    expect(d.handlers.get("desktop-bridge-ready")!(d.event(), { protocolVersion: 2, capabilities: [] })).toBe(false);
    expect(d.handlers.get("get-desktop-bridge-info")!({ sender: {} })).toBeNull();
    expect(d.handlers.get("get-desktop-bridge-info")!({ sender: d.contents, senderFrame: { url: `${base}/nested` } })).toBeNull();
  });
});

const request = { requestId: "test-1", protocolVersion: 1, format: "portable-operational-export" };

describe("REM24 renderer bridge: guarded routes, scope and old-shell fallback", () => {
  it("does nothing in a normal browser and reports web rather than upgrade failure", async () => {
    const r = renderer(); r.api.isElectron = false;
    const bridge = installDesktopBridge(r.options);
    expect((await bridge.ready).status).toBe("web");
    expect(r.api.bridgeReady).not.toHaveBeenCalled();
    expect(r.options.exportPortableBackup).not.toHaveBeenCalled(); bridge.dispose();
  });
  it.each([null, {}, { protocolVersion: 0, capabilities: [] }, { protocolVersion: 1, capabilities: ["navigation-v1"] }, { protocolVersion: 2, capabilities: DESKTOP_REQUIRED_CAPABILITIES }])("requires upgrade for an incompatible/old bridge %j", async info => {
    const r = renderer(); r.api.getBridgeInfo = async () => info;
    const bridge = installDesktopBridge(r.options);
    expect((await bridge.ready).status).toBe("upgrade-required");
    expect(r.api.bridgeReady).not.toHaveBeenCalled();
    expect(r.callbacks.command).toBeUndefined(); bridge.dispose();
  });
  it("handles a legacy no-handler rejection or missing preload methods with no unsafe fallback", async () => {
    const r = renderer(); r.api.getBridgeInfo = async () => { throw new Error("No handler"); };
    expect((await installDesktopBridge(r.options).ready).status).toBe("upgrade-required");
    const r2 = renderer(); delete r2.api.onDesktopCommand;
    expect((await installDesktopBridge(r2.options).ready).status).toBe("upgrade-required");
  });
  it("opens every current path once through the router and describes the actual returns entry", async () => {
    const r = renderer(); const bridge = installDesktopBridge(r.options); await bridge.ready;
    Object.keys(DESKTOP_COMMANDS).forEach(action => r.callbacks.command({ action }));
    expect(r.options.navigate.mock.calls).toEqual(Object.values(DESKTOP_COMMANDS).map(command => [command.path]));
    expect(r.options.onResult).toHaveBeenCalledWith({ operation: "returns", status: "select-invoice-for-return" });
    expect(DESKTOP_COMMANDS.dashboard.path).toBe("/dashboard");
    expect(DESKTOP_COMMANDS.returns.path).toBe("/sales"); bridge.dispose();
  });
  it("denies missing permissions and offline/unverified sessions, respects draft guard and ignores invented actions", async () => {
    const r = renderer(); const bridge = installDesktopBridge(r.options); await bridge.ready;
    r.options.confirmLeave.mockReturnValue(false);
    r.callbacks.command({ action: "new-sale" });
    expect(r.options.navigate).not.toHaveBeenCalled();
    r.options.confirmLeave.mockReturnValue(true);
    r.setActor({ ...r.actor()!, permissions: {} });
    r.callbacks.command({ action: "new-sale" });
    r.callbacks.command({ action: "constructor" }); r.callbacks.command({ action: "/returns" });
    expect(r.options.navigate).not.toHaveBeenCalled();
    r.setActor({ ...r.actor()!, ready: false });
    r.callbacks.command({ action: "dashboard" }); expect(r.options.navigate).not.toHaveBeenCalled(); bridge.dispose();
  });
  it("refuses navigation if actor changed while draft confirmation was open", async () => {
    const r = renderer(); const bridge = installDesktopBridge(r.options); await bridge.ready;
    r.options.confirmLeave.mockImplementation(() => { r.setActor({ ...r.actor()!, key: "store-b/user-b/generation-2" }); return true; });
    r.callbacks.command({ action: "new-sale" }); expect(r.options.navigate).not.toHaveBeenCalled(); bridge.dispose();
  });
  it("rechecks permission changes during confirmation and disposes idempotently", async () => {
    const r = renderer(); const bridge = installDesktopBridge(r.options); await bridge.ready;
    r.options.confirmLeave.mockImplementation(() => { r.setActor({ ...r.actor()!, permissions: {} }); return true; });
    r.callbacks.command({ action: "new-sale" }); expect(r.options.navigate).not.toHaveBeenCalled();
    bridge.dispose(); bridge.dispose(); expect(r.api.disposeBridge).toHaveBeenCalledOnce();
  });
  it("exports only a permission-authorized server snapshot, not local offline state, then waits for file result", async () => {
    const r = renderer(); const bridge = installDesktopBridge(r.options); await bridge.ready;
    r.callbacks.backup(request); await tick();
    expect(r.options.exportPortableBackup).toHaveBeenCalledOnce();
    expect(r.api.sendBackupData).toHaveBeenCalledWith({ requestId: "test-1", data });
    expect(r.options.onResult).toHaveBeenCalledWith({ operation: "portable-backup", requestId: "test-1", status: "verifying-file" });
    expect(r.options.onResult.mock.calls.some(([value]) => value.status === "completed")).toBe(false);
    r.callbacks.result({ operation: "portable-backup", requestId: "test-1", status: "completed", verified: "file-readback" });
    expect(r.options.onResult).toHaveBeenLastCalledWith(expect.objectContaining({ status: "completed" }));
    r.callbacks.backup(request); await tick(); expect(r.options.exportPortableBackup).toHaveBeenCalledOnce(); bridge.dispose();
  });
  it("denies backup without permission and never starts a server import", async () => {
    const r = renderer(); r.setActor({ ...r.actor()!, permissions: {} });
    const bridge = installDesktopBridge(r.options); await bridge.ready;
    r.callbacks.backup(request); await tick();
    expect(r.options.exportPortableBackup).not.toHaveBeenCalled();
    expect(r.api.sendBackupData).toHaveBeenCalledWith({ requestId: "test-1", error: "PORTABLE_BACKUP_UNAVAILABLE_OR_DENIED" });
    expect(DESKTOP_ONLINE_ONLY).toEqual({ offlinePosting: false, automaticMutationReplay: false, fullRestore: false }); bridge.dispose();
  });
  it.each(["session", "permission", "timeout", "dispose"])("does not leak a late export after %s change", async change => {
    const r = renderer(); let resolveExport!: (value: unknown) => void;
    r.options.exportPortableBackup.mockImplementation(() => new Promise(resolve => { resolveExport = resolve; }));
    const bridge = installDesktopBridge(r.options); await bridge.ready;
    r.callbacks.backup(request);
    if (change === "session") r.setActor({ ...r.actor()!, key: "store-b/user-b/new" });
    if (change === "permission") r.setActor({ ...r.actor()!, permissions: {} });
    if (change === "timeout") r.callbacks.result({ operation: "portable-backup", requestId: "test-1", status: "failed" });
    if (change === "dispose") bridge.dispose();
    resolveExport(data); await tick();
    expect((r.api.sendBackupData as any).mock.calls.some(([value]: any[]) => value.data)).toBe(false); bridge.dispose();
  });
  it("handles export failure and invalid response with failure rather than success", async () => {
    const r = renderer(); const bridge = installDesktopBridge(r.options); await bridge.ready;
    r.options.exportPortableBackup.mockResolvedValueOnce({});
    r.callbacks.backup(request); await tick();
    expect(r.api.sendBackupData).toHaveBeenCalledWith({ requestId: "test-1", error: "PORTABLE_EXPORT_FAILED" });
    r.options.exportPortableBackup.mockRejectedValueOnce(new Error("synthetic"));
    r.callbacks.backup({ ...request, requestId: "test-2" }); await tick();
    expect(r.api.sendBackupData).toHaveBeenCalledWith({ requestId: "test-2", error: "PORTABLE_EXPORT_FAILED" }); bridge.dispose();
  });
  it("withdraws all subscriptions on dispose and does not execute stale menu callbacks", async () => {
    const r = renderer(); const bridge = installDesktopBridge(r.options); await bridge.ready;
    bridge.dispose();
    Object.values(r.unsubs).forEach(unsub => expect(unsub).toHaveBeenCalledOnce());
    r.callbacks.command({ action: "new-sale" }); expect(r.options.navigate).not.toHaveBeenCalled();
    expect(r.api.disposeBridge).toHaveBeenCalledOnce();
  });
  it("rejects failed registration and sanitizes invalid release metadata without claiming latest", async () => {
    const r = renderer(); r.api.bridgeReady = vi.fn(async () => false);
    expect((await installDesktopBridge(r.options).ready).status).toBe("upgrade-required");
    expect(r.unsubs.command).toHaveBeenCalledOnce();
    expect(inspectDesktopCompatibility({ shellVersion: "<img>", protocolVersion: 1, capabilities: DESKTOP_REQUIRED_CAPABILITIES }, "<script>")).toMatchObject({ shellVersion: null, webBuildId: null, verifiedLatest: false, updateMode: "manual" });
  });
});

describe("REM24 preload subscription ownership", () => {
  it("keeps version/print/backup callers and returns scoped unsubscribe instead of duplicate listeners", () => {
    const ipc = Object.assign(new EventEmitter(), { invoke: vi.fn(), send: vi.fn(), removeAllListeners: vi.fn() });
    let api: any;
    runInNewContext(preload, { require: () => ({ contextBridge: { exposeInMainWorld: (_name: string, value: unknown) => { api = value; } }, ipcRenderer: ipc }), process: { platform: "linux" }, console: { log: vi.fn() } });
    const first = vi.fn(); const second = vi.fn();
    const remove = api.onDesktopCommand(first); api.onDesktopCommand(second);
    ipc.emit("desktop-command", {}, { action: "new-sale" });
    expect(first).toHaveBeenCalledOnce(); expect(second).toHaveBeenCalledOnce();
    remove(); ipc.emit("desktop-command", {}, { action: "inventory" });
    expect(first).toHaveBeenCalledOnce(); expect(second).toHaveBeenCalledTimes(2);
    api.removeAllListeners("arbitrary-channel"); expect(ipc.removeAllListeners).not.toHaveBeenCalled();
    api.print(); expect(ipc.invoke).toHaveBeenCalledWith("print-page");
    api.sendBackupData({ requestId: "x", data }); expect(ipc.send).toHaveBeenCalledWith("backup-data-ready", { requestId: "x", data });
  });
});
