import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as path from 'node:path';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const evidence = require('../electron/v5desktop-evidence.cjs');
const contract = require('../electron/contract.cjs');
const nativeCode = readFileSync('electron/v5desktop-native.cjs', 'utf8');
const ps = readFileSync('electron/v5desktop-windows.ps1', 'utf8');
const nonce = 'e'.repeat(64);
const expectedEffects = { saleMinor: 10000, cashMinor: 7000, debtMinor: 3000, bankMinor: 0, inventoryUnits: -1, allocationMinor: 10000 };
const context: any = { runId: 'closure-desktop-unit', nonce, sequence: 1, requestId: 'lab-1', databaseId: 'xm_v4desktop_source',
  restoreDatabaseId: 'xm_v4desktop_restore', storeId: 'synthetic-store', currency: 'IQD', operationId: 'operation-original', cut: 'after', expectedEffects };
function proof(patch: any = {}): any {
  return { format: 'xm-v5desktop-lab-proof-v1', ...context, fixture: 'actual-application-synthetic-data',
    syntheticDataOnly: true, automated: true, observed: true, provider: 'unit-only-controller', observationId: 'unit-observation',
    writeConnectionId: 'unit-writer', readConnectionId: 'unit-reader', independentRead: true, afterBarrier: true,
    state: 'held', responseDelivered: false, committed: true, barrierId: 'original-barrier', receiptId: 'original-receipt',
    effects: { ...expectedEffects }, automaticReplayObserved: false, commitCount: 1, originalOperationId: context.operationId,
    financialFieldsCompared: true, relationshipsCompared: true, allocationsCompared: true, operationReceiptsCompared: true, ...patch };
}
function archiveProof(): any {
  const archive = { format: 'xm-independent-recovery', schemaVersion: 1, backupId: 'synthetic-backup',
    sourceDatabaseId: context.databaseId, sourceStoreId: context.storeId, manifest: { requiredTables: ['syntheticRows'] },
    snapshot: { syntheticRows: { count: 1, rows: [{ id: 'unit-row' }] } } };
  const receipt = { requestId: 'native-restore-1', backupId: archive.backupId, sourceDatabaseId: context.databaseId,
    storeId: context.storeId, committed: true, independentEmptyTarget: true, recoveryId: 'unit-recovery',
    destinationDatabaseId: context.restoreDatabaseId, writeConnectionId: 'recovery-writer', targetReservationId: 'reserved-empty' };
  const reconciliation = { recoveryId: receipt.recoveryId, backupId: archive.backupId, storeId: context.storeId,
    targetReservationId: receipt.targetReservationId, sourceDatabaseId: context.databaseId, destinationDatabaseId: context.restoreDatabaseId,
    afterCommit: true, independentRead: true, readConnectionId: 'restore-reader', sourceReadConnectionId: 'source-reader',
    status: 'passed', checks: Object.fromEntries(contract.reconciliationChecks.map((key: string) => [key, true])) };
  return proof({ archive, receipt, reconciliation, attachments: [{ id: 'unit-attachment', sourceSha256: 'b'.repeat(64),
    restoredSha256: 'b'.repeat(64), contentCompared: true, referenceCompared: true, reopened: true }] });
}

