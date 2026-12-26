import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as path from "node:path";
import { runInNewContext } from "node:vm";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { DESKTOP_COMMANDS, DESKTOP_REQUIRED_CAPABILITIES, DESKTOP_ONLINE_ONLY, installDesktopBridge, inspectDesktopCompatibility, type DesktopAPI, type DesktopSession } from "../client/src/lib/desktopBridge";
import contract from "../electron/contract.cjs";
const source = readFileSync(resolve("electron/main.cjs"), "utf8");
const preload = readFileSync(resolve("electron/preload.cjs"), "utf8");
const base = "https://mustafa.manus.space";
export function desktop() {
  const handlers = new Map<string, (...args: any[]) => any>();
  const events = new Map<string, (...args: any[]) => any>();
  const timers: Array<{ fn: () => void; ms: number; cancelled?: boolean }> = [];
  const windows: any[] = [];
  const files = new Map<string, string>();
  const writes: string[] = [];
  let menu: any[] = [];
  const notifications: any[] = [];
  const save = vi.fn(async () => ({ filePath: "/synthetic/export.json", canceled: false }));
  const dialog = { showMessageBox: vi.fn(async () => ({ response: 1 })), showErrorBox: vi.fn(), showSaveDialog: save, showOpenDialog: vi.fn() };
  const external = vi.fn();
  class Contents extends EventEmitter {
    id = 41;
    url = "";
    mainFrame = { url: "" };
    windowOpen: any;
    printCallback: any;
    send = vi.fn();
    getURL = () => this.url;
    setWindowOpenHandler = (fn: any) => { this.windowOpen = fn; };
    print = vi.fn((_options: any, callback: any) => { this.printCallback = callback; });
  }
  class Window extends EventEmitter {
    webContents = new Contents();
    options: any;
    loadURL = vi.fn((url: string) => {
      this.webContents.url = url;
      this.webContents.mainFrame.url = url;
      return Promise.resolve();
    });
    close = vi.fn();
    show = vi.fn();
    focus = vi.fn();
    reload = vi.fn();
    constructor(options: any) { super(); this.options = options; windows.push(this); }
  }
  const context: any = {
    require(name: string) {
      if (name === "electron") return {
        app: { isPackaged: true, getVersion: () => "2.1.0", getLocale: () => "ar-IQ", getPath: () => "/synthetic", whenReady: () => ({ then: () => undefined }), on: vi.fn() },
        BrowserWindow: Window, Menu: { buildFromTemplate: (value: any) => { menu = value; return value; }, setApplicationMenu: vi.fn() },
        ipcMain: { handle: (key: string, fn: any) => handlers.set(key, fn), on: (key: string, fn: any) => events.set(key, fn) },
        dialog, shell: { openExternal: external }, Notification: class { static isSupported() { return true; } constructor(options: any) { notifications.push(options); } show() {} },
      };
      if (name === "fs") return { existsSync: () => true, mkdirSync: vi.fn(), writeFileSync: (file: string, text: string) => { files.set(file, text); writes.push(file); }, readFileSync: (file: string) => files.get(file) };
      if (name === "path") return path;
      if (name === "./contract.cjs") return contract;
      throw new Error(`Forbidden dependency ${name}`);
    },
    __dirname: resolve("electron"), process: { env: { NODE_ENV: "production" }, platform: "linux" }, URL, Buffer,
    setTimeout(fn: () => void, ms: number) { const timer = { fn, ms }; timers.push(timer); return timer; },
    clearTimeout(timer: any) { if (timer) timer.cancelled = true; },
    console: { log: vi.fn(), error: vi.fn() },
  };
  runInNewContext(source, context);
  context.createWindow();
  const window = windows[0];
  const contents = window.webContents;
  const event = () => ({ sender: contents, senderFrame: contents.mainFrame });
  const loaded = async (url = `${base}/sales`) => {
    contents.url = url; contents.mainFrame.url = url;
    contents.emit("did-start-navigation", {}, url, false, true);
    contents.emit("did-finish-load");
  };
  const ready = (capabilities = [...DESKTOP_REQUIRED_CAPABILITIES, "portable-backup-v1"], bridgeId = "test-lease") => handlers.get("desktop-bridge-ready")!(event(), { protocolVersion: 1, capabilities, webBuildId: "web-20261224", minimumShellVersion: contract.minimumShellVersion, bridgeId });
  const item = (label: string) => menu.flatMap(group => group.submenu ?? []).find(item => item.label === label);
  const fail = (url = `${base}/sales`, main = true, code = -105) => contents.emit("did-fail-load", {}, code, "synthetic", url, main);
  return { context, window, contents, event, loaded, ready, item, fail, handlers, events, timers, files, writes, notifications, dialog, external, windows };
}
const data = { version: "2.0", exportDate: "2026-12-24T09:00:00Z", data: { sales: [{ id: "synthetic-sale", total: 50000 }], inventory: [] } };
export function renderer() {
  let actor: DesktopSession | null = { key: "store-a/user-a/generation-1", ready: true, isStoreAdmin: false, permissions: Object.fromEntries([...Object.values(DESKTOP_COMMANDS).flatMap(item => item.permissions).map(key => [key, true]), ["backupAccess", true]]) };
  const callbacks: Record<string, (value: any) => void> = {};
  const unsubs = { command: vi.fn(), backup: vi.fn(), result: vi.fn() };
  const api: DesktopAPI = {
    isElectron: true,
    getBridgeInfo: vi.fn(async () => ({ shellVersion: "2.1.0", protocolVersion: 1, capabilities: [...DESKTOP_REQUIRED_CAPABILITIES, "portable-backup-v1"] })),
    bridgeReady: vi.fn(async () => true), disposeBridge: vi.fn(async () => true),
    onDesktopCommand: fn => { callbacks.command = fn; return unsubs.command; },
    onRequestBackup: fn => { callbacks.backup = fn; return unsubs.backup; },
    onOperationResult: fn => { callbacks.result = fn; return unsubs.result; },
    sendBackupData: vi.fn(),
  };
  const options = {
    api, webBuildId: "web-20261224", getSession: () => actor, currentHref: () => `${base}/inventory`,
    navigate: vi.fn(), confirmLeave: vi.fn(() => true), exportPortableBackup: vi.fn(async (): Promise<unknown> => data), onCompatibility: vi.fn(), onResult: vi.fn(),
  };
  return { api, options, callbacks, unsubs, setActor: (value: DesktopSession | null) => { actor = value; }, actor: () => actor };
}
export const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
