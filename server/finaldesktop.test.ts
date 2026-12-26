import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as path from 'node:path';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const gates = require('../electron/v6external.cjs');
const evidence = require('../electron/v5desktop-evidence.cjs');
const contract = require('../electron/contract.cjs');
const nonce = 'd'.repeat(64);
const sale = { saleMinor: 10000, cashMinor: 7000, debtMinor: 3000, bankMinor: 0, inventoryUnits: -1, allocationMinor: 10000 };
const collectionEffects = { saleMinor: 0, cashMinor: 2000, debtMinor: -3000, bankMinor: 1000, inventoryUnits: 0, allocationMinor: 3000 };
const marker = { format: 'xm-v4desktop-isolation-v1', runId: 'final-desktop-unit', isolatedBackend: true, syntheticDataOnly: true,
  databaseId: 'xm_v4desktop_unit_source', restoreDatabaseId: 'xm_v4desktop_unit_restore', origin: 'http://127.0.0.1:3214' };
const controllerIdentity = { format: 'xm-v5desktop-controller-v1', runId: marker.runId, nonce, syntheticDataOnly: true };
const plan: any = { format: 'xm-v5desktop-plan-v1', syntheticDataOnly: true, storeId: 'unit-store', currency: 'IQD', expectedEffects: sale,
  collection: { type: 'debt', accountId: 'unit-account', expectedEffects: collectionEffects, retrySelector: '#collection-retry',
    submitSelector: '#collection-submit', draftSelector: '#collection-draft', operationSelector: '#collection-operation' },
  releases: [{ id: 'previous', version: '1.0.0' }, { id: 'candidate', version: '2.0.0', executable: 'C:\\XM-Lab\\approved\\electron.exe' }],
  webs: [{ id: 'web-previous', protocolVersion: 1 }, { id: 'web-candidate', protocolVersion: 1 }] };
const scope = gates.assertIsolation(marker, controllerIdentity, plan);
const zeros = Object.fromEntries(evidence.EFFECTS.map((k: string) => [k, 0]));
function command(verb: string, cut = 'after', sequence = 1, patch: any = {}): any {
  return { format: 'xm-v5desktop-lab-command-v1', runId: marker.runId, nonce, sequence, requestId: `lab-${sequence}`, verb,
    context: { databaseId: marker.databaseId, restoreDatabaseId: marker.restoreDatabaseId, storeId: plan.storeId, currency: plan.currency,
      expectedEffects: { ...collectionEffects }, requestId: `lab-${sequence}`, operationKind: 'collection', collectionType: 'debt',
      accountId: 'unit-account', operationId: `collection-${cut}`, cut, ...patch } };
}
function proof(c: any, patch: any = {}): any {
  return { format: 'xm-v5desktop-lab-proof-v1', runId: marker.runId, nonce, sequence: c.sequence, requestId: c.requestId,
    databaseId: marker.databaseId, restoreDatabaseId: marker.restoreDatabaseId, storeId: plan.storeId, currency: plan.currency,
    fixture: 'actual-application-synthetic-data', syntheticDataOnly: true, automated: true, observed: true,
    provider: 'unit-test-only-controller', observationId: `unit-observation-${c.sequence}`, writeConnectionId: 'unit-writer', readConnectionId: 'unit-reader',
    independentRead: true, afterBarrier: true, operationKind: 'collection', collectionType: 'debt', accountId: 'unit-account',
    operationId: c.context.operationId, cut: c.context.cut, state: 'held', responseDelivered: false, committed: c.context.cut === 'after',
    barrierId: `unit-barrier-${c.context.cut}`, effects: c.context.cut === 'after' ? { ...collectionEffects } : { ...zeros },
    receiptId: c.context.cut === 'after' ? 'unit-receipt-original' : null, ...patch };
}
function recoveryProof(c: any, stage: string, patch: any = {}): any {
  const committed = stage === 'after-retry' || c.context.cut === 'after';
  return proof(c, { originalOperationId: c.context.operationId, automaticReplayObserved: false, commitCount: committed ? 1 : 0,
    effects: committed ? { ...collectionEffects } : { ...zeros }, receiptId: committed ? 'unit-receipt-original' : null,
    financialFieldsCompared: true, relationshipsCompared: true, allocationsCompared: true, operationReceiptsCompared: true, ...patch });
}
function acknowledged(c: any, p: any, nativeSequence: number, kind: string, stage = ''): any {
  return { command: { runId: marker.runId, nonce, sequence: nativeSequence, verb: 'verify',
      parameters: { kind, stage, scenario: c.verb, labSequence: c.sequence, context: { ...c.context } } },
    result: { format: 'xm-v5desktop-result-v1', runId: marker.runId, nonce, sequence: nativeSequence,
      result: { verified: true, observationId: p.observationId } }, labCommand: c, proof: p };
}
function interruption(c: any, p: any): any {
  return { interruption: { format: 'xm-v6desktop-owned-interruption-v1', runId: marker.runId, nonce, operationKind: 'collection',
    operationId: c.context.operationId, cut: c.context.cut, observationId: p.observationId, exitConfirmed: true,
    pid: 201, started: '638700000000000000', binary: 'C:\\XM-Lab\\approved\\electron.exe' } };
}
function nativeRecord(verb: string, parameters: any, result: any, sequence: number): any {
  return { command: { runId: marker.runId, nonce, sequence, verb, parameters },
    result: { format: 'xm-v5desktop-result-v1', runId: marker.runId, nonce, sequence, result } };
}
function inputRecords(c: any): any[] {
  return [nativeRecord('read', { selector: plan.collection.draftSelector }, { value: 'unit-saved-draft' }, 1),
    nativeRecord('read', { selector: plan.collection.operationSelector }, { value: c.context.operationId }, 2),
    nativeRecord('flush', {}, { status: 'profile-flushed' }, 3),
    nativeRecord('click', { selector: plan.collection.submitSelector }, { status: 'input-dispatched' }, 4)];
}
function scenarioProof(c: any): any {
  return proof(c, { scenario: c.verb, exclusiveRun: true, noProductionCredentials: true, noLivePaymentProviders: true,
    isolatedRestoreTarget: true, checks: Object.fromEntries(evidence.SCENARIOS[c.verb].map((k: string) => [k, true])) });
}
const report: any = { format: 'xm-v5desktop-acceptance-v1', runId: marker.runId, platform: 'win32',
  fixture: 'actual-application-synthetic-data', offlinePosting: false, upgradeScope: 'approved-source-runtime-switch', compatibilityMatrix: [], cases: [] };