describe('Closure desktop financial evidence guards (offline unit fixtures, not native acceptance)', () => {
  it('retains valid sale and independent recovery contracts', () => {
    expect(evidence.validExpected(expectedEffects)).toBe(true);
    expect(evidence.barrier(proof(), context)).toBe(true);
    expect(evidence.posRecovery(proof(), context, 'before-retry')).toBe(true);
    expect(evidence.recovery(archiveProof(), { ...context, nativeRequestId: 'native-restore-1' })).toBe(true);
  });
  it.each([
    { cashMinor: -100, debtMinor: 10100 }, { bankMinor: -100, cashMinor: 7100 },
    { debtMinor: -100, cashMinor: 10100 }, { inventoryUnits: 1 }, { allocationMinor: -1 },
    { cashMinor: Number.MAX_SAFE_INTEGER, debtMinor: Number.MAX_SAFE_INTEGER },
  ])('rejects an impossible or wrong-direction sale expectation %#', patch => {
    expect(evidence.validExpected({ ...expectedEffects, ...patch })).toBe(false);
  });
  it.each([
    { runId: undefined }, { nonce: undefined }, { nonce: 'not-a-run-nonce' }, { sequence: undefined },
    { sequence: 0, requestId: 'lab-0' }, { sequence: 129, requestId: 'lab-129' }, { requestId: 'lab-2' },
    { databaseId: undefined }, { databaseId: '../production' },
  ])('rejects equally malformed expected and observed lab identity %#', patch => {
    expect(evidence.identity(proof(patch), { ...context, ...patch })).toBe(false);
  });
  it.each([{ storeId: undefined }, { storeId: '../other' }, { currency: undefined }, { currency: 'iqd' }])
    ('does not let matching missing/invalid operation scope count as evidence %#', patch => {
      const p = proof(patch), c = { ...context, ...patch };
      expect(evidence.barrier(p, c)).toBe(false);
      expect(evidence.posRecovery(p, c, 'after-retry')).toBe(false);
    });
  it.each(['before-retry', 'after-retry'])('rejects opposite-cut recovery evidence at %s', stage => {
    expect(evidence.posRecovery(proof({ cut: 'before' }), context, stage)).toBe(false);
  });
  it('preserves the legacy POS proof without echoed cut but requires it for collection', () => {
    const p = proof(); delete p.cut;
    expect(evidence.posRecovery(p, context, 'after-retry')).toBe(true);
    const collectionEffects = { saleMinor: 0, cashMinor: 2000, debtMinor: -3000, bankMinor: 1000, inventoryUnits: 0, allocationMinor: 3000 };
    const c = { ...context, operationKind: 'collection', collectionType: 'debt', accountId: 'unit-account', expectedEffects: collectionEffects };
    const observed = { ...p, operationKind: 'collection', collectionType: 'debt', accountId: 'unit-account', effects: collectionEffects };
    expect(evidence.collectionRecovery({ ...observed, cut: 'after' }, c, 'after-retry')).toBe(true);
    expect(evidence.collectionRecovery(observed, c, 'after-retry')).toBe(false);
  });
  it('rejects an internally consistent archive, receipt and reconciliation for a different store', () => {
    const p = archiveProof();
    p.archive.sourceStoreId = p.receipt.storeId = p.reconciliation.storeId = 'foreign-store';
    expect(contract.validRecoveryReceipt(p.receipt, 'native-restore-1', p.archive)).toBe(true);
    expect(contract.validReconciliation(p.reconciliation, p.receipt)).toBe(true);
    expect(evidence.recovery(p, { ...context, nativeRequestId: 'native-restore-1' })).toBe(false);
  });
  it('requires the native restore request rather than matching two missing request IDs', () => {
    const p = archiveProof(); delete p.receipt.requestId;
    expect(evidence.recovery(p, context)).toBe(false);
  });
  it.each(['duplicate', 'null', 'changed-content', 'not-reopened'])('rejects unusable attachment evidence: %s', defect => {
    const p = archiveProof();
    if (defect === 'duplicate') p.attachments.push({ ...p.attachments[0] });
    if (defect === 'null') p.attachments.push(null);
    if (defect === 'changed-content') p.attachments[0].restoredSha256 = 'c'.repeat(64);
    if (defect === 'not-reopened') p.attachments[0].reopened = false;
    expect(evidence.recovery(p, { ...context, nativeRequestId: 'native-restore-1' })).toBe(false);
  });
  it('never promotes complete self-reported case rows to physical/install/signing acceptance', () => {
    const rows = evidence.summary([]).cases.map((c: any) => ({ id: c.id, status: 'passed', automated: true, evidence: ['claimed-reference'] }));
    expect(evidence.summary(rows)).toMatchObject({ reportedCasesPassed: true, accepted: false,
      hardwarePrintingVerified: false, installedUpgradeVerified: false, signingVerified: false, offlinePosting: false });
  });
});

