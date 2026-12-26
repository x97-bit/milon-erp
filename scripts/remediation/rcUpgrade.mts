#!/usr/bin/env node
/** XM-13-04: destructive rehearsal ONLY inside the central rc25 disposable launcher.
 * Run: bash ../rc25/sql upgradeNN custom node --import tsx scripts/remediation/rcUpgrade.mts
 * No production access; legacy fixtures are constructed only from a freshly bootstrapped,
 * empty disposable schema. Rollback means old SQL projections on the retained additive
 * schema, NOT DROP of newly populated tables or an unsafe promise of transactional DDL.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import mysql, { type Connection } from 'mysql2/promise';
import { compareSchema, compareSchemaCompatibility, expectedSchema, readPhysicalSchema, type PhysicalSchema } from '../../server/schemaCompleteness';
import { readSchemaMetadataEngine, schemaMetadataRowsSignature } from '../../server/schemaMetadata';
import { prepareR0SchemaUpgrade, upgradeR0Schema } from '../upgrade-r0-schema.mts';
import { SCHEMA_FEATURES } from '../schema-features.mjs';
import { COMPLETION_OBJECTS } from '../bootstrap-empty-database.mjs';

const evidence: any = { id: 'upgrade26', issue: 'XM-13-04', status: 'running', checks: [], caveat: 'Representative pre-R0 completion schema, not an exported customer database. Rollback is additive-schema/legacy-SQL compatibility; no destructive down migration is certified. TiDB and old packaged binary are not qualified.' };
let conn: Connection | undefined;
let stage = 'guards';
const check = (name: string, data: unknown = true) => { evidence.checks.push({ name, data }); console.log(`upgrade26: ${name}`); };
const quote = (name: string) => { assert.match(name, /^[a-zA-Z0-9_]+$/); return '`' + name + '`'; };
async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  const root = fs.realpathSync(process.env.XM_DISPOSABLE_LAB || '');
  assert.equal(path.dirname(root), '/home/ubuntu/xm-repair24/rc25');
  assert.match(path.basename(root), /^db-/);
  assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo']);
  assert.notEqual(process.getuid?.(), 0);
  const scope = JSON.parse(fs.readFileSync(path.join(root, 'scope'), 'utf8'));
  const url = new URL(process.env.DATABASE_URL || '');
  assert.equal(url.protocol, 'mysql:'); assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.port, '3306');
  assert.equal(decodeURIComponent(url.pathname.slice(1)), scope.source);
  assert.match(scope.source, /^milon_ac[a-f0-9]+_test$/);
  assert.equal(process.env.DB_NAME, scope.source);
  conn = await mysql.createConnection({ uri: url.toString(), multipleStatements: true, connectTimeout: 10000 });
  const rows = async (sql: string, args: any[] = []): Promise<any[]> => (await conn!.query(sql, args))[0] as any[];
  const [identity] = await rows('SELECT DATABASE() db, @@datadir datadir, @@server_uuid uuid, @@port port, VERSION() version, @@version_comment versionComment');
  assert.equal(identity.db, scope.source); assert.equal(identity.datadir, root + '/data/'); assert.equal(identity.uuid, scope.uuid);
  assert.equal(identity.port, 3306); assert.match(identity.version, /^8\.0\.46/);
  assert.equal(Number(fs.readFileSync(path.join(root, 'lab.pid'), 'utf8').trim()), scope.pid);
  evidence.engine = { kind: 'mysql', version: identity.version, versionComment: identity.versionComment };
  const engine = await readSchemaMetadataEngine(conn);
  const physical = () => readPhysicalSchema(conn!, engine);
  const verify = async (label: string, expected = expectedSchema()) => {
    const actual = await physical(); const gap = compareSchema(expected, actual); const compatibility = compareSchemaCompatibility(expected, actual);
    assert.deepEqual(gap, { missingTables: [], missingColumns: [], missingIndexes: [], indexMismatches: [] });
    assert.equal(compatibility.compatible, true, JSON.stringify(compatibility));
    assert.equal(compatibility.coverageComplete, true); assert.deepEqual(compatibility.supportedLegacyExceptions, []);
    check(label, { tables: expected.length, columns: actual.columns.length, indexParts: actual.indexes.length, foreignKeys: actual.foreignKeys!.length, checks: actual.checks!.length });
    return actual;
  };
  stage = 'fresh-empty-precondition';
  const fresh = await verify('fresh bootstrap semantic metadata');
  for (const table of fresh.tables!) {
    if (table.table === '__drizzle_migrations') continue;
    const [count] = await rows(`SELECT COUNT(*) n FROM ${quote(table.table)}`);
    assert.equal(Number(count.n), 0, `Refusing nonempty fixture: ${table.table}`);
  }
  check('every business table empty before fixture construction');
  const flags: Record<string,string> = Object.fromEntries(SCHEMA_FEATURES.map(feature => [feature.flag, '0']));
  const env = { ...flags, NODE_ENV: 'test', R0_UPGRADE_DATABASE_URL: url.toString(), MILON_R0_UPGRADE_CONFIRM: scope.source };
  const runtimeBefore = Object.fromEntries(SCHEMA_FEATURES.map(feature => [feature.flag, process.env[feature.flag] ?? null]));
  stage = 'construct-representative-prior-schema';
  const removed = new Set([...SCHEMA_FEATURES.flatMap(feature => feature.tables), 'xm_operation_receipts']);
  const remaining = new Set(removed);
  while (remaining.size) {
    const leaves = [...remaining].filter(table => !fresh.foreignKeys!.some(key => remaining.has(key.table) && key.foreignTable === table));
    assert.ok(leaves.length, 'cyclic R0 fixture dependencies');
    for (const table of leaves) { await rows(`DROP TABLE ${quote(table)}`); remaining.delete(table); }
  }
  for (const [table, index] of COMPLETION_OBJECTS.indexes) await rows(`ALTER TABLE ${quote(table)} DROP INDEX ${quote(index)}`);
  const profileTables = ['sales','external_maintenance','debts','loyalty_customers','points_transactions'];
  for (const table of profileTables) await rows(`ALTER TABLE ${quote(table)} DROP COLUMN customer_profile_id`);
  const prior = await physical();
  evidence.priorSchema = { description: 'Supported 66-migration journal + pre-R0 20261126 completion; R0 table generations/provenance columns absent', removedTables: [...removed].sort(), removedColumns: profileTables.map(table => table + '.customer_profile_id'), tables: prior.tables!.length };
  const priorExpected = expectedSchema().filter(table => !removed.has(table.name)).map(table => ({ ...table, columns: table.columns.filter(name => name !== 'customer_profile_id'), definitions: table.definitions!.filter(column => column.name !== 'customer_profile_id'), indexes: table.indexes.filter(index => !index.columns.includes('customer_profile_id')) }));
  await verify('representative earlier schema definitions', priorExpected);
  const snapshotTables = ['stores','sales','inventory','journal_entries','debts','loyalty_customers','points_transactions','external_maintenance','attendance_settings','hr_payroll','supplier_purchases','__drizzle_migrations'];
  const oldColumns = Object.fromEntries(snapshotTables.map(table => [table, prior.columns.filter(column => column.table === table).map(column => column.column)]));
  const snapshot = async () => Object.fromEntries(await Promise.all(snapshotTables.map(async table => [table, await rows(`SELECT ${oldColumns[table].map(quote).join(',')} FROM ${quote(table)} ORDER BY ${quote(oldColumns[table][0])}`)])));
  const store = 'upgrade-legacy-a';
  await rows("INSERT INTO stores(id,name,slug,owner_open_id,exchange_rate) VALUES (?,'متجر سابق','upgrade-legacy-a','upgrade-owner',1500)", [store]);
  await rows("INSERT INTO sales(id,store_id,sellerName,customerName,saleDate,invoiceNumber,totalPriceDinar,totalPriceUSD) VALUES ('upgrade-sale',?,'بائع سابق','عميل بلا هوية','2026-11-26','UPG-OLD-1',120000,0)", [store]);
  await rows("INSERT INTO inventory(id,store_id,product_type,name,imei,quantity,total_cost_dinar,color,status) VALUES ('upgrade-phone',?,'phone','هاتف سابق','990000000000811',1,80000,NULL,'in_stock'),('upgrade-blank',?,'accessory','ملحق سابق','',3,12000,'','in_stock'),('upgrade-default','default','phone','قديم بلا متجر',' 990000000000812 ',1,70000,'أزرق','in_stock')", [store,store]);
  await rows("INSERT INTO journal_entries(id,store_id,user_id,sequence_number,entry_date,entry_type,description,debit_amount_iqd,reference_type,reference_id) VALUES ('upgrade-journal',?,'upgrade-owner',1,'2026-11-26','sale','قيد تاريخي لا يعاد احتسابه',120000,'sale','upgrade-sale')", [store]);
  await rows("INSERT INTO debts(id,store_id,customer_name,total_amount,paid_amount,remaining_amount) VALUES ('upgrade-debt',?,'عميل بلا هوية',100000,30000,70000)", [store]);
  await rows("INSERT INTO loyalty_customers(store_id,phone,name,total_points) VALUES (?,'07700000811','عميل بلا هوية',23),(?,'07700000812','عميل ثان',11)", [store,store]);
  await rows("INSERT INTO points_transactions(store_id,customer_phone,reason,points_added) VALUES (?,'07700000811','purchase',23)", [store]);
  await rows("INSERT INTO external_maintenance(id,store_id,customer_name,device_model,received_date) VALUES ('upgrade-maint',?,'صيانة قديمة','Legacy','2026-11-26')", [store]);
  await rows("INSERT INTO attendance_settings(store_id,weekend_days,created_at,updated_at) VALUES (?,CAST(? AS JSON),1700000000000,1700000000000)", [store, '[5,6]']);
  await rows("INSERT INTO hr_payroll(id,store_id,employee_id,month,year,base_salary,net_salary,calculation_snapshot) VALUES ('upgrade-payroll',?,'upgrade-employee',11,2026,300000,300000,CAST(? AS JSON))", [store, JSON.stringify({version:1,baseSalary:300000,netSalary:300000,currency:'IQD',bonusNotes:null})]);
  await rows("INSERT INTO supplier_purchases(id,store_id,supplier_id,purchase_date,name,price_original,color) VALUES ('upgrade-purchase',?,'legacy-supplier','2026-11-26','جهاز سابق',123.45,NULL)", [store]);
  const historical = await snapshot();
  check('legacy fixture seeded', { rows: Object.fromEntries(Object.entries(historical).map(([table, rows]) => [table, (rows as any[]).length])) });
  stage = 'mandatory-additive-upgrade';
  const plan = prepareR0SchemaUpgrade(await physical(), env);
  assert.equal(plan.before.missingColumns.length, 5); assert.equal(plan.before.missingIndexes.length, 5);
  // MySQL DDL autocommits: model interruption after the first real additive
  // statement, before its index. Recovery must retain that committed column.
  stage = 'interrupted-additive-ddl';
  await rows('ALTER TABLE sales ADD COLUMN customer_profile_id varchar(64) NULL');
  assert.deepEqual(await snapshot(), historical);
  const interrupted = prepareR0SchemaUpgrade(await physical(), env);
  assert.equal(interrupted.before.missingColumns.length, 4);
  assert.equal(interrupted.before.missingIndexes.length, 5);
  assert.equal(interrupted.before.missingColumns.includes('sales.customer_profile_id'), false);
  check('interrupted autocommit DDL retains history and plans only remaining additions', { missingColumns: interrupted.before.missingColumns, missingIndexes: interrupted.before.missingIndexes });
  stage = 'resume-mandatory-additive-upgrade';
  await upgradeR0Schema(env);
  await verify('mandatory upgrade metadata', plan.expected);
  assert.deepEqual(await snapshot(), historical); check('mandatory upgrade preserved all historical values and journal');
  for (const table of profileTables) {
    const [count] = await rows(`SELECT COUNT(*) n FROM ${quote(table)} WHERE customer_profile_id IS NOT NULL`);
    assert.equal(Number(count.n), 0);
  }
  assert.equal((await rows('SELECT COUNT(*) n FROM loyalty_customers WHERE customer_profile_id IS NULL'))[0].n, 2);
  check('NULL identity provenance retained including nullable unique key');
  const beforeAll = await physical();
  assert.equal(beforeAll.tables!.some(table => table.table === 'renewal_requests'), false);
  check('flags OFF did not activate optional modules');
  stage = 'all-feature-additive-upgrade';
  const allEnv = { ...env, MILON_R0_SCHEMA_ALL: '1' };
  await upgradeR0Schema(allEnv);
  const upgraded = await verify('all-feature upgrade semantic metadata');
  assert.deepEqual(await snapshot(), historical);
  assert.deepEqual(Object.fromEntries(SCHEMA_FEATURES.map(feature => [feature.flag, process.env[feature.flag] ?? null])), runtimeBefore);
  check('all-feature upgrade preserves history without mutating runtime feature flags');
  const semanticSignature = (p: PhysicalSchema) => JSON.stringify({ columns: schemaMetadataRowsSignature(p.columns), indexes: schemaMetadataRowsSignature(p.indexes), tables: schemaMetadataRowsSignature(p.tables!), foreignKeys: schemaMetadataRowsSignature(p.foreignKeys!), checks: schemaMetadataRowsSignature(p.checks!) });
  await upgradeR0Schema(allEnv);
  assert.equal(semanticSignature(await physical()), semanticSignature(upgraded));
  assert.deepEqual(await snapshot(), historical); check('upgrade repeat idempotent: identical metadata and rows');
  stage = 'rollback-compatibility';
  // Execute the same pre-upgrade explicit column contract; retain all new schema.
  await conn.beginTransaction();
  await rows("INSERT INTO inventory(id,store_id,product_type,name,quantity,total_cost_dinar) VALUES ('upgrade-rollback-old',?,'accessory','كاتب سابق',2,9000)", [store]);
  assert.equal((await rows("SELECT quantity FROM inventory WHERE id='upgrade-rollback-old'"))[0].quantity, 2);
  await rows("UPDATE debts SET paid_amount=40000, remaining_amount=60000 WHERE id='upgrade-debt'");
  await conn.rollback();
  assert.deepEqual(await snapshot(), historical);
  check('old SQL reader/writer compatibility and transaction rollback on additive schema');
  await rows("INSERT INTO xm_operation_receipts(id,store_id,operation_type,request_id,actor_id,fingerprint,result_json) VALUES ('00000000-0000-4000-8000-000000000811',?,'upgrade.compatibility','old-request','upgrade-owner',REPEAT('a',64),?)", [store,JSON.stringify({id:'retained-result',value:120000})]);
  await assert.rejects(rows("INSERT INTO xm_operation_receipts(id,store_id,operation_type,request_id,actor_id,fingerprint) VALUES ('00000000-0000-4000-8000-000000000812',?,'upgrade.compatibility','old-request','upgrade-owner',REPEAT('a',64))", [store]), (error:any) => error.code === 'ER_DUP_ENTRY');
  await upgradeR0Schema(allEnv);
  assert.equal((await rows('SELECT result_json FROM xm_operation_receipts'))[0].result_json, JSON.stringify({id:'retained-result',value:120000}));
  assert.deepEqual(await snapshot(), historical); check('retained operation receipt survives rerun and prevents duplicate request');
  stage = 'negative-real-metadata';
  const drifts = [
    { name:'invisible BTREE index', apply:'ALTER TABLE inventory ALTER INDEX inventory_store_status_idx INVISIBLE', restore:'ALTER TABLE inventory ALTER INDEX inventory_store_status_idx VISIBLE' },
    { name:'prefix BTREE index', apply:'ALTER TABLE inventory DROP INDEX inventory_store_status_idx, ADD INDEX inventory_store_status_idx(store_id(32),status)', restore:'ALTER TABLE inventory DROP INDEX inventory_store_status_idx, ADD INDEX inventory_store_status_idx(store_id,status)' },
    { name:'descending BTREE index', apply:'ALTER TABLE inventory DROP INDEX inventory_store_status_idx, ADD INDEX inventory_store_status_idx(store_id DESC,status)', restore:'ALTER TABLE inventory DROP INDEX inventory_store_status_idx, ADD INDEX inventory_store_status_idx(store_id,status)' },
    { name:'nullable drift', apply:'ALTER TABLE suppliers MODIFY name varchar(255) NULL', restore:'ALTER TABLE suppliers MODIFY name varchar(255) NOT NULL' },
    { name:'decimal precision drift', apply:'ALTER TABLE suppliers MODIFY balance_usd decimal(13,2) DEFAULT 0', restore:'ALTER TABLE suppliers MODIFY balance_usd decimal(12,2) DEFAULT 0' },
    { name:'JSON replaced by LONGTEXT', apply:'ALTER TABLE attendance_settings MODIFY weekend_days longtext NULL', restore:'ALTER TABLE attendance_settings MODIFY weekend_days json NULL' },
    { name:'foreign key delete action drift', apply:'ALTER TABLE platform_settlement_allocations DROP FOREIGN KEY platform_alloc_settlement_fk; ALTER TABLE platform_settlement_allocations ADD CONSTRAINT platform_alloc_settlement_fk FOREIGN KEY(settlement_id) REFERENCES platform_settlements(id) ON DELETE CASCADE', restore:'ALTER TABLE platform_settlement_allocations DROP FOREIGN KEY platform_alloc_settlement_fk; ALTER TABLE platform_settlement_allocations ADD CONSTRAINT platform_alloc_settlement_fk FOREIGN KEY(settlement_id) REFERENCES platform_settlements(id)' },
    { name:'unenforced CHECK', apply:'ALTER TABLE renewal_requests ALTER CHECK renewal_version_ck NOT ENFORCED', restore:'ALTER TABLE renewal_requests ALTER CHECK renewal_version_ck ENFORCED' },
  ];
  for (const drift of drifts) {
    await rows(drift.apply);
    const mutated = await physical(); const signature = semanticSignature(mutated);
    assert.equal(compareSchemaCompatibility(expectedSchema(), mutated).compatible, false, drift.name);
    await assert.rejects(upgradeR0Schema(allEnv), /Incompatible existing schema definitions; no DDL applied/, drift.name);
    assert.equal(semanticSignature(await physical()), signature, `no DDL after rejected ${drift.name}`);
    await rows(drift.restore);
    assert.equal(compareSchemaCompatibility(expectedSchema(), await physical()).compatible, true, drift.name);
    check('preflight rejects '+drift.name+' before DDL');
  }
  await assert.rejects(rows("INSERT INTO platform_settlement_allocations(id,settlement_id,commission_id,amount) VALUES ('upgrade-orphan','missing-parent','missing-commission',1)"), (error:any) => error.code === 'ER_NO_REFERENCED_ROW_2');
  await assert.rejects(rows("UPDATE attendance_settings SET weekend_days='not JSON' WHERE store_id=?", [store]), (error:any) => error.code === 'ER_INVALID_JSON_TEXT');
  await assert.rejects(rows("INSERT INTO renewal_requests(id,reference,store_id,owner_actor_id,kind,status,open_slot,origin_subscription_id,origin_fingerprint,version,last_action) VALUES ('upgrade-invalid','UPG-INVALID',?,'upgrade-owner','renewal','received',1,'legacy',REPEAT('a',64),0,'create')", [store]), (error:any) => error.code === 'ER_CHECK_CONSTRAINT_VIOLATED');
  check('real FK JSON and CHECK enforcement');
  assert.deepEqual(await snapshot(), historical);
  await verify('final restored semantic metadata');
  check('final historical snapshots unchanged');
  evidence.status='passed';
}
try { await main(); }
catch (error:any) { evidence.status='failed'; evidence.failedStage=stage; evidence.error={name:error?.name,code:error?.code,message: String(error?.message || 'failure').replace(/mysql:\/\/\S+/g,'[withheld]').slice(0,4000)}; process.exitCode=1; }
finally {
  if (conn) await conn.end();
  console.log('V6DATA '+JSON.stringify(evidence));
}
