import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { desktop, tick } from './rem24desktopHarness';
import contract from '../electron/contract.cjs';
import gates from '../electron/compatibility-gates.cjs';
import preflight from '../electron/release-preflight.cjs';

const base = 'https://mustafa.manus.space';
const shell = (id = 'shell-old', version = '1.0.0') => ({ id, version, protocolVersion: 1, capabilities: [...contract.requiredCapabilities],
  appId: 'com.milon.sales-tracker', platform: 'win32', arch: 'x64', profileVersion: 1,
  artifactSha256: 'a'.repeat(64), offlinePosting: false, automaticMutationReplay: false, migratesBusinessData: false });
const web = (id = 'web-old') => ({ id, protocolVersion: 1, minimumShellVersion: '1.0.0', requiredCapabilities: [...contract.requiredCapabilities] });
const plan = () => ({ from: shell(), to: shell('shell-new', '1.1.0'), rollback: shell(), web: web(), preserveProfile: true,
  preserveDrafts: true, preserveOperationIds: true, restoreDatabase: false });

describe('V3 XM-16-02 actual main source print lifecycle (VM only)', () => {
  it('bounds an unresolved native callback, blocks concurrent repeat and ignores late spooler acceptance', async () => {
    const d = desktop(); await d.loaded(); d.ready();
    const pending = d.item('طباعة').click();
    expect((await d.context.handlePrint()).status).toBe('busy');
    expect(d.contents.print).toHaveBeenCalledOnce();
    d.timers.find(t => t.ms === 120000)!.fn();
    expect(await pending).toMatchObject({ status: 'unconfirmed', success: false });
    d.contents.printCallback(true); d.contents.printCallback(false, 'late failure');
    expect(d.notifications.filter(n => n.title === 'طباعة')).toHaveLength(0);
    expect(d.dialog.showErrorBox).not.toHaveBeenCalled();
    expect(d.contents.send).toHaveBeenLastCalledWith('desktop-operation-result', expect.objectContaining({ status: 'unconfirmed', success: false }));
    expect(d.contents.print).toHaveBeenCalledOnce();
  });
  it('accepts one callback only, clears its timer, and does not duplicate notification', async () => {
    const d = desktop(); await d.loaded(); const pending = d.context.handlePrint();
    d.contents.printCallback(true); d.contents.printCallback(true);
    expect(await pending).toMatchObject({ status: 'submitted', success: true });
    expect(d.timers.find(t => t.ms === 120000)!.cancelled).toBe(true);
    expect(d.notifications.filter(n => n.title === 'طباعة')).toHaveLength(1);
  });
  it.each(['navigation', 'session', 'dispose', 'invalid', 'closed', 'renderer-crash'])('terminates pending state after %s without sending success to a replacement document/session', async change => {
    const d = desktop(); await d.loaded(); d.ready(); const pending = d.item('طباعة').click();
    d.contents.send.mockClear();
    if (change === 'navigation') d.contents.emit('did-start-navigation', {}, `${base}/settings`, false, true);
    if (change === 'session') d.ready(undefined, 'new-lease');
    if (change === 'dispose') d.handlers.get('desktop-bridge-dispose')!(d.event(), 'test-lease');
    if (change === 'invalid') d.handlers.get('desktop-bridge-ready')!(d.event(), { protocolVersion: 99 });
    if (change === 'closed') d.window.emit('closed');
    if (change === 'renderer-crash') d.contents.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(await pending).toMatchObject({ status: 'unconfirmed', success: false });
    d.contents.printCallback(true); await tick();
    expect(d.contents.send.mock.calls.some(([channel, value]: any[]) => channel === 'desktop-operation-result' && value.operation === 'print')).toBe(false);
    expect(d.notifications.filter(n => n.title === 'طباعة')).toHaveLength(0);
    expect(d.writes).toEqual([]);
  });
  it('ends a managed report print on native window close and never prints application behind it', async () => {
    const d = desktop(); await d.loaded(); const callbacks: Record<string, () => void> = {};
    let complete!: (success: boolean) => void;
    const child = { on: (name: string, fn: () => void) => { callbacks[name] = fn; }, close: vi.fn(),
      webContents: { on: vi.fn(), setWindowOpenHandler: vi.fn(), print: vi.fn((_opts, cb) => { complete = cb; }) } };
    d.context.require('electron').BrowserWindow.getFocusedWindow = () => child;
    d.contents.emit('did-create-window', child, { url: 'about:blank' });
    const pending = d.context.handlePrint(); callbacks.closed();
    expect(await pending).toMatchObject({ status: 'unconfirmed', success: false });
    complete(true); expect(d.contents.print).not.toHaveBeenCalled();
    expect(d.notifications.filter(n => n.title === 'طباعة')).toHaveLength(0);
  });
});