// A Map-backed filesystem and stub webContents: no disk artifacts, Electron, network, DB or printer.
function nativeVM(change: 'none' | 'route' | 'build' | 'window' | 'lease') {
  const root = '/unit-closure-desktop', directory = `${root}/automation`;
  const files = new Map<string, string>([[`${directory}/controller.json`, JSON.stringify({ format: 'xm-v5desktop-controller-v1',
    runId: context.runId, nonce, syntheticDataOnly: true })]]);
  const fs = { existsSync: (f: string) => files.has(f), lstatSync: (f: string) => ({ isSymbolicLink: () => false,
    isDirectory: () => f === directory, isFile: () => f !== directory, size: Buffer.byteLength(files.get(f) || '') }),
    realpathSync: (f: string) => f, readFileSync: (f: string) => files.get(f),
    openSync: (f: string) => { if (files.has(f)) throw Error('EEXIST'); return f; },
    writeFileSync: (f: string, value: string) => files.set(f, value), fsyncSync: vi.fn(), closeSync: vi.fn() };
  let url = 'http://127.0.0.1:3214/sales', replacement = false;
  const bridge = { webBuildId: 'unit-candidate', negotiatedCapabilities: [...contract.requiredCapabilities] };
  const contents = { getURL: () => url, sendInputEvent: vi.fn(), insertText: vi.fn(), executeJavaScript: vi.fn(async () => {
    if (change === 'route') url = 'http://127.0.0.1:3214/debts';
    if (change === 'build') bridge.webBuildId = 'unit-replaced';
    if (change === 'window') replacement = true;
    if (change === 'lease') bridge.negotiatedCapabilities = [];
    return { x: 1, y: 1, value: 'unit-saved-draft' };
  }) };
  const window = { webContents: contents, isDestroyed: () => false, focus: vi.fn() };
  const hooks = { getWindow: () => replacement ? { ...window } : window, getBridgeInfo: () => bridge,
    isAppURL: (u: string) => u.startsWith('http://127.0.0.1:3214/') };
  const module = { exports: {} as any };
  runInNewContext(nativeCode, { module, Buffer, process: { platform: 'win32' },
    setTimeout: () => ({ unref() {} }), clearTimeout() {}, require: (name: string) => {
      if (name === 'node:fs') return fs; if (name === 'node:path') return path;
      if (name === './contract.cjs') return contract; if (name === './v5desktop-evidence.cjs') return evidence;
      throw Error('Unexpected offline import');
    } });
  const app = Object.assign(new EventEmitter(), { quit: vi.fn() });
  return { contents, async send(verb: string) {
    files.set(`${directory}/command.1.json`, JSON.stringify({ runId: context.runId, nonce, sequence: 1, verb,
      parameters: { selector: '#unit-target', value: 'XM-V5-UNIT' } }));
    module.exports.configure({ root, runId: context.runId }, app,
      { XM_V5_DESKTOP_AUTOMATION: '1', XM_V5_DESKTOP_CONSENT: 'AUTOMATE-ISOLATED-SYNTHETIC' }).attach(hooks);
    for (let i = 0; i < 40; i++) await Promise.resolve();
    return JSON.parse(files.get(`${directory}/result.1.json`)!);
  } };
}
describe('Closure native document guards (VM only)', () => {
  it.each(['read', 'click', 'fill'])('keeps a stable actual document usable for %s', async verb => {
    expect(await nativeVM('none').send(verb)).not.toHaveProperty('error');
  });
  it.each(['route', 'build', 'window', 'lease'] as const)('rejects document %s changed while resolving any target', async change => {
    for (const verb of ['read', 'click', 'fill']) {
      const vm = nativeVM(change);
      expect(await vm.send(verb)).toHaveProperty('error', 'NATIVE_COMMAND_FAILED');
      expect(vm.contents.sendInputEvent).not.toHaveBeenCalled();
      expect(vm.contents.insertText).not.toHaveBeenCalled();
    }
  });
});

describe('Closure Windows runner guards (static inspection, NOT Windows execution)', () => {
  it('hash-pins the transitive evidence compatibility dependency', () => {
    expect(ps).toContain("'v5desktop-evidence.cjs','compatibility-gates.cjs'");
  });
  it('rejects case-insensitively identical SQL targets and identifiers over 64 bytes', () => {
    expect(ps).toContain('$marker.databaseId -ieq $marker.restoreDatabaseId');
    expect(ps).toContain("'^xm_v4desktop_[A-Za-z0-9_]{1,51}$'");
  });
  it('checks the actual candidate after restart before the only explicit POS retry', () => {
    const start = ps.indexOf("Case ('pos-'+$cut+'-recovery')");
    const end = ps.indexOf("# Collection is a distinct financial workflow", start);
    const recovery = ps.slice(start, end);
    expect(recovery.indexOf('POS restart application/build unavailable; no retry.')).toBeLessThan(recovery.indexOf("Verify-Lab 'pos'"));
    expect(recovery).toContain('$native.bridge.webBuildId -cne $planValue.webs[1].id');
    expect(recovery.indexOf("'reconcile-pos-before-retry'")).toBeLessThan(recovery.indexOf('selector=$planValue.retrySelector'));
  });
  it('binds both independent network observations to a nonempty original operation', () => {
    const body = ps.slice(ps.indexOf("Case 'network-interruption'"), ps.indexOf('# Source A -> B -> A'));
    const binding = body.indexOf('$ctx.operationId=$operation.value');
    expect(binding).toBeGreaterThan(0);
    expect(binding).toBeLessThan(body.indexOf("'capture-network-restart-baseline'"));
    expect(body).toContain('Network recovery application/build unavailable.');
  });
  it('lists unexecuted external/hardware/keyboard checks without fake success or forbidden operations', () => {
    for (const name of ['physical-print-output', 'printer-disconnection', 'installed-install-upgrade-rollback', 'approved-signing', 'keyboard-shortcuts']) {
      expect(ps).toContain(name);
    }
    expect(ps).toContain("externalAcceptance='BLOCKED_BY_ENVIRONMENT'");
    expect(ps).toContain('accepted=$false');
    expect(ps).not.toMatch(/\b(Remove-Item|Stop-Process|taskkill|msiexec|Invoke-WebRequest|Set-NetFirewallRule|SendKeys|Install-Module)\b/);
  });
});
