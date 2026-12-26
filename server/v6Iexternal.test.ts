import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import * as path from 'node:path';
const require = createRequire(import.meta.url);
const gates = require('../electron/v6external.cjs');
const v5 = require('../electron/v5desktop-evidence.cjs');
const contract = require('../electron/contract.cjs');
const tidb = require('../scripts/remediation/v6external/tidb.cjs');
const nonce = 'a'.repeat(64);
const effects = { saleMinor: 10000, cashMinor: 7000, debtMinor: 3000, bankMinor: 0, inventoryUnits: -1, allocationMinor: 10000 };
const marker = { format: 'xm-v4desktop-isolation-v1', runId: 'run-v6I', isolatedBackend: true, syntheticDataOnly: true,
  databaseId: 'xm_v4desktop_source', restoreDatabaseId: 'xm_v4desktop_restore', origin: 'http://127.0.0.1:3214' };
const controller = { format: 'xm-v5desktop-controller-v1', runId: marker.runId, nonce, syntheticDataOnly: true };
const plan = { format: 'xm-v5desktop-plan-v1', syntheticDataOnly: true, storeId: 'synthetic-store', currency: 'IQD', expectedEffects: effects,
  releases: [{ id: 'previous', version: '1.0.0' }, { id: 'candidate', version: '2.0.0' }],
  webs: [{ id: 'web-previous', protocolVersion: 1 }, { id: 'web-candidate', protocolVersion: 1 }] };
const scope = gates.assertIsolation(marker, controller, plan);
function command(verb = 'attest-isolation', context: any = {}, sequence = 1): any {
  return { format: 'xm-v5desktop-lab-command-v1', runId: scope.runId, nonce, sequence, requestId: `lab-${sequence}`, verb,
    context: { databaseId: scope.databaseId, restoreDatabaseId: scope.restoreDatabaseId, storeId: scope.storeId,
      currency: scope.currency, expectedEffects: { ...effects }, requestId: `lab-${sequence}`, ...context } };
}
function proof(cmd = command(), patch: any = {}): any {
  return { format: 'xm-v5desktop-lab-proof-v1', runId: scope.runId, nonce, sequence: cmd.sequence, requestId: cmd.requestId,
    databaseId: scope.databaseId, restoreDatabaseId: scope.restoreDatabaseId, fixture: 'actual-application-synthetic-data',
    syntheticDataOnly: true, automated: true, provider: 'approved-lab-controller', observed: true, observationId: 'observed-v6I',
    writeConnectionId: 'writer', readConnectionId: 'reader', independentRead: true, afterBarrier: true,
    isolatedRestoreTarget: true, emptyRestoreTarget: true, exclusiveRun: true, noProductionCredentials: true,
    noLivePaymentProviders: true, scenario: cmd.verb,
    checks: Object.fromEntries((v5.SCENARIOS[cmd.verb] || []).map((id: string) => [id, true])), ...patch };
}
function nativeRecord(verb: string, parameters: any, result: any, sequence = 1): any {
  return { command: { runId: scope.runId, nonce, sequence, verb, parameters },
    result: { format: 'xm-v5desktop-result-v1', runId: scope.runId, nonce, sequence, result } };
}
function observe(shell: any, web: any): any {
  return { platform: 'win32', connection: 'app', offlinePosting: false, bridge: { onlineOnly: true, offlinePosting: false,
    shellVersion: shell.version, webBuildId: web.id, protocolVersion: 1, negotiatedCapabilities: [...contract.requiredCapabilities] } };
}
const emptyReport = { format: 'xm-v5desktop-acceptance-v1', runId: scope.runId, platform: 'win32',
  fixture: 'actual-application-synthetic-data', offlinePosting: false, upgradeScope: 'approved-source-runtime-switch', cases: [], compatibilityMatrix: [] };