describe('V3 XM-16-05 renderer termination with no local financial replay', () => {
  it('goes offline, revokes old lease, retains intended route and retries only the hosted GET', async () => {
    const d = desktop(); await d.loaded(`${base}/new-sale?draft=synthetic`); d.ready();
    d.contents.emit('render-process-gone', {}, { reason: 'killed' });
    expect(d.handlers.get('is-online')!()).toBe(false);
    expect(d.context.navigateTo('new-sale').status).toBe('unsupported');
    expect(decodeURIComponent(d.contents.url)).toContain('لا تُرحّل معاملات مالية دون اتصال');
    const before = d.contents.send.mock.calls.length;
    await d.handlers.get('retry-app-connection')!(d.event());
    expect(d.window.loadURL).toHaveBeenLastCalledWith(`${base}/new-sale?draft=synthetic`);
    expect(d.contents.send.mock.calls).toHaveLength(before); expect(d.writes).toEqual([]);
    d.contents.emit('did-finish-load');
    expect(d.handlers.get('get-desktop-bridge-info')!(d.event())).toMatchObject({ offlinePosting: false, fullRestore: false });
  });
});

describe('V3 XM-16-06 deterministic packaging and compatibility gates', () => {
  it('covers old/new shell and old/new hosted build independently, with no latest claim', () => {
    const matrix = gates.compatibilityMatrix([shell(), shell('shell-new', '1.1.0')], [web(), web('web-new')]);
    expect(matrix).toHaveLength(4); expect(matrix.every(row => row.compatible && !row.verifiedLatest)).toBe(true);
    const newer = { ...web('web-future'), minimumShellVersion: '1.1.0' };
    expect(gates.compatibilityMatrix([shell(), shell('shell-new', '1.1.0')], [newer]).map(row => row.compatible)).toEqual([false, true]);
  });
  it.each(['protocol', 'shell-version', 'capabilities', 'metadata'])('fails compatibility on %s', defect => {
    const candidate: any = shell(); if (defect === 'protocol') candidate.protocolVersion = 2;
    if (defect === 'shell-version') candidate.version = '1.0.0-rc.1';
    if (defect === 'capabilities') candidate.capabilities = [];
    if (defect === 'metadata') candidate.id = '<secret>';
    expect(gates.compatible(candidate, web())).toMatchObject({ compatible: false, reason: defect });
  });
  it('rejects duplicate or missing matrix identities instead of silently dropping pairs', () => {
    expect(() => gates.compatibilityMatrix([shell(), shell()], [web()])).toThrow('Invalid shells');
    expect(() => gates.compatibilityMatrix([shell()], [])).toThrow('Invalid webs');
  });
  it('allows pure compatible code upgrade/rollback with a stable app and profile, not native or signing verification', () => {
    expect(gates.upgradeGate(plan())).toEqual({ allowed: true, errors: [], nativeUpgradeVerified: false, signingVerified: false });
  });
  it.each(['appId', 'platform', 'arch', 'profileVersion', 'artifactSha256', 'offlinePosting', 'automaticMutationReplay', 'migratesBusinessData', 'version', 'rollback', 'preserveDrafts', 'preserveOperationIds', 'restoreDatabase'])('blocks unsafe %s while preserving financial history', defect => {
    const p: any = plan();
    if (defect === 'appId') p.to.appId = 'different.application';
    if (defect === 'platform') p.to.platform = 'linux';
    if (defect === 'arch') p.to.arch = 'arm64';
    if (defect === 'profileVersion') p.to.profileVersion = 2;
    if (defect === 'artifactSha256') p.to.artifactSha256 = 'unknown';
    if (['offlinePosting', 'automaticMutationReplay', 'migratesBusinessData'].includes(defect)) p.to[defect] = true;
    if (defect === 'version') p.to.version = '0.9.0';
    if (defect === 'rollback') p.rollback.artifactSha256 = 'b'.repeat(64);
    if (['preserveDrafts', 'preserveOperationIds'].includes(defect)) p[defect] = false;
    if (defect === 'restoreDatabase') p.restoreDatabase = true;
    expect(gates.upgradeGate(p).allowed).toBe(false);
  });
  it('preflights real sources and stable installed/portable packaging without installation or heavy writes', () => {
    const result = preflight.inspectPackage(process.cwd(), 'web-synthetic-v3');
    expect(result).toMatchObject({ applicationId: 'com.milon.sales-tracker', packageGate: 'source-files-only', nativeAcceptanceVerified: false, signedReleaseVerified: false });
    expect(result.packageFiles.map(file => file.path)).toEqual(['main.cjs', 'preload.cjs', 'contract.cjs', 'compatibility-gates.cjs', 'release-preflight.cjs'].map(file => 'electron/' + file));
    expect(result.packageFiles.every(file => file.bytes > 0 && /^[a-f0-9]{64}$/.test(file.sha256))).toBe(true);
  });
});

