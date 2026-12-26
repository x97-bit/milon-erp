import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import contract from '../electron/contract.cjs';
import { desktop, tick } from './rem24desktopHarness';

const base = 'https://mustafa.manus.space';
const source = readFileSync('electron/main.cjs', 'utf8');
function report(d: ReturnType<typeof desktop>) {
  const child = Object.assign(new EventEmitter(), { close: vi.fn(), isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn(), print: vi.fn() }) });
  d.contents.emit('did-create-window', child, { url: 'about:blank' });
  return child;
}
function evalState(d: ReturnType<typeof desktop>, code: string) { return runInNewContext(code, d.context); }

describe('V4 desktop real native lifecycle regressions (offline VM, not Windows acceptance)', () => {
  it('does not resurrect a disposed lease when a dirty document vetoes navigation', async () => {
    const d = desktop(); await d.loaded(); d.ready();
    d.contents.emit('did-start-navigation', {}, `${base}/inventory`, false, true);
    d.handlers.get('desktop-bridge-dispose')!(d.event(), 'test-lease');
    d.contents.emit('will-prevent-unload', { preventDefault: vi.fn() });
    expect(d.context.navigateTo('dashboard')).toEqual({ status: 'unsupported' });
    expect(d.handlers.get('is-online')!()).toBe(true);
    expect(d.writes).toEqual([]);
  });
  it('does not resurrect a rejected negotiation snapshot on veto', async () => {
    const d = desktop(); await d.loaded(); d.ready();
    d.contents.emit('did-start-navigation', {}, `${base}/inventory`, false, true);
    expect(d.handlers.get('desktop-bridge-ready')!(d.event(), { protocolVersion: 99 })).toBe(false);
    d.contents.emit('will-prevent-unload', {});
    expect(d.context.navigateTo('dashboard').status).toBe('unsupported');
  });
  it('preserves a newly negotiated account instead of restoring the old account on veto', async () => {
    const d = desktop(); await d.loaded(); d.ready(undefined, 'old');
    d.contents.emit('did-start-navigation', {}, `${base}/inventory`, false, true);
    d.ready(undefined, 'new'); d.contents.emit('will-prevent-unload', {});
    expect(d.handlers.get('desktop-bridge-dispose')!(d.event(), 'old')).toBe(false);
    expect(d.handlers.get('desktop-bridge-dispose')!(d.event(), 'new')).toBe(true);
  });
  it('honors unchanged draft veto while retaining the original live lease', async () => {
    const d = desktop(); await d.loaded(); d.ready();
    d.contents.emit('did-start-navigation', {}, `${base}/inventory`, false, true);
    const event = { preventDefault: vi.fn() }; d.contents.emit('will-prevent-unload', event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(d.context.navigateTo('new-sale').status).toBe('started');
  });
  it('does not retain an ancient snapshot across a later loading navigation', async () => {
    const d = desktop(); await d.loaded(); d.ready();
    d.contents.emit('did-start-navigation', {}, `${base}/inventory`, false, true);
    d.contents.emit('did-start-navigation', {}, `${base}/settings`, false, true);
    d.contents.emit('will-prevent-unload', {});
    expect(d.context.navigateTo('new-sale').status).toBe('unsupported');
  });
  it.each(['session', 'dispose', 'invalid', 'navigation', 'crash', 'close'])('closes old account report windows on %s and never emits late print success', async change => {
    const d = desktop(); await d.loaded(); d.ready(); const child = report(d);
    d.context.require('electron').BrowserWindow.getFocusedWindow = () => child;
    let callback!: (ok: boolean) => void;
    child.webContents.print.mockImplementation((_options, cb) => { callback = cb; });
    const pending = d.context.handlePrint();
    if (change === 'session') d.ready(undefined, 'new');
    if (change === 'dispose') d.handlers.get('desktop-bridge-dispose')!(d.event(), 'test-lease');
    if (change === 'invalid') d.handlers.get('desktop-bridge-ready')!(d.event(), {});
    if (change === 'navigation') d.contents.emit('did-start-navigation', {}, `${base}/settings`, false, true);
    if (change === 'crash') d.contents.emit('render-process-gone', {}, {});
    if (change === 'close') d.window.emit('closed');
    expect(await pending).toMatchObject({ status: 'unconfirmed', success: false });
    expect(child.close).toHaveBeenCalledOnce(); callback(true); await tick();
    expect(d.notifications.some(n => n.title === 'طباعة')).toBe(false);
    expect(evalState(d, 'printWindows.size')).toBe(0); expect(d.writes).toEqual([]);
  });
  it('settles a crashed report print immediately, closes it and ignores spooler callback', async () => {
    const d = desktop(); await d.loaded(); const child = report(d);
    d.context.require('electron').BrowserWindow.getFocusedWindow = () => child;
    let callback!: (ok: boolean) => void;
    child.webContents.print.mockImplementation((_options, cb) => { callback = cb; });
    const pending = d.context.handlePrint(); child.webContents.emit('render-process-gone', {}, {});
    expect(await pending).toMatchObject({ status: 'unconfirmed', success: false });
    callback(true); expect(child.close).toHaveBeenCalledOnce(); expect(d.contents.print).not.toHaveBeenCalled();
    expect(d.notifications.some(n => n.title === 'طباعة')).toBe(false);
  });
  it('isolates delayed startup and all stale lifecycle events from a replacement main window', async () => {
    const d = desktop(); await d.loaded(); d.ready(); const old = d.window;
    old.emit('closed'); d.context.createWindow(); const current = d.windows[1];
    current.webContents.url = `${base}/inventory`; current.webContents.mainFrame.url = current.webContents.url;
    current.webContents.emit('did-start-navigation', {}, current.webContents.url, false, true);
    current.webContents.emit('did-finish-load');
    const active = () => ({ sender: current.webContents, senderFrame: current.webContents.mainFrame });
    d.handlers.get('desktop-bridge-ready')!(active(), { protocolVersion: 1, capabilities: contract.requiredCapabilities,
      bridgeId: 'new-window', webBuildId: 'web-current', minimumShellVersion: '1.0.0' });
    current.loadURL.mockClear(); d.timers[0].fn();
    for (const name of ['did-start-navigation', 'did-fail-load', 'did-navigate-in-page', 'render-process-gone', 'will-prevent-unload']) {
      if (name === 'did-fail-load') d.contents.emit(name, {}, -105, 'old', `${base}/sales`, true);
      else d.contents.emit(name, {}, `${base}/sales`, false, true);
    }
    old.emit('closed');
    expect(current.loadURL).not.toHaveBeenCalled();
    expect(d.context.navigateTo('dashboard').status).toBe('started');
    expect(d.handlers.get('is-online')!()).toBe(true);
    expect(evalState(d, 'mainWindow === null')).toBe(false);
  });
  it('denies an offline iframe even if it copies the exact offline document URL', async () => {
    const d = desktop(); await d.loaded(); d.fail(); const url = d.contents.url;
    const before = d.window.loadURL.mock.calls.length;
    expect(await d.handlers.get('retry-app-connection')!({ sender: d.contents, senderFrame: { url } })).toEqual({ status: 'denied' });
    expect(d.window.loadURL).toHaveBeenCalledTimes(before);
    expect((await d.handlers.get('retry-app-connection')!(d.event())).status).toBe('started');
  });
  it('consumes restore outcome even when renderer result delivery throws, without crashing or announcing success', async () => {
    const d = desktop(); await d.loaded();
    evalState(d, "pendingRestores.set(mainWindow.webContents.id, {requestId:'restore-v4', dispatched:true})");
    d.contents.send.mockImplementation(() => { throw new Error('destroyed renderer'); });
    expect(() => d.context.cancelPendingRestore('unconfirmed')).not.toThrow();
    expect(evalState(d, 'pendingRestores.size')).toBe(0);
    expect(d.notifications.some(n => n.title === 'استعادة مستقلة')).toBe(false);
  });
});

function isolation(defect?: string) {
  const root = '/synthetic/v4desktop';
  const marker: any = { format: 'xm-v4desktop-isolation-v1', runId: 'run-v4', origin: 'http://127.0.0.1:3124',
    isolatedBackend: true, syntheticDataOnly: true, databaseId: 'xm_v4desktop_source', restoreDatabaseId: 'xm_v4desktop_restore' };
  if (defect === 'production') marker.origin = 'https://mustafa.manus.space';
  if (defect === 'localhost') marker.origin = 'http://localhost:3124';
  if (defect === 'credentials') marker.origin = 'http://actor@127.0.0.1:3124';
  if (defect === 'path') marker.origin += '/app';
  if (defect === 'privileged-port') marker.origin = 'http://127.0.0.1:80';
  if (defect === 'same-db') marker.restoreDatabaseId = marker.databaseId;
  if (defect === 'db-name') marker.databaseId = 'production';
  if (defect === 'not-synthetic') marker.syntheticDataOnly = false;
  if (defect === 'not-isolated') marker.isolatedBackend = false;
  const writes: any[] = [], mkdir = vi.fn();
  const fs = { existsSync: (p: string) => p === root || (defect === 'profile-junction' && p.endsWith('user-data')),
    lstatSync: (p: string) => ({ isDirectory: () => !p.endsWith('.json'), isFile: () => p.endsWith('.json'),
      isSymbolicLink: () => defect === 'symlink' || (defect === 'marker-link' && p.endsWith('.json')), size: defect === 'large-marker' ? 5000 : 300 }),
    realpathSync: (p: string) => defect === 'junction' || (defect === 'profile-junction' && p.endsWith('user-data')) ? '/another/path' : p,
    readdirSync: () => defect === 'unowned' ? ['XM-V4-DISPOSABLE.json', 'production'] : ['XM-V4-DISPOSABLE.json'],
    readFileSync: () => JSON.stringify(marker), mkdirSync: mkdir, writeFileSync: (...args: any[]) => writes.push(args) };
  const module = { exports: {} as any };
  runInNewContext(readFileSync('electron/v4desktop-isolation.cjs', 'utf8'), { module, URL, process: { platform: 'win32' },
    require: (name: string) => name === 'node:fs' ? fs : name === 'node:path' ? path : name === './contract.cjs' ? contract : null });
  const app = { getPath: () => defect === 'default-profile' ? root : '/synthetic/default-profile', setPath: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => defect !== 'running-instance') };
  const env = { XM_V4_DESKTOP_ACCEPTANCE: defect === 'no-opt-in' ? 'true' : '1', XM_V4_DESKTOP_ROOT: defect === 'relative' ? 'relative' : root };
  return { api: module.exports, app, env, writes, mkdir };
}
describe('V4 Windows acceptance profile and network guard (in-memory, no native launches)', () => {
  it.each(['production', 'localhost', 'credentials', 'path', 'privileged-port', 'same-db', 'db-name', 'not-synthetic', 'not-isolated',
    'symlink', 'marker-link', 'large-marker', 'junction', 'profile-junction', 'unowned', 'default-profile', 'no-opt-in', 'relative'])('rejects %s before switching any profile or recording success', defect => {
    const d = isolation(defect); expect(() => d.api.configure(d.app, d.env)).toThrow();
    expect(d.app.setPath).not.toHaveBeenCalled(); expect(d.writes).toEqual([]);
  });
  it('rejects a non-Windows native run without platform substitution', () => {
    const d = isolation(); expect(() => d.api.configure(d.app, d.env, 'linux')).toThrow('Windows');
    expect(d.app.setPath).not.toHaveBeenCalled();
  });
  it('rejects a second running native instance and does not record startup success', () => {
    const d = isolation('running-instance'); expect(() => d.api.configure(d.app, d.env)).toThrow('already');
    expect(d.app.requestSingleInstanceLock).toHaveBeenCalledOnce(); expect(d.writes).toEqual([]);
  });
  it('sets userData/sessionData identically and denies every non-loopback request and permission', () => {
    const d = isolation(); const guard = d.api.configure(d.app, d.env);
    expect(d.app.setPath.mock.calls).toEqual([['userData', '/synthetic/v4desktop/user-data'], ['sessionData', '/synthetic/v4desktop/user-data']]);
    let before!: (details: any, callback: any) => void;
    const session = { webRequest: { onBeforeRequest: (fn: any) => { before = fn; } }, setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() };
    guard.installNetworkIsolation(session);
    for (const [url, cancel] of [ ['http://127.0.0.1:3124/sales', false], ['data:text/html,offline', false], ['about:blank', false],
      ['https://mustafa.manus.space', true], ['http://127.0.0.1:3125', true], ['http://user@127.0.0.1:3124', true],
      ['file:///synthetic/secret', true], ['https://127.0.0.1:3124', true], ['not-a-url', true] ] as const) {
      const callback = vi.fn(); before({ url }, callback);
      expect(callback).toHaveBeenCalledOnce(); expect(callback).toHaveBeenCalledWith({ cancel });
    }
    const permission = vi.fn(); session.setPermissionRequestHandler.mock.calls[0][0]({}, 'media', permission);
    expect(permission).toHaveBeenCalledWith(false); expect(session.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
    guard.recordStartup({ shellVersion: '1.0.0', webBuildId: 'web-v4', protocolVersion: 1, negotiatedCapabilities: contract.requiredCapabilities, secret: 'not-recorded' });
    const evidence = JSON.parse(d.writes[0][1]);
    expect(evidence).toMatchObject({ nativeBridgeObserved: true, actualApplicationVerified: false, financialReconciliationVerified: false,
      hardwarePrintingVerified: false, upgradeVerified: false, signingVerified: false });
    expect(evidence.secret).toBeUndefined();
  });
  it('leaves the old synthetic harness intact and makes acceptance a conditional native entry path', () => {
    expect(source).toContain("process.env.XM_V4_DESKTOP_ACCEPTANCE === undefined ? null");
    expect(source).toContain('nativeAcceptance.installNetworkIsolation(session.defaultSession)');
    const old = readFileSync('electron/native-harness.cjs', 'utf8');
    expect(old).toContain("fixture: 'synthetic-native-contract'"); expect(old).toContain('actualApplicationVerified: false');
  });
  it('uses opt-in isolation through the actual native entry before constructing its first window', () => {
    const d = desktop();
    const install = vi.fn(() => { expect(d.windows).toHaveLength(1); });
    const record = vi.fn(); const configure = vi.fn(() => ({ origin: 'http://127.0.0.1:3124', installNetworkIsolation: install, recordStartup: record }));
    const electron = d.context.require('electron');
    electron.session = { defaultSession: {} };
    electron.app.whenReady = () => ({ then: (fn: () => void) => fn() });
    const context: any = { ...d.context, process: { env: { XM_V4_DESKTOP_ACCEPTANCE: '1', XM_V4_DESKTOP_ROOT: '/synthetic/v4desktop', NODE_ENV: 'production' }, platform: 'win32' },
      require: (name: string) => name === './v4desktop-isolation.cjs' ? { configure } : name === 'electron' ? electron : d.context.require(name) };
    runInNewContext(source, context);
    expect(configure).toHaveBeenCalledWith(electron.app, context.process.env); expect(install).toHaveBeenCalledWith(electron.session.defaultSession);
    expect(d.windows).toHaveLength(2);
    const window = d.windows[1]; window.webContents.url = 'http://127.0.0.1:3124/sales'; window.webContents.mainFrame.url = window.webContents.url;
    window.webContents.emit('did-start-navigation', {}, window.webContents.url, false, true); window.webContents.emit('did-finish-load');
    const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
    expect(d.handlers.get('desktop-bridge-ready')!(event, { protocolVersion: 1, capabilities: contract.requiredCapabilities, bridgeId: 'actual-entry',
      webBuildId: 'web-v4', minimumShellVersion: '1.0.0' })).toBe(true);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ webBuildId: 'web-v4', offlinePosting: false }));
    expect(context.isAppURL(base)).toBe(false); expect(context.isAppURL(window.webContents.url)).toBe(true);
    context.openExternalLink('https://external.invalid'); expect(d.external).not.toHaveBeenCalled();
  });
  it('keeps Windows runner opt-in, ownership-based and free of install, broad termination or cleanup commands', () => {
    const script = readFileSync('electron/v4desktop-windows.ps1', 'utf8');
    expect(script).toContain("[string]$Action = 'Prepare'"); expect(script).toContain('if (-not $Run');
    expect(script).toContain('[IO.FileMode]::CreateNew'); expect(script).toContain('[IO.FileAttributes]::ReparsePoint');
    expect(script).toContain("$Consent -cne 'LAUNCH-ISOLATED-NATIVE'");
    expect(script).toContain('$current.StartTime.ToUniversalTime().Ticks -ne $ownedStarted');
    expect(script).toContain('$current.Path -ine $binary.FullName'); expect(script).toContain('$current.Kill()');
    expect(script).not.toMatch(/\b(Remove-Item|Stop-Process|taskkill|msiexec|Invoke-WebRequest|Set-NetFirewallRule)\b/);
    expect(script).toContain("$env:NODE_ENV = 'production'"); expect(script).toContain("$env:XM_V4_DESKTOP_ROOT = $Root");
  });
});
