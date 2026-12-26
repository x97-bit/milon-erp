import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import contract from '../electron/contract.cjs';
import releasePreflight from '../electron/release-preflight.cjs';
import { installDesktopBridge, inspectDesktopCompatibility, DESKTOP_REQUIRED_CAPABILITIES, type DesktopBridgeOptions } from '../client/src/lib/desktopBridge';
import { desktop, renderer, tick } from './rem24desktopHarness';

const base = 'https://mustafa.manus.space';
const archive = { format: 'xm-independent-recovery', schemaVersion: 1, backupId: 'backup-a', sourceDatabaseId: 'source-a', sourceStoreId: 'store-a', manifest: { requiredTables: ['stores', 'sales'] }, snapshot: { stores: { count: 0, rows: [] }, sales: { count: 0, rows: [] } } };
const receipt = (requestId: string) => ({ requestId, backupId: archive.backupId, sourceDatabaseId: archive.sourceDatabaseId, destinationDatabaseId: 'destination-b', targetReservationId: 'reservation-b', storeId: archive.sourceStoreId, committed: true, independentEmptyTarget: true, recoveryId: 'recovery-a', writeConnectionId: 'write-a' });
const proof = (value: ReturnType<typeof receipt>) => ({ recoveryId: value.recoveryId, backupId: value.backupId, targetReservationId: value.targetReservationId, sourceDatabaseId: value.sourceDatabaseId, destinationDatabaseId: value.destinationDatabaseId, storeId: value.storeId, afterCommit: true, independentRead: true, readConnectionId: 'destination-read-b', sourceReadConnectionId: 'source-read-c', status: 'passed', checks: Object.fromEntries(contract.reconciliationChecks.map(check => [check, true])) });
async function restoring() {
  const d = desktop();
  await d.loaded();
  expect(d.ready([...DESKTOP_REQUIRED_CAPABILITIES, 'independent-restore-v1'])).toBe(true);
  d.files.set('/synthetic/recovery.json', JSON.stringify(archive));
  d.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/synthetic/recovery.json'] });
  // Main captured fs at evaluation; extend that exact mock via a VM accessor.
  runInNewContext("fs.lstatSync = () => ({isFile: () => true, size: 500})", d.context);
  return d;
}
function recoveryRenderer() {
  const r = renderer();
  r.setActor({ ...r.actor()!, storeId: archive.sourceStoreId, isStoreAdmin: true });
  r.api.getBridgeInfo = async () => ({ shellVersion: '2.1.0', protocolVersion: 1, capabilities: [...DESKTOP_REQUIRED_CAPABILITIES, 'portable-backup-v1', 'independent-restore-v1'] });
  r.api.onRestoreBackup = fn => { r.callbacks.restore = fn; return vi.fn(); };
  r.api.sendRestoreResult = vi.fn();
  const recovery = {
    prepare: vi.fn(async () => ({ databaseId: 'destination-b', reservationId: 'reservation-b', empty: true, isolated: true })),
    recover: vi.fn(async ({ requestId }: {requestId: string}) => receipt(requestId)),
    reconcile: vi.fn(async ({ receipt: value }: {receipt: unknown}) => proof(value as ReturnType<typeof receipt>)),
  };
  const options: DesktopBridgeOptions = { ...r.options, recovery };
  return { ...r, options, recovery };
}
const restoreRequest = { requestId: 'restore-test', protocolVersion: 1, format: archive.format, archive };