describe('V6 I external contracts (offline unit tests, not external acceptance)', () => {
  it('reuses V5 case set but keeps TiDB on a separate acceptance track', () => {
    expect(gates.WINDOWS_CASES).toHaveLength(15);
    expect(gates.WINDOWS_CASES).not.toContain('tidb-compatibility');
    expect(gates.VERBS).toContain('verify-isolated-tidb-compatibility');
    expect(gates.validateCommand(command(), scope, 1).runId).toBe(scope.runId);
    expect(gates.verifyProof(command(), proof(), scope, 1)).toBe(true);
  });
  it.each([{ databaseId: 'production' }, { restoreDatabaseId: marker.databaseId.toUpperCase() }, { syntheticDataOnly: false },
    { isolatedBackend: false }, { databaseId: 'xm_v4desktop_' + 'x'.repeat(52) }, { origin: 'http://localhost:3214' },
    { origin: 'https://127.0.0.1:3214' }, { origin: 'http://127.0.0.1:80' }, { origin: 'http://127.0.0.1:3214/path' },
    { origin: 'http://user:password@127.0.0.1:3214' }])('denies unsafe marker %#', patch => {
    expect(() => gates.assertIsolation({ ...marker, ...patch }, controller, plan)).toThrow();
  });
  it.each([{ nonce: 'foreign' }, { runId: 'other' }, { syntheticDataOnly: false }])('denies foreign controller %#', patch => {
    expect(() => gates.assertIsolation(marker, { ...controller, ...patch }, plan)).toThrow();
  });
  it.each([{ currency: 'iqd' }, { storeId: '../secret' }, { expectedEffects: { ...effects, cashMinor: 1 } },
    { expectedEffects: { ...effects, allocationMinor: 1.1 } }])('denies invalid plan %#', patch => {
    expect(() => gates.assertIsolation(marker, controller, { ...plan, ...patch })).toThrow();
  });
  it.each([{ verb: 'eval' }, { nonce: 'foreign' }, { requestId: 'lab-2' }, { sequence: 2 }, { runId: 'other' }])('denies stale/arbitrary command %#', patch => {
    expect(() => gates.validateCommand({ ...command(), ...patch }, scope, 1)).toThrow();
  });
  it.each([{ databaseId: 'production' }, { restoreDatabaseId: scope.databaseId }, { storeId: 'foreign-store' },
    { currency: 'USD' }, { expectedEffects: { ...effects, bankMinor: 1 } }, { requestId: 'lab-other' }])('denies foreign scope %#', patch => {
    expect(() => gates.validateCommand(command('attest-isolation', patch), scope, 1)).toThrow();
  });
  it('requires exact operation and cut before any owned interruption or recovery', () => {
    expect(() => gates.validateCommand(command('await-pos-after-barrier'), scope, 1)).toThrow();
    expect(() => gates.validateCommand(command('await-pos-after-barrier', { cut: 'before', operationId: 'op-original' }), scope, 1)).toThrow();
    const c = command('await-pos-after-barrier', { cut: 'after', operationId: 'op-original' });
    const p = proof(c, { operationId: 'op-original', cut: 'after', state: 'held', responseDelivered: false, committed: true,
      barrierId: 'barrier-original', storeId: scope.storeId, currency: scope.currency, effects, receiptId: 'receipt-original' });
    expect(gates.verifyProof(c, p, scope, 1)).toBe(true);
    expect(gates.verifyProof(c, { ...p, receiptId: null }, scope, 1)).toBe(false);
    expect(gates.verifyProof(c, { ...p, effects: { ...effects, inventoryUnits: 0 } }, scope, 1)).toBe(false);
  });
  it.each([{ provider: 'manual' }, { independentRead: false }, { writeConnectionId: 'reader' }, { exclusiveRun: false },
    { noProductionCredentials: false }, { noLivePaymentProviders: false }, { emptyRestoreTarget: false },
    { checks: {} }, { automated: false }, { scenario: 'select-web-build' }, { requestId: 'lab-2' }])('rejects unsupported/fabricated observation %#', patch => {
    expect(gates.verifyProof(command(), proof(command(), patch), scope, 1)).toBe(false);
  });
  it('requires preserved receipt and one commit with no automatic retry', () => {
    const c = command('reconcile-pos-after-explicit-retry', { cut: 'after', operationId: 'op-original', receiptId: 'receipt-original' });
    const p = proof(c, { operationId: 'op-original', originalOperationId: 'op-original', storeId: scope.storeId, currency: scope.currency,
      automaticReplayObserved: false, commitCount: 1, receiptId: 'receipt-original', effects, financialFieldsCompared: true,
      relationshipsCompared: true, allocationsCompared: true, operationReceiptsCompared: true });
    expect(gates.verifyProof(c, p, scope, 1)).toBe(true);
    for (const patch of [{ commitCount: 2 }, { receiptId: 'new-receipt' }, { automaticReplayObserved: true }, { allocationsCompared: false }]) {
      expect(gates.verifyProof(c, { ...p, ...patch }, scope, 1)).toBe(false);
    }
  });
  it('does not turn V5 report row assertions into native or physical acceptance', () => {
    const result = gates.windowsReport({ ...emptyReport, cases: gates.WINDOWS_CASES.map((id: string) =>
      ({ id, status: 'passed', automated: true, evidence: ['manual-checkbox'] })) }, plan, scope);
    expect(result.cases.every((r: any) => r.status === 'BLOCKED_BY_ENVIRONMENT')).toBe(true);
    expect(result).toMatchObject({ accepted: false, windowsSourceRuntimeVerified: false, hardwarePrintingVerified: false,
      installedUpgradeVerified: false, signingVerified: false, offlinePosting: false, automaticMutationReplay: false, tidbAcceptance: 'SEPARATE_REQUIRED' });
  });
  it('verifies all four actual shell/web observations and rejects duplicates or missing capabilities', () => {
    const matrix = plan.releases.flatMap(shell => plan.webs.map(web => ({ shellId: shell.id, webBuildId: web.id, observed: observe(shell, web) })));
    const records = matrix.map((r: any, i: number) => nativeRecord('inspect', {}, r.observed, i + 1));
    const report = { ...emptyReport, compatibilityMatrix: matrix, cases: [{ id: 'version-compatibility', status: 'passed', automated: true, evidence: ['four-actual-pairs'] }] };
    expect(gates.windowsReport(report, plan, scope, records).cases.find((r: any) => r.id === 'version-compatibility').status).toBe('passed');
    expect(gates.windowsReport(report, plan, scope, []).errors).toContain('matrix-observation');
    const duplicate = { ...report, compatibilityMatrix: [matrix[0], matrix[0], ...matrix.slice(2)] };
    expect(gates.windowsReport(duplicate, plan, scope, records).errors).toContain('matrix-observation');
    const bad = JSON.parse(JSON.stringify(report)); bad.compatibilityMatrix[0].observed.bridge.negotiatedCapabilities = [];
    expect(gates.windowsReport(bad, plan, scope, records).errors).toContain('matrix-observation');
  });
  it('resolves only scenario-specific acknowledged lab proofs and denies forged/mismatched record context', () => {
    const c = command('await-pos-after-barrier', { cut: 'after', operationId: 'op-original' });
    const p = proof(c, { operationId: 'op-original', cut: 'after', state: 'held', responseDelivered: false, committed: true,
      barrierId: 'barrier-original', storeId: scope.storeId, currency: scope.currency, effects, receiptId: 'receipt-original' });
    const r = { ...nativeRecord('verify', { kind: 'barrier', labSequence: 1, context: c.context }, { verified: true, observationId: p.observationId }), labCommand: c, proof: p };
    const report = { ...emptyReport, cases: [{ id: 'pos-after-interruption', status: 'passed', automated: true, evidence: [p.observationId] }] };
    const status = (records: any[]) => gates.windowsReport(report, plan, scope, records).cases.find((v: any) => v.id === 'pos-after-interruption').status;
    expect(status([r])).toBe('passed');
    expect(status([{ ...r, proof: { ...p, provider: 'manual' } }])).toBe('BLOCKED_BY_ENVIRONMENT');
    expect(status([{ ...r, command: { ...r.command, parameters: { ...r.command.parameters, context: { ...c.context, operationId: 'other' } } } }])).toBe('BLOCKED_BY_ENVIRONMENT');
    const wrongRow = { ...report, cases: [{ ...report.cases[0], id: 'pos-before-interruption' }] };
    expect(gates.windowsReport(wrongRow, plan, scope, [r]).cases.find((v: any) => v.id === 'pos-before-interruption').status).toBe('BLOCKED_BY_ENVIRONMENT');
  });
  it('treats spooler submission as non-physical and requires approved enumerated printer', () => {
    const report = { ...emptyReport, cases: [{ id: 'native-print-submit', status: 'passed', automated: true, evidence: ['spooler-observed'] }] };
    const records = [nativeRecord('printers', {}, { printers: [{ name: 'approved', isDefault: true }] }),
      nativeRecord('menu', { action: 'print' }, { status: 'submitted', success: true }, 2)];
    const allowedPlan = { ...plan, allowHardwarePrint: true, defaultPrinterName: 'approved' };
    const status = (p: any) => gates.windowsReport(report, p, scope, records).cases.find((r: any) => r.id === 'native-print-submit').status;
    expect(status(allowedPlan)).toBe('passed'); expect(status(plan)).toBe('BLOCKED_BY_ENVIRONMENT');
    expect(gates.windowsReport(report, allowedPlan, scope, records).hardwarePrintingVerified).toBe(false);
  });
});
function bridgeVM(options: any = {}) {
  const root = '/lab-v6I', control = `${root}/automation`, adapterFile = '/approved/adapter.cjs';
  const commandValue = command();
  const files = new Map<string, string>([[`${root}/XM-V4-DISPOSABLE.json`, JSON.stringify(marker)],
    [`${control}/controller.json`, JSON.stringify(controller)], [`${control}/plan.json`, JSON.stringify(plan)]]);
  const writes: any[] = [], links: any[] = [];
  const io = { existsSync: (file: string) => files.has(file) || file === `${control}/lab.command.1.json`,
    readdirSync: () => options.dirty ? ['lab.result.1.json'] : ['controller.json', 'plan.json'],
    readFileSync: () => Buffer.from('approved adapter'),
    linkSync: (from: string, to: string) => { if (options.existing || files.has(to)) throw Error('EEXIST'); links.push([from, to]); files.set(to, files.get(from)!); } };
  const native = { direct: (file: string) => { if (options.indirect) throw Error('indirect'); return { size: 16 }; },
    readJSON: (file: string) => file.endsWith('lab.command.1.json') ? commandValue : JSON.parse(files.get(file)!),
    writeJSON: (file: string, value: any) => { if (files.has(file)) throw Error('EEXIST'); writes.push({ file, value }); files.set(file, JSON.stringify(value)); } };
  const signal = new AbortController();
  const adapter = { observe: vi.fn(async () => { signal.abort(); return proof(commandValue, options.badProof ? { provider: 'manual' } : {}); }) };
  // First observation is allowed; the external abort happens on the next idle loop through a microtask.
  if (!options.abortDuring) adapter.observe.mockImplementation(async () => {
    queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => signal.abort())));
    return proof(commandValue, options.badProof ? { provider: 'manual' } : {});
  });
  const module = { exports: {} as any }, required = vi.fn();
  const crypto = { createHash: () => ({ update() { return this; }, digest: () => 'b'.repeat(64) }) };
  runInNewContext(readFileSync('scripts/remediation/v6external/controller.cjs', 'utf8'), { module, Buffer, process: { pid: 200 },
    AbortController, setTimeout, clearTimeout, require: Object.assign((id: string) => {
      if (id === 'node:fs') return io; if (id === 'node:path') return path; if (id === 'node:crypto') return crypto;
      if (id.endsWith('v5desktop-native.cjs')) return native; if (id.endsWith('v6external.cjs')) return gates;
      if (id === adapterFile) { required(id); return adapter; } throw Error('unexpected require');
    }, { main: null }) });
  return { api: module.exports, root, control, adapterFile, files, writes, links, adapter, required, signal };
}
describe('V6 I bounded external bridge (VM-only filesystem and adapter)', () => {
  it('does not load an adapter without exact consent, digest and pristine ownership', async () => {
    const f = bridgeVM();
    await expect(f.api.service(f.root, f.adapterFile, 'b'.repeat(64), 'manual', 5)).rejects.toThrow();
    await expect(f.api.service(f.root, f.adapterFile, 'c'.repeat(64), 'OBSERVE-ISOLATED-SYNTHETIC', 5)).rejects.toThrow();
    expect(f.required).not.toHaveBeenCalled(); expect(f.writes).toHaveLength(0);
    const dirty = bridgeVM({ dirty: true });
    await expect(dirty.api.service(dirty.root, dirty.adapterFile, 'b'.repeat(64), 'OBSERVE-ISOLATED-SYNTHETIC', 5)).rejects.toThrow();
    expect(dirty.required).not.toHaveBeenCalled();
  });
  it('publishes append-only proofs once and preserves pending bytes with no cleanup', () => {
    const f = bridgeVM(); f.api.publish(`${f.control}/lab.result.1.json`, proof());
    expect(f.links).toEqual([[`${f.control}/lab.result.1.json.pending`, `${f.control}/lab.result.1.json`]]);
    expect(f.files.get(`${f.control}/lab.result.1.json`)).toBe(f.files.get(`${f.control}/lab.result.1.json.pending`));
    expect(() => f.api.publish(`${f.control}/lab.result.1.json`, proof())).toThrow();
    expect(f.writes).toHaveLength(1);
  });
  it('rejects oversized proof publication before any output write', () => {
    const f = bridgeVM(); expect(() => f.api.publish(`${f.control}/lab.result.1.json`, { oversized: 'x'.repeat(1048576) })).toThrow();
    expect(f.writes).toHaveLength(0);
  });
  it('never publishes a late observation after cancellation and does not retry the adapter', async () => {
    const f = bridgeVM({ abortDuring: true });
    await expect(f.api.service(f.root, f.adapterFile, 'b'.repeat(64), 'OBSERVE-ISOLATED-SYNTHETIC', 5, f.signal.signal)).rejects.toThrow('CONTROLLER_TIMEOUT_UNCONFIRMED');
    expect(f.adapter.observe).toHaveBeenCalledOnce(); expect(f.links).toHaveLength(0);
    expect(f.writes[0].value.accepted).toBe(false);
  });
  it('imports controller code without adapter execution', () => {
    const f = bridgeVM(); expect(f.required).not.toHaveBeenCalled(); expect(f.writes).toHaveLength(0);
  });
});
const tidbPlan = { format: 'xm-v6i-tidb-plan-v1', runId: 'synthetic-v6I', syntheticDataOnly: true, exclusiveRun: true,
  emptySchemasOnly: true, noProductionCredentials: true, noLivePaymentProviders: true, host: '127.0.0.1', port: 4000,
  sourceDatabaseId: 'xm_v6i_source', restoreDatabaseId: 'xm_v6i_restore', timeoutMs: 2000 };
