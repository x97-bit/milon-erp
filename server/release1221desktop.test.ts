import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as path from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import contract from "../electron/contract.cjs";

const mainSource = readFileSync(resolve(process.cwd(), "electron/main.cjs"), "utf8");
const preloadSource = readFileSync(resolve(process.cwd(), "electron/preload.cjs"), "utf8");

/** Execute the real main module with no Electron, filesystem writes, timers or network. */
function desktop(version: unknown = "2.7.4-rc.1+desktop", locale = "ar-IQ") {
  const handlers = new Map<string, (...args: any[]) => unknown>();
  let menu: any[] = [];
  const loadURL = vi.fn();
  const showMessageBox = vi.fn();
  const getVersion = vi.fn(() => version);
  const getLocale = vi.fn(() => locale);
  const fs = {
    existsSync: vi.fn(() => true),
    mkdirSync: vi.fn(),
    readFileSync: vi.fn(() => { throw new Error("Unexpected filesystem read"); }),
    writeFileSync: vi.fn(() => { throw new Error("Unexpected filesystem write"); }),
  };
  class BrowserWindow {
    webContents = { setWindowOpenHandler: vi.fn(), send: vi.fn() };
    loadURL = loadURL;
    once = vi.fn();
    on = vi.fn();
  }
  const electron = {
    app: {
      isPackaged: true,
      getVersion,
      getLocale,
      getPath: vi.fn(() => "/isolated-desktop-data"),
      whenReady: vi.fn(() => ({ then: vi.fn() })),
      on: vi.fn(),
    },
    BrowserWindow,
    Menu: {
      buildFromTemplate: vi.fn((template: any[]) => { menu = template; return template; }),
      setApplicationMenu: vi.fn(),
    },
    ipcMain: {
      handle: vi.fn((name: string, handler: (...args: any[]) => unknown) => handlers.set(name, handler)),
      on: vi.fn(),
    },
    dialog: { showMessageBox },
  };
  const requestedModules: string[] = [];
  const context: any = {
    require(name: string) {
      requestedModules.push(name);
      if (name === "electron") return electron;
      if (name === "path") return path;
      if (name === "fs") return fs;
      if (name === "./contract.cjs") return contract;
      throw new Error(`Unexpected module (including network): ${name}`);
    },
    __dirname: resolve(process.cwd(), "electron"),
    process: { env: { NODE_ENV: "production" }, platform: "linux" },
    setTimeout: vi.fn(),
    console: { log: vi.fn(), error: vi.fn() },
    URL,
    Buffer,
  };
  runInNewContext(mainSource, context);
  return {
    context, handlers, loadURL, showMessageBox, getVersion, getLocale, fs, requestedModules,
    get menu() { return menu; },
  };
}

function menuItem(instance: ReturnType<typeof desktop>, label: string) {
  instance.context.createWindow();
  const item = instance.menu.flatMap(group => group.submenu ?? []).find(item => item.label === label);
  expect(item).toBeDefined();
  return item;
}