describe('XM-16-03 native-source restore acceptance boundary (VM, not native acceptance)', () => {
  it.each(['table-missing', 'count-mismatch', 'duplicate-table', 'prototype-key', 'wrong-schema'])('rejects incomplete or unsafe archive %s', defect => {
    const value: any = JSON.parse(JSON.stringify(archive));
    if (defect === 'table-missing') delete value.snapshot.sales;
    if (defect === 'count-mismatch') value.snapshot.sales.count = 5;
    if (defect === 'duplicate-table') value.manifest.requiredTables.push('sales');
    if (defect === 'prototype-key') value.snapshot.sales.rows = [JSON.parse('{"constructor":"unsafe"}')];
    if (defect === 'wrong-schema') value.schemaVersion = 2;
    expect(contract.validRecoveryArchive(value)).toBe(false);
  });
  it('executes the real restore menu, sends no success before completed independent reconciliation, consumes acknowledgement once', async () => {
    const d = await restoring();
    const started = await d.item('استعادة نسخة احتياطية').click();
    expect(started).toMatchObject({ status: 'started', success: false });
    expect(d.writes).toEqual([]);
    expect(d.notifications.filter(n => n.title === 'استعادة مستقلة')).toHaveLength(0);
    expect(d.contents.send).toHaveBeenLastCalledWith('restore-backup-data', expect.objectContaining({ requestId: started.requestId, archive }));
    const value = receipt(started.requestId);
    d.events.get('restore-data-ready')!(d.event(), { requestId: 'wrong', receipt: value, reconciliation: proof(value) });
    expect(d.notifications.filter(n => n.title === 'استعادة مستقلة')).toHaveLength(0);
    d.events.get('restore-data-ready')!({ sender: {} }, { requestId: started.requestId, receipt: value, reconciliation: proof(value) });
    expect(d.notifications.filter(n => n.title === 'استعادة مستقلة')).toHaveLength(0);
    d.events.get('restore-data-ready')!(d.event(), { requestId: started.requestId, receipt: value, reconciliation: proof(value) });
    expect(d.contents.send).toHaveBeenLastCalledWith('desktop-operation-result', expect.objectContaining({ operation: 'independent-restore', success: true, status: 'completed', verified: 'independent-reconciliation' }));
    d.events.get('restore-data-ready')!(d.event(), { requestId: started.requestId, receipt: value, reconciliation: proof(value) });
    expect(d.notifications.filter(n => n.title === 'استعادة مستقلة')).toHaveLength(1);
    expect(d.writes).toEqual([]);
  });
  it.each(['missing-proof', 'same-db', 'same-connection', 'missing-finance', 'uncommitted', 'wrong-store', 'wrong-backup', 'before-commit'])('refuses %s without a success notification', async defect => {
    const d = await restoring(); const started = await d.context.handleRestore();
    const value = receipt(started.requestId), reconciliation: any = proof(value);
    if (defect === 'missing-proof') reconciliation.status = 'pending';
    if (defect === 'same-db') value.destinationDatabaseId = value.sourceDatabaseId;
    if (defect === 'same-connection') reconciliation.readConnectionId = value.writeConnectionId;
    if (defect === 'missing-finance') reconciliation.checks.financial = false;
    if (defect === 'uncommitted') value.committed = false;
    if (defect === 'wrong-store') value.storeId = 'store-b';
    if (defect === 'wrong-backup') value.backupId = 'backup-b';
    if (defect === 'before-commit') reconciliation.afterCommit = false;
    d.events.get('restore-data-ready')!(d.event(), { requestId: started.requestId, receipt: value, reconciliation });
    expect(d.contents.send).toHaveBeenLastCalledWith('desktop-operation-result', expect.objectContaining({ status: 'unconfirmed', success: false }));
    expect(d.notifications.filter(n => n.title === 'استعادة مستقلة')).toHaveLength(0);
    expect(d.writes).toEqual([]);
  });
  it('rejects partial portable JSON, cancelled confirmation and invalid extension without sending recovery', async () => {
    const d = await restoring();
    d.files.set('/synthetic/recovery.json', JSON.stringify({ version: '2.0', exportDate: 'now', data: {} }));
    expect((await d.context.handleRestore()).status).toBe('failed');
    d.files.set('/synthetic/recovery.json', JSON.stringify(archive));
    d.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
    expect((await d.context.handleRestore()).status).toBe('cancelled');
    d.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/synthetic/recovery.txt'] });
    expect((await d.context.handleRestore()).status).toBe('failed');
    expect(d.contents.send.mock.calls.some((call: unknown[]) => call[0] === 'restore-backup-data')).toBe(false);
    expect(d.writes).toEqual([]);
  });
  it.each(['timeout', 'reload', 'dispose'])('rejects stale completion after %s, never replays restore', async change => {
    const d = await restoring(); const started = await d.context.handleRestore();
    expect((await d.context.handleRestore()).status).toBe('busy');
    if (change === 'timeout') d.timers.find(timer => timer.ms === 300000)!.fn();
    if (change === 'reload') d.contents.emit('did-start-navigation', {}, `${base}/sales`, false, true);
    if (change === 'dispose') d.handlers.get('desktop-bridge-dispose')!(d.event(), 'test-lease');
    const value = receipt(started.requestId);
    d.events.get('restore-data-ready')!(d.event(), { requestId: started.requestId, receipt: value, reconciliation: proof(value) });
    expect(d.notifications.filter(n => n.title === 'استعادة مستقلة')).toHaveLength(0);
    expect(d.contents.send.mock.calls.filter((call: unknown[]) => call[0] === 'restore-backup-data')).toHaveLength(1);
  });
});