function status(id: string, references: string[], records: any[], override: any = {}): string {
  return gates.windowsReport({ ...report, cases: [{ id, status: 'passed', automated: true, evidence: references }], ...override }, plan, scope, records)
    .cases.find((r: any) => r.id === id).status;
}
function recoveryRecords(cut = 'after'): any[] {
  const held = command(`await-collection-${cut}-barrier`, cut, 1);
  const release = command('release-collection-barrier', cut, 2);
  const prior = command('reconcile-collection-before-retry', cut, 3);
  const final = command('reconcile-collection-after-explicit-retry', cut, 4);
  return [acknowledged(held, proof(held), 10, 'collection-barrier'), interruption(held, proof(held)),
    acknowledged(release, scenarioProof(release), 11, 'attest'),
    acknowledged(prior, recoveryProof(prior, 'before-retry'), 14, 'collection', 'before-retry'),
    nativeRecord('click', { selector: plan.collection.retrySelector }, { status: 'input-dispatched', financialSuccess: false }, 15),
    acknowledged(final, recoveryProof(final, 'after-retry'), 16, 'collection', 'after-retry'), ...inputRecords(held),
    nativeRecord('read', { selector: plan.collection.draftSelector }, { value: 'unit-saved-draft' }, 12),
    nativeRecord('read', { selector: plan.collection.operationSelector }, { value: held.context.operationId }, 13)];
}