describe("release 1221 desktop version truthfulness", () => {
  it("uses the installed runtime version consistently in loading, offline, About and existing IPC", () => {
    const instance = desktop("2.7.4-rc.1+desktop");
    expect(instance.context.getLoadingHTML()).toContain("إصدار تطبيق سطح المكتب المثبت: 2.7.4-rc.1+desktop");
    expect(instance.context.getOfflineHTML()).toContain("إصدار تطبيق سطح المكتب المثبت: 2.7.4-rc.1+desktop");
    menuItem(instance, "حول التطبيق").click();
    expect(instance.showMessageBox.mock.calls[0][1].detail).toContain("إصدار تطبيق سطح المكتب المثبت: 2.7.4-rc.1+desktop");
    expect(instance.handlers.get("get-app-version")!()).toBe("2.7.4-rc.1+desktop");
    expect(decodeURIComponent(instance.loadURL.mock.calls[0][0])).toContain("2.7.4-rc.1+desktop");
    expect(instance.getVersion).toHaveBeenCalled();
  });

  it("reads the runtime source rather than retaining an old display constant", () => {
    const instance = desktop("3.0.1");
    expect(instance.context.getLoadingHTML()).toContain("3.0.1");
    instance.getVersion.mockReturnValue("3.0.2");
    expect(instance.context.getOfflineHTML()).toContain("3.0.2");
    expect(instance.handlers.get("get-app-version")!()).toBe("3.0.2");
  });

  it("normalizes whitespace without replacing the actual package version", () => {
    const instance = desktop(" 4.2.0-beta.3+linux ");
    expect(instance.handlers.get("get-app-version")!()).toBe("4.2.0-beta.3+linux");
  });

  it.each([undefined, null, "", "   ", 12, {}, "unknown", "1.2", "1.2.3<script>alert(1)</script>", "1.2.3\n<img src=x>", `1.2.3+${"a".repeat(130)}`])(
    "shows explicit unavailable for invalid runtime metadata (%j), never a fabricated fallback",
    value => {
      const instance = desktop();
      instance.getVersion.mockReturnValue(value);
      expect(instance.handlers.get("get-app-version")!()).toBeNull();
      for (const html of [instance.context.getLoadingHTML(), instance.context.getOfflineHTML()]) {
        expect(html).toContain("إصدار تطبيق سطح المكتب المثبت: غير متاح");
        expect(html).not.toContain("1.1.0");
        expect(html).not.toContain("<script>alert(1)</script>");
        expect(html).not.toContain("<img src=x>");
      }
      menuItem(instance, "حول التطبيق").click();
      expect(instance.showMessageBox.mock.calls[0][1].detail).toContain("إصدار تطبيق سطح المكتب المثبت: غير متاح");
    }
  );

  it("handles a failed version source and locale source without crashing or revealing errors", () => {
    const instance = desktop();
    instance.getVersion.mockImplementation(() => { throw new Error("private source error"); });
    instance.getLocale.mockImplementation(() => { throw new Error("private locale error"); });
    expect(instance.handlers.get("get-app-version")!()).toBeNull();
    expect(instance.context.getLoadingHTML()).toContain("إصدار تطبيق سطح المكتب المثبت: غير متاح");
    instance.context.checkForUpdates();
    expect(instance.showMessageBox.mock.calls[0][1].message).toBe("التحقق من التحديثات غير متاح");
    expect(instance.showMessageBox.mock.calls[0][1].detail).not.toContain("private");
  });

  it.each([
    ["ar-IQ", "التحقق من التحديثات غير متاح", "لا تتحقق من توفر تحديثات", "لا يحدد إصدار الموقع"],
    ["en-US", "Update checking is unavailable", "does not check for updates", "website version"],
    ["ku-IQ", "پشکنینی نوێکردنەوە بەردەست نییە", "پشکنینی نوێکردنەوە ناکات", "وەشانی ماڵپەڕ"],
    ["ckb-IQ", "پشکنینی نوێکردنەوە بەردەست نییە", "پشکنینی نوێکردنەوە ناکات", "وەشانی ماڵپەڕ"],
  ])("reports unavailable update checking in %s without performing a remote check", (locale, message, explanation, websiteScope) => {
    const instance = desktop("5.6.7", locale);
    const item = menuItem(instance, "التحقق من التحديثات");
    instance.loadURL.mockClear();
    item.click();
    const dialog = instance.showMessageBox.mock.calls[0][1];
    expect(dialog.message).toBe(message);
    expect(dialog.detail).toContain("5.6.7");
    expect(dialog.detail).toContain(explanation);
    expect(dialog.detail).toContain(websiteScope);
    expect(dialog.message).not.toContain("لا توجد تحديثات متاحة");
    expect(instance.loadURL).not.toHaveBeenCalled();
    expect(instance.fs.readFileSync).not.toHaveBeenCalled();
    expect(instance.fs.writeFileSync).not.toHaveBeenCalled();
    expect(instance.fs.mkdirSync).not.toHaveBeenCalled();
    expect(instance.requestedModules).toEqual(["electron", "path", "fs", "./contract.cjs"]);
  });

  it("preserves the existing narrow preload version bridge", async () => {
    const instance = desktop("6.0.1");
    let bridge: any;
    const invoke = vi.fn(async (channel: string) => instance.handlers.get(channel)!());
    runInNewContext(preloadSource, {
      require: (name: string) => {
        if (name !== "electron") throw new Error(`Unexpected preload module: ${name}`);
        return {
          contextBridge: { exposeInMainWorld: (name: string, api: unknown) => { expect(name).toBe("electronAPI"); bridge = api; } },
          ipcRenderer: { invoke },
        };
      },
      process: { platform: "linux" },
      console: { log: vi.fn() },
    });
    expect(await bridge.getVersion()).toBe("6.0.1");
    expect(invoke).toHaveBeenCalledWith("get-app-version");
    instance.getVersion.mockReturnValue(null);
    expect(await bridge.getVersion()).toBeNull();
  });
});