describe('XM-16-03 real renderer consumer recovery contract', () => {
  it('requires separate prepare, committed receipt, and independent reconciliation; awaits native acceptance', async () => {
    const r = recoveryRenderer(), bridge = installDesktopBridge(r.options); await bridge.ready;
    expect(r.api.bridgeReady).toHaveBeenCalledWith(expect.objectContaining({ capabilities: expect.arrayContaining(['independent-restore-v1']) }));
    r.callbacks.restore(restoreRequest); await tick();
    expect(r.recovery.prepare).toHaveBeenCalledOnce(); expect(r.recovery.recover).toHaveBeenCalledOnce(); expect(r.recovery.reconcile).toHaveBeenCalledOnce();
    expect(r.api.sendRestoreResult).toHaveBeenCalledWith({ requestId: 'restore-test', receipt: receipt('restore-test'), reconciliation: proof(receipt('restore-test')) });
    expect(r.options.onResult).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }));
    r.callbacks.restore(restoreRequest); await tick(); expect(r.recovery.recover).toHaveBeenCalledOnce(); bridge.dispose();
  });
  it.each(['same-db', 'nonempty', 'not-isolated'])('refuses unsafe target %s before any recovery mutation', async defect => {
    const r = recoveryRenderer();
    r.recovery.prepare.mockResolvedValueOnce({ databaseId: defect === 'same-db' ? archive.sourceDatabaseId : 'destination-b', reservationId: 'reservation-b', empty: defect !== 'nonempty', isolated: defect !== 'not-isolated' });
    const bridge = installDesktopBridge(r.options); await bridge.ready; r.callbacks.restore(restoreRequest); await tick();
    expect(r.recovery.recover).not.toHaveBeenCalled(); expect(r.recovery.reconcile).not.toHaveBeenCalled();
    expect(r.api.sendRestoreResult).toHaveBeenCalledWith({ requestId: 'restore-test', error: 'RECOVERY_NOT_STARTED' }); bridge.dispose();
  });
  it('does not advertise recovery from the active partial-export consumer', async () => {
    const r = renderer(), bridge = installDesktopBridge(r.options); await bridge.ready;
    expect((r.api.bridgeReady as any).mock.calls[0][0].capabilities).not.toContain('independent-restore-v1');
    const active = readFileSync('client/src/components/DesktopSessionBridge.tsx', 'utf8');
    expect(active).toContain('utils.client.backup.export.query(undefined)');
    expect(active).not.toContain('backup.import.'); expect(active).toContain('VITE_XM_WEB_BUILD_ID'); bridge.dispose();
  });
  it('denies non-owner restoration without preparing or mutating a target', async () => {
    const r = recoveryRenderer(); r.setActor({ ...r.actor()!, isStoreAdmin: false });
    const bridge = installDesktopBridge(r.options); await bridge.ready; r.callbacks.restore(restoreRequest); await tick();
    expect(r.recovery.prepare).not.toHaveBeenCalled(); expect(r.recovery.recover).not.toHaveBeenCalled(); bridge.dispose();
  });
  it('denies a foreign-store recovery file before target allocation or writes', async () => {
    const r = recoveryRenderer(); r.setActor({ ...r.actor()!, storeId: 'store-b' });
    const bridge = installDesktopBridge(r.options); await bridge.ready; r.callbacks.restore(restoreRequest); await tick();
    expect(r.recovery.prepare).not.toHaveBeenCalled(); expect(r.recovery.recover).not.toHaveBeenCalled(); bridge.dispose();
  });
  it.each(['prepare', 'recover', 'reconcile'])('rechecks owner/session after asynchronous %s and does not forward a late success', async stage => {
    const r = recoveryRenderer(); let done!: (value: any) => void;
    const original: any = r.recovery[stage as keyof typeof r.recovery];
    original.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    const bridge = installDesktopBridge(r.options); await bridge.ready; r.callbacks.restore(restoreRequest); await tick();
    r.setActor({ ...r.actor()!, key: 'store-b/user-b', isStoreAdmin: false });
    done(stage === 'prepare' ? { databaseId: 'destination-b', reservationId: 'reservation-b', empty: true, isolated: true } : stage === 'recover' ? receipt('restore-test') : proof(receipt('restore-test'))); await tick();
    expect((r.api.sendRestoreResult as any).mock.calls.some(([value]: any[]) => value.receipt)).toBe(false);
    if (stage === 'prepare') expect(r.recovery.recover).not.toHaveBeenCalled();
    if (stage === 'recover') expect(r.recovery.reconcile).not.toHaveBeenCalled(); bridge.dispose();
  });
  it('never accepts a summary passed flag without all required independently-read checks', async () => {
    const r = recoveryRenderer(); r.recovery.reconcile.mockResolvedValueOnce({ ...proof(receipt('restore-test')), checks: {} });
    const bridge = installDesktopBridge(r.options); await bridge.ready; r.callbacks.restore(restoreRequest); await tick();
    expect(r.api.sendRestoreResult).toHaveBeenCalledWith({ requestId: 'restore-test', error: 'RECOVERY_UNCONFIRMED' });
    expect(r.options.onResult).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' })); bridge.dispose();
  });
});