function evidence() {
  return { format: 'xm-native-acceptance-v1', environment: 'native-electron', fixture: 'actual-application', runId: 'run-synthetic',
    shellBuildId: 'shell-v3', webBuildId: 'web-v3', platform: 'win32', cases: gates.requiredNativeCases.map(id => ({ id, status: 'passed', actualNative: true, syntheticFault: false, evidence: ['fixture-proof-reference'] })) };
}
describe('V3 evidence gate and future native harness are fail closed', () => {
  it.each(['fixture', 'environment', 'missing', 'duplicate', 'pending', 'syntheticFault', 'evidence'])('never promotes unsupported evidence: %s', defect => {
    const e: any = evidence();
    if (defect === 'fixture') e.fixture = 'synthetic-native-contract';
    if (defect === 'environment') e.environment = 'vm';
    if (defect === 'missing') e.cases.pop();
    if (defect === 'duplicate') e.cases.push(e.cases[0]);
    if (defect === 'pending') e.cases[0].status = 'pending';
    if (defect === 'syntheticFault') e.cases[0].syntheticFault = true;
    if (defect === 'evidence') e.cases[0].evidence = [];
    expect(gates.acceptanceGate(e).accepted).toBe(false);
  });
  it('checks complete evidence shape but never certifies signing or executes an adapter', () => {
    expect(gates.acceptanceGate(evidence())).toEqual({ accepted: true, failures: [], signingVerified: false });
  });
  it('has no automatic native launch, download or live origin loading, and requires premarked isolated destination', () => {
    const source = readFileSync('electron/native-harness.cjs', 'utf8');
    let launchCount = 0; const module = { exports: {} as any };
    const fakeRequire = Object.assign((name: string) => {
      if (name === './contract.cjs') return contract;
      if (name === './compatibility-gates.cjs') return gates;
      if (name === 'node:fs') return { existsSync: () => false };
      if (name === 'node:path') return { resolve: (p: string) => p, join: (...parts: string[]) => parts.join('/') };
      if (name === 'node:child_process') return { spawnSync() { launchCount++; } };
      return {};
    }, { main: null });
    runInNewContext(source, { require: fakeRequire, module, process: { argv: [] } });
    expect(launchCount).toBe(0);
    expect(() => module.exports.rootGate('/synthetic/unmarked')).toThrow('isolated root');
    expect(module.exports.fixtureHTML()).toContain("localStorage.setItem('xm-native-draft'");
    expect(source).toContain('process.kill(process.pid, \'SIGKILL\')');
    expect(source).toContain("fixture: 'synthetic-native-contract'");
    expect(source).toContain('actualApplicationVerified: false');
  });
});
