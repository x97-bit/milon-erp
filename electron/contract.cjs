'use strict';

// Packaged by the existing electron/**/* rule; also consumed by the hosted UI.
const protocolVersion = 1;
const minimumShellVersion = '1.0.0';
const requiredCapabilities = Object.freeze([
  'navigation-v1', 'print-popup-v1', 'print-result-v1', 'connection-retry-v1', 'bridge-lease-v1',
]);
const reconciliationChecks = Object.freeze([
  'schema', 'financial', 'inventory', 'relationships', 'attachments', 'operationReceipts', 'postRecoveryOperations',
]);
function metadata(value) {
  return typeof value === 'string' && /^[A-Za-z0-9._+-]{1,128}$/.test(value) ? value : null;
}
function semver(value) {
  if (typeof value !== 'string' || value.length > 128) return null;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
  if (!match) return null;
  const core = match.slice(1, 4).map(Number);
  if (core.some(n => !Number.isSafeInteger(n))) return null;
  const pre = match[4]?.split('.') ?? [];
  if (pre.some(part => /^\d+$/.test(part) && (part.length > 1 && part[0] === '0'))) return null;
  return { core, pre };
}
function versionAtLeast(version, minimum) {
  const actual = semver(version), floor = semver(minimum);
  if (!actual || !floor) return false;
  for (let i = 0; i < 3; i++) {
    if (actual.core[i] !== floor.core[i]) return actual.core[i] > floor.core[i];
  }
  if (!actual.pre.length || !floor.pre.length) return !actual.pre.length;
  for (let i = 0; i < Math.max(actual.pre.length, floor.pre.length); i++) {
    const a = actual.pre[i], b = floor.pre[i];
    if (a === undefined) return false;
    if (b === undefined) return true;
    if (a === b) continue;
    const an = /^\d+$/.test(a), bn = /^\d+$/.test(b);
    if (an && bn) return a.length === b.length ? a > b : a.length > b.length;
    if (an !== bn) return !an;
    return a > b;
  }
  return true;
}
function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function safeJson(value, depth = 0) {
  if (depth > 32) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(item => safeJson(item, depth + 1));
  return isObject(value) && Object.entries(value).every(([key, item]) =>
    !['__proto__', 'prototype', 'constructor'].includes(key) && safeJson(item, depth + 1));
}
function validRecoveryArchive(value) {
  return isObject(value) && value.format === 'xm-independent-recovery' && value.schemaVersion === 1 &&
    metadata(value.backupId) !== null && metadata(value.sourceDatabaseId) !== null &&
    metadata(value.sourceStoreId) !== null && isObject(value.manifest) &&
    Array.isArray(value.manifest.requiredTables) && value.manifest.requiredTables.length > 0 &&
    value.manifest.requiredTables.length <= 1000 && value.manifest.requiredTables.every(name => metadata(name)) &&
    new Set(value.manifest.requiredTables).size === value.manifest.requiredTables.length &&
    isObject(value.snapshot) && safeJson(value) && value.manifest.requiredTables.every(name => {
      const table = value.snapshot[name];
      return isObject(table) && Array.isArray(table.rows) && Number.isSafeInteger(table.count) &&
        table.count === table.rows.length && table.rows.every(row => isObject(row));
    });
}
function validRecoveryTarget(target, archive) {
  return validRecoveryArchive(archive) && isObject(target) && metadata(target.databaseId) !== null &&
    target.databaseId !== archive.sourceDatabaseId && target.isolated === true && target.empty === true &&
    metadata(target.reservationId) !== null;
}
function validRecoveryReceipt(receipt, requestId, archive) {
  return validRecoveryArchive(archive) && isObject(receipt) && receipt.requestId === requestId &&
    receipt.backupId === archive.backupId && receipt.sourceDatabaseId === archive.sourceDatabaseId &&
    receipt.storeId === archive.sourceStoreId && receipt.committed === true && receipt.independentEmptyTarget === true &&
    metadata(receipt.recoveryId) !== null && metadata(receipt.destinationDatabaseId) !== null &&
    receipt.destinationDatabaseId !== archive.sourceDatabaseId && metadata(receipt.writeConnectionId) !== null &&
    metadata(receipt.targetReservationId) !== null;
}
function validReconciliation(proof, receipt) {
  return isObject(proof) && isObject(receipt) && proof.recoveryId === receipt.recoveryId &&
    proof.backupId === receipt.backupId && proof.storeId === receipt.storeId &&
    proof.targetReservationId === receipt.targetReservationId &&
    proof.sourceDatabaseId === receipt.sourceDatabaseId && proof.destinationDatabaseId === receipt.destinationDatabaseId &&
    proof.afterCommit === true && proof.independentRead === true && metadata(proof.readConnectionId) !== null &&
    proof.readConnectionId !== receipt.writeConnectionId && metadata(proof.sourceReadConnectionId) !== null &&
    proof.sourceReadConnectionId !== proof.readConnectionId && proof.sourceReadConnectionId !== receipt.writeConnectionId &&
    proof.status === 'passed' && isObject(proof.checks) && reconciliationChecks.every(check => proof.checks[check] === true);
}
module.exports = Object.freeze({ protocolVersion, minimumShellVersion, requiredCapabilities, reconciliationChecks,
  metadata, versionAtLeast, validRecoveryArchive, validRecoveryTarget, validRecoveryReceipt, validReconciliation });