describe('XM-16-04 session lease and navigation boundary', () => {
  it('withdraws an old active bridge after a trusted but unsupported negotiation', async () => {
    const d = desktop(); await d.loaded(); d.ready();
    expect(d.context.navigateTo('dashboard').status).toBe('started');
    expect(d.handlers.get('desktop-bridge-ready')!(d.event(), { protocolVersion: 99, capabilities: [] })).toBe(false);
    expect(d.context.navigateTo('dashboard').status).toBe('unsupported');
  });
  it('ignores stale dispose from the old consumer without disabling a newly registered session', async () => {
    const d = desktop(); await d.loaded(); d.ready(undefined, 'old-lease'); d.ready(undefined, 'new-lease');
    expect(d.handlers.get('desktop-bridge-dispose')!(d.event(), 'old-lease')).toBe(false);
    expect(d.context.navigateTo('inventory').status).toBe('started');
    expect(d.handlers.get('desktop-bridge-dispose')!(d.event(), 'new-lease')).toBe(true);
    expect(d.context.navigateTo('inventory').status).toBe('unsupported');
  });
  it('cancels a pending old export when the next session registers, before an old response can write', async () => {
    const d = desktop(); await d.loaded(); d.ready(undefined, 'old-lease'); const started = await d.context.handleBackup();
    d.ready(undefined, 'new-lease');
    d.events.get('backup-data-ready')!(d.event(), { requestId: started.requestId, data: { version: '2.0', exportDate: 'now', data: {} } });
    expect(d.writes).toEqual([]);
  });
  it('blocks cross-origin navigation, credential URLs and non-web schemes without granting a native bridge', async () => {
    const d = desktop(); await d.loaded();
    const event = { preventDefault: vi.fn() };
    d.contents.emit('will-navigate', event, 'https://external.invalid/help'); expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(d.external).toHaveBeenCalledWith('https://external.invalid/help');
    event.preventDefault.mockClear(); d.contents.emit('will-redirect', event, 'file:///synthetic'); expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(d.external).toHaveBeenCalledTimes(1);
    expect(d.context.isAppURL(`https://user@mustafa.manus.space/sales`)).toBe(false);
  });
  it('cleans up a registration that resolves after unmount without leaking commands', async () => {
    const r = renderer(); let done!: (value: boolean) => void;
    r.api.bridgeReady = vi.fn(() => new Promise<boolean>(resolve => { done = resolve; }));
    const bridge = installDesktopBridge(r.options); await tick(); bridge.dispose(); done(true); await bridge.ready;
    expect(r.api.disposeBridge).toHaveBeenCalledWith(expect.any(String));
    Object.values(r.unsubs).forEach(unsubscribe => expect(unsubscribe).toHaveBeenCalledOnce());
    r.callbacks.command({ action: 'new-sale' }); expect(r.options.navigate).not.toHaveBeenCalled();
  });
});