describe('Final desktop: offline contract tests only, never real Windows/SQL acceptance', () => {
  it('preserves the original exported set and adds mandatory collection cases without TiDB', () => {
    expect(gates.WINDOWS_CASES).toHaveLength(15);
    expect(gates.COLLECTION_CASES).toHaveLength(4);
    expect(gates.REQUIRED_WINDOWS_CASES).toHaveLength(19);
    expect(gates.REQUIRED_WINDOWS_CASES).not.toContain('tidb-compatibility');
    expect(evidence.summary([]).cases.filter((r: any) => r.id.startsWith('collection-')).every((r: any) => r.status === 'BLOCKED_BY_ENVIRONMENT')).toBe(true);
  });
  it('accepts a balanced receivable collection but never as a sale', () => {
    expect(evidence.validCollectionExpected(collectionEffects)).toBe(true);
    expect(evidence.validExpected(collectionEffects)).toBe(false);
    expect(evidence.validCollectionExpected(sale)).toBe(false);
    expect(Object.isFrozen(scope.collection.expectedEffects)).toBe(true);
    expect(Object.isFrozen(scope.expectedEffects)).toBe(true);
  });
  it('supports installment collection with its own approved contract account', () => {
    const installmentPlan = { ...plan, collection: { ...plan.collection, type: 'installment', accountId: 'unit-contract' } };
    const s = gates.assertIsolation(marker, controllerIdentity, installmentPlan);
    const c = command('await-collection-after-barrier', 'after', 1, { collectionType: 'installment', accountId: 'unit-contract' });
    expect(gates.verifyProof(c, proof(c, { collectionType: 'installment', accountId: 'unit-contract' }), s, 1)).toBe(true);
    expect(gates.verifyProof(c, proof(c), s, 1)).toBe(false);
  });
  it.each([{ saleMinor: 1 }, { inventoryUnits: -1 }, { cashMinor: -1 }, { debtMinor: 3000 }, { allocationMinor: 2999 },
    { bankMinor: 1.5 }, { cashMinor: 0, bankMinor: 0 }, { cashMinor: Number.MAX_SAFE_INTEGER, bankMinor: Number.MAX_SAFE_INTEGER }])
    ('rejects invalid collection effects %#', patch => expect(evidence.validCollectionExpected({ ...collectionEffects, ...patch })).toBe(false));
  it.each([{ type: 'pos' }, { accountId: '../production' }, { expectedEffects: sale }, { expectedEffects: { ...collectionEffects, inventoryUnits: 1 } }])
    ('rejects unapproved collection plan %#', patch => expect(() => gates.assertIsolation(marker, controllerIdentity,
      { ...plan, collection: { ...plan.collection, ...patch } })).toThrow('INVALID_COLLECTION_PLAN'));
  it('allows a legacy POS plan but leaves collection evidence unavailable', () => {
    const legacy = { ...plan }; delete legacy.collection;
    const s = gates.assertIsolation(marker, controllerIdentity, legacy);
    expect(() => gates.validateCommand(command('await-collection-after-barrier'), s, 1)).toThrow();
    const c = command('await-pos-after-barrier', 'after', 1, { expectedEffects: sale, operationKind: 'pos' });
    const p = proof(c, { operationKind: 'pos', effects: sale });
    expect(gates.verifyProof(c, p, s, 1)).toBe(true);
  });
  it.each(['before', 'after'])('requires a held collection barrier at the exact %s cut', cut => {
    const c = command(`await-collection-${cut}-barrier`, cut);
    expect(gates.verifyProof(c, proof(c), scope, 1)).toBe(true);
    expect(evidence.barrier(proof(c), { ...c.context, runId: marker.runId, nonce, sequence: 1 })).toBe(false);
    expect(gates.verifyProof(c, proof(c, { operationKind: 'pos' }), scope, 1)).toBe(false);
    expect(gates.verifyProof(c, proof(c, { responseDelivered: true }), scope, 1)).toBe(false);
  });
  it.each([{ operationKind: 'pos' }, { collectionType: 'installment' }, { accountId: 'other-account' }, { cut: 'before' },
    { operationId: null }, { expectedEffects: sale }])('rejects foreign collection command scope %#', patch => {
      expect(() => gates.validateCommand(command('await-collection-after-barrier', 'after', 1, patch), scope, 1)).toThrow();
    });
  it.each([{ accountId: 'other-account' }, { collectionType: 'installment' }, { independentRead: false }, { provider: 'manual' },
    { readConnectionId: 'unit-writer' }, { committed: false }, { receiptId: null }, { effects: sale }, { operationId: 'pos-operation' }])
    ('rejects mismatched or fabricated collection proof %#', patch => {
      const c = command('await-collection-after-barrier');
      expect(gates.verifyProof(c, proof(c, patch), scope, 1)).toBe(false);
    });
  it('requires a specific collection identity while arming and releasing barriers', () => {
    const c = command('release-collection-barrier');
    expect(gates.verifyProof(c, scenarioProof(c), scope, 1)).toBe(true);
    expect(gates.verifyProof(c, { ...scenarioProof(c), accountId: 'another-account' }, scope, 1)).toBe(false);
    expect(gates.verifyProof(c, { ...scenarioProof(c), cut: 'before' }, scope, 1)).toBe(false);
  });
  it.each(['before', 'after'])('reconciles collection before explicit retry at the %s cut', cut => {
    const c = command('reconcile-collection-before-retry', cut);
    const p = recoveryProof(c, 'before-retry');
    expect(gates.verifyProof(c, p, scope, 1)).toBe(true);
    expect(p.commitCount).toBe(cut === 'before' ? 0 : 1);
    expect(p.effects.inventoryUnits).toBe(0);
  });
  it.each([{ commitCount: 2 }, { automaticReplayObserved: true }, { originalOperationId: 'other' }, { allocationsCompared: false },
    { operationReceiptsCompared: false }, { relationshipsCompared: false }, { financialFieldsCompared: false }, { receiptId: 'new-receipt' }])
    ('rejects duplicate/replayed/lost collection receipt %#', patch => {
      const c = command('reconcile-collection-after-explicit-retry', 'after', 1, { receiptId: 'unit-receipt-original' });
      expect(gates.verifyProof(c, recoveryProof(c, 'after-retry', patch), scope, 1)).toBe(false);
    });
  it('does not accept a collection proof as a POS recovery even through the legacy API', () => {
    const c = command('reconcile-collection-after-explicit-retry');
    const context = { ...c.context, runId: marker.runId, nonce, sequence: 1 };
    expect(evidence.collectionRecovery(recoveryProof(c, 'after-retry'), context, 'after-retry')).toBe(true);
    expect(evidence.posRecovery(recoveryProof(c, 'after-retry'), context, 'after-retry')).toBe(false);
  });
  it('requires actual owned-process exit evidence, not just a held collection barrier', () => {
    const c = command('await-collection-after-barrier'), p = proof(c), r = acknowledged(c, p, 10, 'collection-barrier');
    expect(status('collection-after-interruption', [p.observationId], [r])).toBe('BLOCKED_BY_ENVIRONMENT');
    expect(status('collection-after-interruption', [p.observationId], [r, interruption(c, p), ...inputRecords(c)])).toBe('passed');
    const wrong = interruption(c, p); wrong.interruption.exitConfirmed = false;
    expect(status('collection-after-interruption', [p.observationId], [r, wrong, ...inputRecords(c)])).toBe('BLOCKED_BY_ENVIRONMENT');
    expect(status('pos-after-interruption', [p.observationId], [r, interruption(c, p)])).toBe('BLOCKED_BY_ENVIRONMENT');
  });
  it.each(['before', 'after'])('binds %s collection recovery to interruption, release, independent read and one explicit retry', cut => {
    const records = recoveryRecords(cut), refs = ['unit-observation-3', 'unit-observation-4'];
    expect(status(`collection-${cut}-recovery`, refs, records)).toBe('passed');
    for (const index of records.map((_r, i) => i)) {
      expect(status(`collection-${cut}-recovery`, refs, records.filter((_r, i) => i !== index))).toBe('BLOCKED_BY_ENVIRONMENT');
    }
  });
  it.each(['accountId', 'collectionType', 'operationId', 'receiptId', 'requestId'])('binds native acknowledgment context %s', key => {
    const records = recoveryRecords();
    records[3].command.parameters.context[key] = 'foreign';
    expect(status('collection-after-recovery', ['unit-observation-3', 'unit-observation-4'], records)).toBe('BLOCKED_BY_ENVIRONMENT');
  });
  it('rejects native POS kind, altered expectations, a changed receipt and a retry before reconciliation', () => {
    for (const mutate of [
      (r: any[]) => { r[3].command.parameters.kind = 'pos'; },
      (r: any[]) => { r[3].command.parameters.context.expectedEffects = sale; },
      (r: any[]) => { r[5].proof.receiptId = 'replacement'; },
      (r: any[]) => { r[4].command.sequence = 2; r[4].result.sequence = 2; },
      (r: any[]) => { r[5].labCommand.context.operationId = 'other'; r[5].proof.operationId = 'other'; r[5].proof.originalOperationId = 'other'; },
      (r: any[]) => { r[10].result.result.value = 'different-draft'; },
      (r: any[]) => { r.push(nativeRecord('click', { selector: plan.collection.retrySelector }, { status: 'input-dispatched' }, 15)); },
      (r: any[]) => { r[1].interruption.binary = 'C:\\unapproved\\electron.exe'; },
    ]) {
      const records = recoveryRecords(); mutate(records);
      expect(status('collection-after-recovery', ['unit-observation-3', 'unit-observation-4'], records)).toBe('BLOCKED_BY_ENVIRONMENT');
    }
  });
  it('never converts offline unit fixtures into complete physical/install/signing acceptance', () => {
    const result = gates.windowsReport(report, plan, scope, recoveryRecords());
    expect(result).toMatchObject({ accepted: false, externalAcceptance: 'BLOCKED_BY_ENVIRONMENT', windowsSourceRuntimeVerified: false,
      hardwarePrintingVerified: false, installedUpgradeVerified: false, signingVerified: false, offlinePosting: false, automaticMutationReplay: false });
  });
});