const consent = 'RUN-ISOLATED-TIDB-SYNTHETIC';
function sqlVM(options: any = {}) {
  const calls: any[] = [], rows = new Map<string, any[]>(), children = new Map<string, any[]>(), connections: any[] = [];
  let writerHolding = false, release: any, waiting = false;
  const connect = vi.fn(async (settings: any) => {
    const database = settings.database, id = connections.length + 1;
    rows.set(database, rows.get(database) || []); children.set(database, children.get(database) || []);
    let saved: any[] | null = null;
    const c = { end: vi.fn(async () => undefined), query: vi.fn(async (query: any, values: any[]) => {
      const text = query.sql; calls.push({ database, id, text, values });
      if (options.failAt && text.includes(options.failAt)) throw Error('private user/password SQL failure');
      const answer = (value: any) => [value, []];
      if (text.startsWith('SELECT DATABASE()')) return answer([{ db: options.wrongDatabase ? 'production' : database,
        id: options.sameConnection ? 1 : id, version: options.mysql ? '8.0.36' : '5.7.25-TiDB-v8.5.3' }]);
      if (text.startsWith('SELECT @@session.time_zone')) return answer([{ zone: options.wrongUtc ? '+03:00' : '+00:00' }]);
      if (text.includes('information_schema.tables')) return answer([{ n: options.nonempty ? 1 : 0 }]);
      if (text.startsWith('CREATE TABLE')) return answer({ affectedRows: 0 });
      if (text === 'BEGIN PESSIMISTIC') { saved = JSON.parse(JSON.stringify(rows.get(database))); return answer({}); }
      if (text === 'ROLLBACK') {
        if (saved) { rows.set(database, saved); saved = null; }
        if (id === 1 && writerHolding) { writerHolding = false; release?.(); }
        return answer({});
      }
      if (text === 'COMMIT') { saved = null; return answer({}); }
      if (text.includes('FOR UPDATE')) { writerHolding = true; return answer([{ id: 1 }]); }
      if (text.startsWith('UPDATE')) {
        waiting = true;
        if (!options.noLock && writerHolding) await new Promise(resolve => { release = resolve; });
        waiting = false; rows.get(database)![0].units += 1; return answer({ affectedRows: 1 });
      }
      if (text.includes('information_schema.PROCESSLIST')) return answer(waiting && !options.unobservedLock ?
        [{ ID: 2, STATE: 'executing', INFO: calls.find(c => c.text.startsWith('UPDATE'))?.text }] : []);
      if (text.startsWith('INSERT') && text.includes('v6I_parent')) {
        const current = rows.get(database)!;
        if (current.some(r => r.operation_id === values[1])) {
          if (!options.noUnique) throw Object.assign(Error('duplicate'), { errno: 1062 });
        }
        current.push({ id: values[0], operation_id: values[1], currency: values[2], amount: String(values[3]), units: values[4],
          business_at: values[5].length === 23 ? values[5] + '000' : values[5] }); return answer({ affectedRows: 1 });
      }
      if (text.startsWith('INSERT') && text.includes('v6I_child')) {
        if (values[1] === 999 && !options.noFK) throw Object.assign(Error('invalid parent'), { errno: 1452 });
        children.get(database)!.push({ id: values[0], parent_id: values[1] }); return answer({ affectedRows: 1 });
      }
      if (text.startsWith('SELECT COUNT')) return answer([{ n: text.includes('v6I_child') ? children.get(database)!.length : rows.get(database)!.length }]);
      if (text.startsWith('SELECT units')) return answer([{ units: rows.get(database)![0].units }]);
      if (text.startsWith('SELECT id,parent_id')) return answer(JSON.parse(JSON.stringify(children.get(database))));
      if (text.startsWith('SELECT id,operation_id')) {
        const copy = JSON.parse(JSON.stringify(rows.get(database)));
        if (options.corruptDecimal && copy.length) copy[0].amount = '9007199254740992.0000';
        if (options.corruptRestore && database === tidbPlan.restoreDatabaseId && copy.length) copy[0].units++;
        return answer(copy);
      }
      if (text.startsWith('SET SESSION')) return answer({});
      throw Error('unexpected SQL');
    }) };
    connections.push(c); return c;
  });
  return { connect, connections, calls };
}
describe('V6 I TiDB probe runner (deterministic fake transport only, no real DB acceptance)', () => {
  it.each([{ host: 'production.example' }, { port: 80 }, { sourceDatabaseId: 'production' },
    { restoreDatabaseId: tidbPlan.sourceDatabaseId.toUpperCase() }, { syntheticDataOnly: false }, { emptySchemasOnly: false },
    { exclusiveRun: false }, { timeoutMs: 100000 }, { password: 'do-not-accept' }, { databaseUrl: 'private' }])('rejects unsafe plan before connecting %#', async patch => {
    const f = sqlVM(); await expect(tidb.run({ ...tidbPlan, ...patch }, consent, f.connect)).rejects.toThrow();
    expect(f.connect).not.toHaveBeenCalled();
  });
  it('requires explicit run consent before driver/connection creation', async () => {
    const f = sqlVM(); await expect(tidb.run(tidbPlan, 'manual', f.connect)).rejects.toThrow(); expect(f.connect).not.toHaveBeenCalled();
  });
  it.each([{ mysql: true }, { sameConnection: true }, { wrongDatabase: true }, { nonempty: true }, { wrongUtc: true }])('denies unsafe server/schema before DDL or financial writes %#', async options => {
    const f = sqlVM(options), result = await tidb.run(tidbPlan, consent, f.connect);
    expect(result.engineProbeVerified).toBe(false); expect(result.accepted).toBe(false);
    expect(f.calls.some(c => /^(CREATE|INSERT|UPDATE)/.test(c.text))).toBe(false);
    expect(f.connections.every(c => c.end.mock.calls.length === 1)).toBe(true);
  });
  it('executes exact decimal/UTC, rollback, unique, real FK error, row locking and independent synthetic restore contracts', async () => {
    const f = sqlVM(), result = await tidb.run(tidbPlan, consent, f.connect);
    expect(result.errors).toEqual([]); expect(result.engineProbeVerified).toBe(true);
    expect(tidb.CHECKS.every((id: string) => result.checks[id].status === 'passed')).toBe(true);
    expect(f.connect).toHaveBeenCalledTimes(4);
    expect(f.connect.mock.calls.every(([c]) => c.host === '127.0.0.1' && c.multipleStatements === false && c.decimalNumbers === false)).toBe(true);
    expect(result).toMatchObject({ accepted: false, externalAcceptance: 'BLOCKED_BY_ENVIRONMENT', offlinePosting: false, productionActivation: false });
    expect(Object.values(result.applicationChecks).every((r: any) => r.status === 'BLOCKED_BY_ENVIRONMENT')).toBe(true);
    expect(f.calls.some(c => /\b(DROP|TRUNCATE|DELETE|CREATE DATABASE|GRANT)\b/.test(c.text))).toBe(false);
    expect(f.connections.every(c => c.end.mock.calls.length === 1)).toBe(true);
  });
  it.each([{ noUnique: true }, { noFK: true }, { noLock: true }, { corruptDecimal: true }, { corruptRestore: true },
    { failAt: 'CREATE TABLE' }])('fails hard on actual probe defects and closes connections without acceptance %#', async options => {
    const f = sqlVM(options), result = await tidb.run(tidbPlan, consent, f.connect);
    expect(result.engineProbeVerified).toBe(false); expect(result.accepted).toBe(false); expect(result.errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toContain('private user/password');
    expect(f.connections.every(c => c.end.mock.calls.length === 1)).toBe(true);
    expect(f.calls.filter(c => c.text === 'ROLLBACK').length).toBeGreaterThanOrEqual(f.connections.length);
  });
  it('preserves V5 native safeguards and has no auto-installed dependencies, global termination or fake acceptance', () => {
    const ps = readFileSync('electron/v5desktop-windows.ps1', 'utf8');
    expect(ps).toContain("$controlAllowed = @('controller.json','plan.json')");
    expect(ps).toContain('$v6Owner.nonce -cne $config.nonce');
    expect(ps).toContain('$Proof.verified -ne $true'); expect(ps).toContain('StartTime.ToUniversalTime().Ticks');
    expect(ps).not.toMatch(/\b(Remove-Item|Stop-Process|taskkill|msiexec|Invoke-WebRequest|Set-NetFirewallRule|Install-Module)\b/);
    const source = readFileSync('scripts/remediation/v6external/tidb.cjs', 'utf8');
    expect(source).not.toContain("require('dotenv')"); expect(source).not.toContain('DATABASE_URL');
    expect(source).toContain("if (require.main === module)");
    expect(source).toContain("engineProbeVerified:"); expect(source).toContain("accepted: false");
  });
});