describe('XM-16-02 print menu and popup source boundary', () => {
  it('real menu returns callback cancellation rather than early success and reports result to the active consumer', async () => {
    const d = desktop(); await d.loaded();
    const pending = d.item('طباعة').click();
    d.contents.printCallback(false, 'user cancelled'); expect((await pending).status).toBe('cancelled');
    expect(d.contents.send).toHaveBeenLastCalledWith('desktop-operation-result', expect.objectContaining({ operation: 'print', status: 'cancelled', success: false }));
  });
  it('prints a focused managed report document instead of the application behind it', async () => {
    const d = desktop(); await d.loaded();
    const child = { on: vi.fn(), close: vi.fn(), webContents: { on: vi.fn(), setWindowOpenHandler: vi.fn(), print: vi.fn((_options, callback) => callback(true)) } };
    d.context.require('electron').BrowserWindow.getFocusedWindow = () => child;
    d.contents.emit('did-create-window', child, { url: 'about:blank' });
    const value = await d.context.handlePrint(); expect(value.status).toBe('submitted');
    expect(child.webContents.print).toHaveBeenCalledOnce(); expect(d.contents.print).not.toHaveBeenCalled();
  });
});

describe('XM-16-06 / scenario 44 version negotiation and package boundary', () => {
  it('preflights the real local package without signing, native execution, building or pretending latest', () => {
    const info = releasePreflight.inspectPackage(process.cwd(), 'web-synthetic-20261224');
    expect(info).toMatchObject({ shellVersion: '1.0.0', protocolVersion: 1, nativeAcceptanceVerified: false, signedReleaseVerified: false,
      hostedBuildEnvironment: { VITE_XM_WEB_BUILD_ID: 'web-synthetic-20261224' }, fullRestoreEnabled: false });
    expect(() => releasePreflight.inspectPackage(process.cwd(), null)).toThrow('hosted web build ID');
  });
  it.each([['1.0.0', true], ['1.0.0+desktop', true], ['1.0.0-rc.1', false], ['0.99.99', false], ['2.0.0', true], ['garbage', false], ['01.0.0', false], ['1.0.0-01', false]])('minimum supported shell %s => %s', (version, supported) => {
    const state = inspectDesktopCompatibility({ shellVersion: version, protocolVersion: 1, capabilities: DESKTOP_REQUIRED_CAPABILITIES }, 'web-20261224');
    expect(state.status).toBe(supported ? 'compatible' : 'upgrade-required');
    expect(state.verifiedLatest).toBe(false);
  });
  it('requires identifiable hosted builds and rejects future protocol and higher shell floor', () => {
    const info = { shellVersion: '2.1.0', protocolVersion: 1, capabilities: DESKTOP_REQUIRED_CAPABILITIES };
    expect(inspectDesktopCompatibility(info, null).reason).toBe('web-build');
    expect(inspectDesktopCompatibility({ ...info, protocolVersion: 2 }, 'web-new').reason).toBe('protocol');
    expect(inspectDesktopCompatibility({ ...info, minimumShellVersion: '3.0.0' }, 'web-new').reason).toBe('shell-version');
    expect(inspectDesktopCompatibility(info, 'web-old').status).toBe('compatible');
    expect(inspectDesktopCompatibility(info, 'web-new').status).toBe('compatible');
  });
  it('ships main, preload and shared contract via the unchanged package file rule and enables local CJS conversion', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.main).toBe('electron/main.cjs'); expect(pkg.build.files).toContain('electron/**/*');
    expect(readFileSync('electron/contract.cjs', 'utf8')).toContain('minimumShellVersion');
    const vite = readFileSync('vite.config.ts', 'utf8'); expect(vite).toContain('../electron/contract.cjs'); expect(vite).toContain('commonjsOptions');
    const preload = readFileSync('electron/preload.cjs', 'utf8'); expect(preload).toContain("ipcRenderer.send('restore-data-ready', result)");
  });
});