function nativeVM(c: any, p: any) {
  const root = '/unit-desktop-native', directory = `${root}/automation`;
  const files = new Map<string, string>([[`${directory}/controller.json`, JSON.stringify(controllerIdentity)],
    [`${directory}/lab.result.${c.sequence}.json`, JSON.stringify(p)]]);
  const fs = { existsSync: (f: string) => files.has(f), lstatSync: (f: string) => ({ isSymbolicLink: () => false,
      isDirectory: () => f === directory, isFile: () => f !== directory, size: Buffer.byteLength(files.get(f) || '') }),
    realpathSync: (f: string) => f, readFileSync: (f: string) => files.get(f), openSync: (f: string) => { if (files.has(f)) throw Error('EEXIST'); return f; },
    writeFileSync: (f: string, value: string) => files.set(f, value), fsyncSync: vi.fn(), closeSync: vi.fn() };
  const module = { exports: {} as any };
  runInNewContext(readFileSync('electron/v5desktop-native.cjs', 'utf8'), { module, Buffer, URL, process: { platform: 'win32' },
    setTimeout: () => ({ unref() {} }), clearTimeout() {}, require: (name: string) => {
      if (name === 'node:fs') return fs; if (name === 'node:path') return path;
      if (name === './contract.cjs') return contract; if (name === './v5desktop-evidence.cjs') return evidence;
      throw Error('Unexpected unit import');
    } });
  const app = Object.assign(new EventEmitter(), { isPackaged: false, getName: () => 'unit-only', quit: vi.fn() });
  return { async send(kind: string, stage = '') {
    files.set(`${directory}/command.1.json`, JSON.stringify({ runId: marker.runId, nonce, sequence: 1, verb: 'verify',
      parameters: { kind, stage, labSequence: c.sequence, context: c.context } }));
    module.exports.configure({ root, runId: marker.runId }, app,
      { XM_V5_DESKTOP_AUTOMATION: '1', XM_V5_DESKTOP_CONSENT: 'AUTOMATE-ISOLATED-SYNTHETIC' }).attach({});
    for (let i = 0; i < 20; i++) await Promise.resolve();
    return JSON.parse(files.get(`${directory}/result.1.json`)!).result;
  } };
}
describe('Final desktop native fixed command dispatch (VM only)', () => {
  it('supports collection barrier kind and rejects a legacy POS barrier kind', async () => {
    const c = command('await-collection-after-barrier');
    expect((await nativeVM(c, proof(c)).send('collection-barrier')).verified).toBe(true);
    expect((await nativeVM(c, proof(c)).send('barrier')).verified).toBe(false);
  });
  it('supports collection recovery kind and rejects a legacy POS recovery kind', async () => {
    const c = command('reconcile-collection-after-explicit-retry');
    expect((await nativeVM(c, recoveryProof(c, 'after-retry')).send('collection', 'after-retry')).verified).toBe(true);
    expect((await nativeVM(c, recoveryProof(c, 'after-retry')).send('pos', 'after-retry')).verified).toBe(false);
  });
});

