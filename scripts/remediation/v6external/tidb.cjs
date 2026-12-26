'use strict';
// Imported without drivers/IO. Future dedicated loopback TiDB lab only; never application/production configuration.
const crypto = require('node:crypto');
const CHECKS = Object.freeze(['serverIdentity', 'utcSession', 'decimalRoundTrip', 'transactionRollback',
  'duplicateOperationId', 'foreignKeyEnforcement', 'rowLockContention', 'independentProbeRestore']);
const HELD = Object.freeze(['schemaManifest', 'backupRestore', 'attachmentRecovery', 'migrationReplay',
  'actualApplicationWorkflows', 'requiredApplicationIsolation']);
function validatePlan(plan, consent) {
  const db = /^xm_v6i_[A-Za-z0-9_]{1,56}$/;
  if (consent !== 'RUN-ISOLATED-TIDB-SYNTHETIC' || plan?.format !== 'xm-v6i-tidb-plan-v1' ||
      plan.syntheticDataOnly !== true || plan.exclusiveRun !== true || plan.emptySchemasOnly !== true ||
      plan.noProductionCredentials !== true || plan.noLivePaymentProviders !== true || plan.host !== '127.0.0.1' ||
      !Number.isInteger(plan.port) || plan.port < 1024 || plan.port > 65535 || !db.test(plan.sourceDatabaseId) ||
      !db.test(plan.restoreDatabaseId) || plan.sourceDatabaseId.toLowerCase() === plan.restoreDatabaseId.toLowerCase() ||
      !/^[A-Za-z0-9._+-]{1,64}$/.test(plan.runId) || !Number.isInteger(plan.timeoutMs) ||
      plan.timeoutMs < 2000 || plan.timeoutMs > 30000 ||
      Object.keys(plan).some(k => !['format', 'runId', 'syntheticDataOnly', 'exclusiveRun', 'emptySchemasOnly',
        'noProductionCredentials', 'noLivePaymentProviders', 'host', 'port', 'sourceDatabaseId', 'restoreDatabaseId',
        'timeoutMs'].includes(k))) throw Error('EXPLICIT_FRESH_TIDB_PLAN_REQUIRED');
  return Object.freeze({ ...plan });
}
function sql(conn, text, values = [], timeout = 5000) {
  return conn.query({ sql: text, timeout }, values).then(([rows]) => rows);
}
function ensure(value, code) { if (!value) throw Error(code); }
async function run(plan, consent, connect) {
  plan = validatePlan(plan, consent);
  if (typeof connect !== 'function') throw Error('EXPLICIT_LAB_CONNECTION_FACTORY_REQUIRED');
  const connections = [], checks = {}, errors = [];
  const suffix = crypto.createHash('sha256').update(plan.runId).digest('hex').slice(0, 12);
  const parent = `v6I_parent_${suffix}`, child = `v6I_child_${suffix}`;
  const record = (id, actual) => {
    checks[id] = { status: actual ? 'passed' : 'failed', observationId: `v6I-${suffix}-${id}` };
    ensure(actual, `PROBE_FAILED_${id}`);
  };
  const q = (conn, text, args = []) => sql(conn, text, args, plan.timeoutMs);
  const acquire = async database => {
    const c = await connect(Object.freeze({ host: plan.host, port: plan.port, database,
      connectTimeout: plan.timeoutMs, timezone: 'Z', decimalNumbers: false, dateStrings: true, multipleStatements: false }));
    connections.push(c); return c;
  };
  try {
    const w = await acquire(plan.sourceDatabaseId), r = await acquire(plan.sourceDatabaseId), target = await acquire(plan.restoreDatabaseId);
    const ids = await Promise.all(connections.map(c => q(c, 'SELECT DATABASE() AS db, CONNECTION_ID() AS id, VERSION() AS version')));
    ensure(ids.every(v => v.length === 1), 'SERVER_IDENTITY_UNAVAILABLE');
    const identity = ids.map(v => v[0]);
    record('serverIdentity', identity[0].db === plan.sourceDatabaseId && identity[1].db === plan.sourceDatabaseId &&
      identity[2].db === plan.restoreDatabaseId && new Set(identity.map(v => String(v.id))).size === 3 &&
      identity.every(v => typeof v.version === 'string' && /TiDB-v[0-9]+\.[0-9]+\.[0-9]+/.test(v.version)));
    for (const c of connections) {
      await q(c, "SET SESSION time_zone = '+00:00'");
      await q(c, 'SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED');
      const zone = await q(c, 'SELECT @@session.time_zone AS zone');
      ensure(zone[0]?.zone === '+00:00', 'UTC_SESSION_REQUIRED');
    }
    record('utcSession', true);
    for (const database of [plan.sourceDatabaseId, plan.restoreDatabaseId]) {
      const rows = await q(w, 'SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ?', [database]);
      ensure(Number(rows[0]?.n) === 0, 'NONEMPTY_SCHEMA_DENIED');
    }
    // Only fixed synthetic tables inside independently checked empty schemas. No drop, truncate or historical migration.
    const definition = `CREATE TABLE \`${parent}\` (id INT PRIMARY KEY, operation_id VARCHAR(80) NOT NULL UNIQUE,
      currency CHAR(3) NOT NULL, amount DECIMAL(20,4) NOT NULL, units INT NOT NULL, business_at DATETIME(3) NOT NULL)`;
    await q(w, definition);
    await q(w, `CREATE TABLE \`${child}\` (id INT PRIMARY KEY, parent_id INT NOT NULL,
      CONSTRAINT \`v6I_fk_${suffix}\` FOREIGN KEY (parent_id) REFERENCES \`${parent}\` (id))`);
    const insert = `INSERT INTO \`${parent}\` (id,operation_id,currency,amount,units,business_at) VALUES (?,?,?,?,?,?)`;
    const fixture = [1, `XM-V6I-${suffix}-IQD`, 'IQD', '9007199254740991.0001', 7, '2026-12-31 23:59:59.123'];
    await q(w, 'BEGIN PESSIMISTIC');
    await q(w, insert, fixture);
    await q(w, 'ROLLBACK');
    const absent = await q(r, `SELECT COUNT(*) AS n FROM \`${parent}\``);
    record('transactionRollback', Number(absent[0]?.n) === 0);
    await q(w, 'BEGIN PESSIMISTIC');
    await q(w, insert, fixture);
    await q(w, insert, [2, `XM-V6I-${suffix}-USD`, 'USD', '0.1001', 3, '2027-01-01 00:00:00.000']);
    await q(w, 'COMMIT');
    const snapshot = await q(r, `SELECT id,operation_id,currency,CAST(amount AS CHAR) AS amount,units,
      DATE_FORMAT(business_at,'%Y-%m-%d %H:%i:%s.%f') AS business_at FROM \`${parent}\` ORDER BY id`);
    record('decimalRoundTrip', snapshot.length === 2 && snapshot[0].amount === fixture[3] && snapshot[0].currency === 'IQD' &&
      snapshot[1].amount === '0.1001' && snapshot[1].currency === 'USD' &&
      snapshot[0].business_at === '2026-12-31 23:59:59.123000' && snapshot[1].business_at === '2027-01-01 00:00:00.000000');
    let duplicate = false;
    try { await q(w, insert, [3, fixture[1], 'IQD', '1.0000', 1, fixture[5]]); }
    catch (e) { duplicate = e?.errno === 1062 || e?.code === 'ER_DUP_ENTRY'; }
    record('duplicateOperationId', duplicate && Number((await q(r, `SELECT COUNT(*) AS n FROM \`${parent}\``))[0]?.n) === 2);
    let fk = false;
    try { await q(w, `INSERT INTO \`${child}\` (id,parent_id) VALUES (?,?)`, [1, 999]); }
    catch (e) { fk = e?.errno === 1452 || e?.code === 'ER_NO_REFERENCED_ROW_2'; }
    record('foreignKeyEnforcement', fk && Number((await q(r, `SELECT COUNT(*) AS n FROM \`${child}\``))[0]?.n) === 0);
    await q(w, `INSERT INTO \`${child}\` (id,parent_id) VALUES (?,?)`, [2, 1]);
    const childRows = await q(r, `SELECT id,parent_id FROM \`${child}\` ORDER BY id`);
    ensure(childRows.length === 1 && childRows[0].parent_id === 1, 'VALID_FOREIGN_KEY_REQUIRED');
    await q(w, 'BEGIN PESSIMISTIC');
    await q(w, `SELECT id FROM \`${parent}\` WHERE id = ? FOR UPDATE`, [1]);
    await q(r, 'BEGIN PESSIMISTIC');
    const start = process.hrtime.bigint();
    let settled = false;
    const contender = q(r, `UPDATE \`${parent}\` SET units = units + 1 WHERE id = ?`, [1])
      .then(() => { settled = true; return true; }, () => { settled = true; return false; });
    // Independent metadata observation ensures the UPDATE reached the server, not merely a scheduled local promise.
    let observedWaiting = false;
    const deadline = Date.now() + Math.min(plan.timeoutMs / 2, 2000);
    while (!settled && Date.now() < deadline) {
      const waiting = await q(target, 'SELECT ID,STATE,INFO FROM information_schema.PROCESSLIST WHERE ID = ?', [identity[1].id]);
      if (waiting.some(v => typeof v.INFO === 'string' && v.INFO.includes(parent) && /^UPDATE /i.test(v.INFO.trim()))) {
        observedWaiting = true; break;
      }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    // A timer may fire just before the requested millisecond boundary. Require
    // a full monotonic observation interval after the server sees the waiter.
    if (observedWaiting) {
      const until = process.hrtime.bigint() + 100000000n;
      for (let i = 0; i < 6 && !settled; i++) {
        const left = until - process.hrtime.bigint();
        if (left <= 0n) break;
        await new Promise(resolve => setTimeout(resolve, Math.ceil(Number(left) / 1000000)));
      }
      observedWaiting = process.hrtime.bigint() >= until;
    }
    const blocked = observedWaiting && !settled;
    await q(w, 'ROLLBACK');
    const completed = await contender;
    await q(r, 'ROLLBACK'); // Probe lock contention without changing snapshot balances.
    record('rowLockContention', blocked && completed && Number(process.hrtime.bigint() - start) >= 100000000 &&
      Number((await q(w, `SELECT units FROM \`${parent}\` WHERE id = ?`, [1]))[0]?.units) === 7);
    await q(target, definition);
    await q(target, `CREATE TABLE \`${child}\` (id INT PRIMARY KEY, parent_id INT NOT NULL,
      CONSTRAINT \`v6I_fk_${suffix}\` FOREIGN KEY (parent_id) REFERENCES \`${parent}\` (id))`);
    await q(target, 'BEGIN PESSIMISTIC');
    for (const row of snapshot) await q(target, insert, [row.id, row.operation_id, row.currency, row.amount, row.units, row.business_at]);
    for (const row of childRows) await q(target, `INSERT INTO \`${child}\` (id,parent_id) VALUES (?,?)`, [row.id, row.parent_id]);
    await q(target, 'COMMIT');
    const restoredReader = await acquire(plan.restoreDatabaseId);
    const restoredId = await q(restoredReader, 'SELECT DATABASE() AS db, CONNECTION_ID() AS id, VERSION() AS version');
    ensure(restoredId[0]?.db === plan.restoreDatabaseId && !identity.some(v => String(v.id) === String(restoredId[0]?.id)), 'RESTORE_READER_MUST_BE_INDEPENDENT');
    await q(restoredReader, "SET SESSION time_zone = '+00:00'");
    const restored = await q(restoredReader, `SELECT id,operation_id,currency,CAST(amount AS CHAR) AS amount,units,
      DATE_FORMAT(business_at,'%Y-%m-%d %H:%i:%s.%f') AS business_at FROM \`${parent}\` ORDER BY id`);
    const restoredChildren = await q(restoredReader, `SELECT id,parent_id FROM \`${child}\` ORDER BY id`);
    record('independentProbeRestore', JSON.stringify(restored) === JSON.stringify(snapshot) && JSON.stringify(restoredChildren) === JSON.stringify(childRows));
  } catch (e) {
    // Never expose driver exception messages, local configuration, SQL parameters, credentials or business records.
    errors.push(typeof e?.message === 'string' && /^(PROBE_FAILED_|[A-Z_]+$)/.test(e.message) ? e.message : 'SQL_PROBE_FAILED');
  } finally {
    for (const c of connections) {
      try { await sql(c, 'ROLLBACK', [], plan.timeoutMs); } catch { errors.push('ROLLBACK_UNCONFIRMED'); }
      try { await c.end(); } catch { errors.push('CONNECTION_CLOSE_UNCONFIRMED'); }
    }
  }
  for (const id of CHECKS) if (!checks[id]) checks[id] = { status: 'BLOCKED_BY_ENVIRONMENT' };
  return { format: 'xm-v6i-tidb-probes-v1', runId: plan.runId, checks, errors,
    engineProbeVerified: errors.length === 0 && CHECKS.every(id => checks[id].status === 'passed'),
    applicationChecks: Object.fromEntries(HELD.map(id => [id, { status: 'BLOCKED_BY_ENVIRONMENT' }])),
    accepted: false, externalAcceptance: 'BLOCKED_BY_ENVIRONMENT', offlinePosting: false,
    signingVerified: false, productionActivation: false, retainedSyntheticTables: [parent, child] };
}
async function main(argv) {
  if (argv.length !== 3 || argv[0] !== 'run') throw Error('USE_RUN_PLAN_EXACT_CONSENT');
  const native = require('../../../electron/v5desktop-native.cjs');
  const plan = validatePlan(native.readJSON(argv[1], 4096), argv[2]);
  // Driver loading and credentials are available only after explicit run authorization; never read app dotenv/DB URL.
  if (!process.env.XM_V6I_LAB_USER || process.env.XM_V6I_LAB_PASSWORD === undefined) throw Error('DEDICATED_LAB_CREDENTIALS_REQUIRED');
  const mysql = require('mysql2/promise');
  const result = await run(plan, argv[2], options => mysql.createConnection({ ...options,
    user: process.env.XM_V6I_LAB_USER, password: process.env.XM_V6I_LAB_PASSWORD }));
  process.stdout.write(JSON.stringify(result) + '\n'); process.exitCode = result.errors.length ? 1 : 2;
}
if (require.main === module) main(process.argv.slice(2)).catch(() => {
  process.stderr.write('V6 TiDB probes refused or stopped; no acceptance claimed.\n'); process.exitCode = 1;
});
module.exports = Object.freeze({ CHECKS, HELD, validatePlan, run });