function controllerVM(observer = vi.fn()) {
  const root = '/unit-final-controller', control = `${root}/automation`, adapterFile = '/unit-approved/adapter.cjs';
  const files = new Map<string, string>([[`${root}/XM-V4-DISPOSABLE.json`, JSON.stringify(marker)],
    [`${control}/controller.json`, JSON.stringify(controllerIdentity)], [`${control}/plan.json`, JSON.stringify(plan)]]);
  const writes: any[] = [], loaded = vi.fn();
  const c = command('await-collection-after-barrier');
  const fs = { existsSync: (f: string) => files.has(f) || f === `${control}/lab.command.1.json`,
    readdirSync: () => ['controller.json', 'plan.json'], readFileSync: () => Buffer.from('unit adapter'), linkSync: vi.fn() };
  const native = { direct: () => ({ size: 12 }), readJSON: (f: string) => f === `${control}/lab.command.1.json` ? c : JSON.parse(files.get(f)!),
    writeJSON: (f: string, value: any) => { writes.push({ f, value }); files.set(f, JSON.stringify(value)); } };
  const module = { exports: {} as any };
  runInNewContext(readFileSync('scripts/remediation/v6external/controller.cjs', 'utf8'), { module, Buffer, process: { pid: 200 },
    AbortController, setTimeout, clearTimeout, require: Object.assign((name: string) => {
      if (name === 'node:fs') return fs; if (name === 'node:path') return path;
      if (name === 'node:crypto') return { createHash: () => ({ update() { return this; }, digest: () => 'b'.repeat(64) }) };
      if (name.endsWith('v5desktop-native.cjs')) return native; if (name.endsWith('v6external.cjs')) return gates;
      if (name === adapterFile) { loaded(); return { observe: observer }; } throw Error('Unexpected unit import');
    }, { main: null }) });
  return { api: module.exports, root, control, adapterFile, writes, loaded, fs, files };
}
describe('Final external controller cancellation/identity (VM only)', () => {
  it('does not load or claim a run when already cancelled', async () => {
    const f = controllerVM(), signal = new AbortController(); signal.abort();
    expect(await f.api.service(f.root, f.adapterFile, 'b'.repeat(64), 'OBSERVE-ISOLATED-SYNTHETIC', 5, signal.signal))
      .toMatchObject({ status: 'BLOCKED_BY_ENVIRONMENT', accepted: false, processed: 0 });
    expect(f.loaded).not.toHaveBeenCalled(); expect(f.writes).toHaveLength(0);
  });
  it('freezes nested command expectations before observing once and rejects invalid proof without publication', async () => {
    const observe = vi.fn(async (c: any, s: any) => {
      expect(Object.isFrozen(c)).toBe(true); expect(Object.isFrozen(c.context)).toBe(true);
      expect(Object.isFrozen(c.context.expectedEffects)).toBe(true); expect(Object.isFrozen(s.collection.expectedEffects)).toBe(true);
      return { provider: 'manual' };
    });
    const f = controllerVM(observe);
    await expect(f.api.service(f.root, f.adapterFile, 'b'.repeat(64), 'OBSERVE-ISOLATED-SYNTHETIC', 5)).rejects.toThrow('INDEPENDENT_PROOF_REJECTED');
    expect(observe).toHaveBeenCalledOnce(); expect(f.fs.linkSync).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(1); expect(f.writes[0].value.accepted).toBe(false);
  });
  it('reads append-only owned interruption records into report verification', () => {
    const f = controllerVM(), c = command('await-collection-after-barrier'), p = proof(c), r = acknowledged(c, p, 10, 'collection-barrier');
    f.files.set(`${f.control}/acceptance.json`, JSON.stringify({ ...report,
      cases: [{ id: 'collection-after-interruption', status: 'passed', automated: true, evidence: [p.observationId] }] }));
    f.files.set(`${f.control}/command.10.json`, JSON.stringify(r.command));
    f.files.set(`${f.control}/result.10.json`, JSON.stringify(r.result));
    for (const input of inputRecords(c)) {
      f.files.set(`${f.control}/command.${input.command.sequence}.json`, JSON.stringify(input.command));
      f.files.set(`${f.control}/result.${input.command.sequence}.json`, JSON.stringify(input.result));
    }
    f.files.set(`${f.control}/lab.result.1.json`, JSON.stringify(p));
    f.files.set(`${f.control}/interruption.2.json`, JSON.stringify(interruption(c, p).interruption));
    expect(f.api.verify(f.root).cases.find((row: any) => row.id === 'collection-after-interruption').status).toBe('passed');
  });
});

describe('Final Windows runner preparation (static checks, not Windows execution)', () => {
  it('uses separate collection inputs, exact held barrier and append-only owned-process evidence', () => {
    const ps = readFileSync('electron/v5desktop-windows.ps1', 'utf8');
    expect(ps).toContain("Verify-Lab 'collection-barrier'");
    expect(ps).toContain("Verify-Lab 'collection' $ctx 'reconcile-collection-before-retry'");
    expect(ps).toContain('selector=$collection.submitSelector');
    expect(ps).toContain('selector=$collection.retrySelector');
    expect(ps).toContain('xm-v6desktop-owned-interruption-v1');
    expect(ps).toContain('Collection recovery failed; further mutations denied.');
    expect(ps).not.toMatch(/\b(Remove-Item|Stop-Process|taskkill|msiexec|Invoke-WebRequest|Set-NetFirewallRule|SendKeys|Install-Module)\b/);
    expect(ps).not.toContain('webContents.print =');
  });
});
