'use strict';
// Validates separately obtained lab observations; never manufactures providers, devices or financial proofs.
const contract = require('./contract.cjs');
const { compatible } = require('./compatibility-gates.cjs');
const EFFECTS = Object.freeze(['saleMinor', 'cashMinor', 'debtMinor', 'bankMinor', 'inventoryUnits', 'allocationMinor']);
const TIDB_CHECKS = Object.freeze(['serverIdentity', 'schemaManifest', 'decimalRoundTrip', 'transactionRollback',
  'rowLockContention', 'duplicateOperationId', 'foreignKeyEnforcement', 'backupRestore', 'attachmentRecovery', 'migrationReplay']);
const SCENARIOS = Object.freeze({
  'attest-isolation': ['databaseIdentity', 'restoreTargetIdentity', 'syntheticAttachments', 'leastPrivilege'],
  'select-web-candidate': ['selectedBuildServed', 'sourceDatabaseUnchanged', 'noFinancialReplay'],
  'select-web-build': ['selectedBuildServed', 'sourceDatabaseUnchanged', 'noFinancialReplay'],
  'arm-pos-before': ['exclusiveOperationBarrier', 'beforeFirstFinancialCommit', 'noProductionHook'],
  'arm-pos-after': ['exclusiveOperationBarrier', 'afterCommitBeforeResponse', 'noProductionHook'],
  'release-pos-barrier': ['exactBarrierReleased', 'noDuplicateMutation', 'originalReceiptPreserved'],
  'arm-collection-before': ['exclusiveOperationBarrier', 'beforeFirstFinancialCommit', 'noProductionHook'],
  'arm-collection-after': ['exclusiveOperationBarrier', 'afterCommitBeforeResponse', 'noProductionHook'],
  'release-collection-barrier': ['exactBarrierReleased', 'noDuplicateMutation', 'originalReceiptPreserved'],
  'observe-native-menu-route-permissions-draft-session': ['singleCommand', 'actualRoute', 'restrictedActorDenied', 'draftVetoHonored', 'oldSessionRevoked'],
  'prepare-independent-recovery-archive': ['fullSchemaManifest', 'fullRecoveryArchive', 'reservedEmptyTarget', 'syntheticAttachmentContent'],
  'capture-network-restart-baseline': ['originalOperationPersisted', 'draftPersisted', 'financialBaselineRead'],
  'verify-network-restart-no-financial-replay': ['offlineRequestFailureObserved', 'noFinancialReplay', 'originalOperationPersisted', 'draftPersisted', 'originalReceiptPreserved'],
  'verify-source-upgrade': ['approvedSourceIdentity', 'sameIsolatedProfile', 'draftPreserved', 'operationIdPreserved', 'noFinancialReplay', 'noBusinessDataMigration', 'originalReceiptPreserved'],
  'verify-source-rollback': ['originalApprovedArtifact', 'sameIsolatedProfile', 'draftPreserved', 'operationIdPreserved', 'noFinancialReplay', 'noDatabaseRestore', 'originalReceiptPreserved'],
});
function validExpected(value) {
  return value && EFFECTS.every(key => Number.isSafeInteger(value[key])) && value.saleMinor > 0 &&
    value.cashMinor >= 0 && value.debtMinor >= 0 && value.bankMinor >= 0 && value.allocationMinor >= 0 &&
    Number.isSafeInteger(value.cashMinor + value.debtMinor + value.bankMinor) &&
    value.saleMinor === value.cashMinor + value.debtMinor + value.bankMinor && value.inventoryUnits < 0;
}
function validCollectionExpected(value) {
  if (!value || !EFFECTS.every(key => Number.isSafeInteger(value[key]))) return false;
  const received = value.cashMinor + value.bankMinor;
  return Number.isSafeInteger(received) && received > 0 && value.cashMinor >= 0 && value.bankMinor >= 0 &&
    value.saleMinor === 0 && value.inventoryUnits === 0 && value.debtMinor === -received && value.allocationMinor === received;
}
function collectionIdentity(proof, context) {
  return context.operationKind === 'collection' && proof?.operationKind === 'collection' &&
    ['debt', 'installment'].includes(context.collectionType) && proof.collectionType === context.collectionType &&
    contract.metadata(context.accountId) && proof.accountId === context.accountId;
}
function operationExpected(proof, context) {
  return context.operationKind === 'collection' ? collectionIdentity(proof, context) && validCollectionExpected(context.expectedEffects) :
    (!context.operationKind || context.operationKind === 'pos') && (!proof?.operationKind || proof.operationKind === 'pos') && validExpected(context.expectedEffects);
}
function identity(proof, context) {
  return !!proof && !!context && !!contract.metadata(context.runId) && /^[a-f0-9]{64}$/.test(context.nonce) &&
    Number.isSafeInteger(context.sequence) && context.sequence >= 1 && context.sequence <= 128 &&
    context.requestId === `lab-${context.sequence}` && !!contract.metadata(context.databaseId) &&
    proof.format === 'xm-v5desktop-lab-proof-v1' && proof.runId === context.runId &&
    proof.nonce === context.nonce && proof.sequence === context.sequence && proof.requestId === context.requestId &&
    proof.databaseId === context.databaseId && proof.fixture === 'actual-application-synthetic-data' &&
    proof.syntheticDataOnly === true && proof.automated === true && proof.provider !== 'manual' && contract.metadata(proof.provider) &&
    contract.metadata(proof.observationId) && proof.observed === true;
}
function independent(proof) {
  return contract.metadata(proof?.writeConnectionId) && contract.metadata(proof?.readConnectionId) &&
    proof.writeConnectionId !== proof.readConnectionId && proof.independentRead === true && proof.afterBarrier === true;
}
function effectsEqual(actual, expected) { return !!actual && EFFECTS.every(key => Number.isSafeInteger(actual[key]) && actual[key] === expected[key]); }
function operationBarrier(proof, context) {
  return !!(identity(proof, context) && independent(proof) && operationExpected(proof, context) &&
    contract.metadata(context.storeId) && /^[A-Z]{3}$/.test(context.currency) &&
    ['before', 'after'].includes(context.cut) && contract.metadata(context.operationId) && proof.operationId === context.operationId &&
    proof.state === 'held' && proof.cut === context.cut && proof.responseDelivered === false &&
    proof.committed === (context.cut === 'after') && contract.metadata(proof.barrierId) &&
    proof.storeId === context.storeId && proof.currency === context.currency &&
    effectsEqual(proof.effects, context.cut === 'after' ? context.expectedEffects : Object.fromEntries(EFFECTS.map(k => [k, 0]))) &&
    (context.cut === 'after' ? contract.metadata(proof.receiptId) : proof.receiptId === null));
}
function barrier(proof, context) {
  return context.operationKind !== 'collection' && operationBarrier(proof, context);
}
function operationRecovery(proof, context, stage) {
  if (!['before-retry', 'after-retry'].includes(stage)) return false;
  const beforeRetry = stage === 'before-retry';
  const committed = !beforeRetry || context.cut === 'after';
  return !!(identity(proof, context) && independent(proof) && operationExpected(proof, context) && ['before', 'after'].includes(context.cut) &&
    contract.metadata(context.storeId) && /^[A-Z]{3}$/.test(context.currency) &&
    contract.metadata(context.operationId) && proof.operationId === context.operationId && proof.storeId === context.storeId && proof.currency === context.currency &&
    // Legacy POS proofs did not echo cut; reject conflicts and require it for collection proofs.
    (proof.cut === context.cut || context.operationKind !== 'collection' && proof.cut === undefined) &&
    (!context.receiptId || contract.metadata(context.receiptId)) &&
    proof.automaticReplayObserved === false && proof.commitCount === (committed ? 1 : 0) &&
    effectsEqual(proof.effects, committed ? context.expectedEffects : Object.fromEntries(EFFECTS.map(k => [k, 0]))) &&
    (committed ? contract.metadata(proof.receiptId) && (!context.receiptId || proof.receiptId === context.receiptId) : proof.receiptId === null) &&
    proof.originalOperationId === context.operationId && proof.financialFieldsCompared === true &&
    proof.relationshipsCompared === true && proof.allocationsCompared === true && proof.operationReceiptsCompared === true);
}
function posRecovery(proof, context, stage) {
  return context.operationKind !== 'collection' && operationRecovery(proof, context, stage);
}
function collectionBarrier(proof, context) {
  return !!(collectionIdentity(proof, context) && operationBarrier(proof, context));
}
function collectionRecovery(proof, context, stage) {
  return !!(collectionIdentity(proof, context) && operationRecovery(proof, context, stage));
}
function recovery(proof, context) {
  return !!(identity(proof, context) && proof.archive?.sourceDatabaseId === context.databaseId &&
    contract.metadata(context.storeId) && proof.archive?.sourceStoreId === context.storeId &&
    contract.metadata(context.nativeRequestId) &&
    proof.receipt?.destinationDatabaseId === context.restoreDatabaseId &&
    contract.validRecoveryReceipt(proof.receipt, context.nativeRequestId, proof.archive) &&
    contract.validReconciliation(proof.reconciliation, proof.receipt) &&
    Array.isArray(proof.attachments) && proof.attachments.length > 0 && proof.attachments.every(a =>
      a && contract.metadata(a.id) && /^[a-f0-9]{64}$/.test(a.sourceSha256) && a.sourceSha256 === a.restoredSha256 &&
      a.contentCompared === true && a.referenceCompared === true && a.reopened === true) &&
    new Set(proof.attachments.map(a => a.id)).size === proof.attachments.length);
}
function tidb(proof, context) {
  return !!(identity(proof, context) && independent(proof) && proof.engine === 'TiDB' &&
    typeof proof.serverVersion === 'string' && /^.{0,100}TiDB-v[0-9]+\.[0-9]+\.[0-9]+.{0,50}$/.test(proof.serverVersion) &&
    /^xm_v4desktop_[A-Za-z0-9_]{1,64}$/.test(proof.databaseId) &&
    TIDB_CHECKS.every(key => proof.checks?.[key]?.status === 'passed' && contract.metadata(proof.checks[key].observationId)) &&
    proof.foreignKeysActuallyEnforced === true && proof.requiredIsolationObserved === true);
}
function compatibility(observed, expected) {
  const info = observed?.bridge;
  return !!(info && observed.platform === 'win32' && observed.connection === 'app' && observed.offlinePosting === false && info.offlinePosting === false &&
    info.onlineOnly === true && info.shellVersion === expected.shell.version && info.webBuildId === expected.web.id &&
    info.protocolVersion === expected.web.protocolVersion &&
    compatible(expected.shell, expected.web).compatible &&
    contract.requiredCapabilities.every(c => info.negotiatedCapabilities?.includes(c)));
}
function summary(rows) {
  const required = ['native-startup', 'pos-before-interruption', 'pos-before-recovery', 'pos-after-interruption', 'pos-after-recovery',
    'collection-before-interruption', 'collection-before-recovery', 'collection-after-interruption', 'collection-after-recovery',
    'menu-navigation', 'backup', 'restore', 'attachment-recovery', 'native-print-submit', 'native-print-cancel',
    'network-interruption', 'version-compatibility', 'upgrade-verification', 'rollback-verification', 'tidb-compatibility'];
  const cases = required.map(id => {
    const matches = (Array.isArray(rows) ? rows : []).filter(r => r?.id === id);
    const r = matches.length === 1 ? matches[0] : null;
    const references = Array.isArray(r?.evidence) ? r.evidence.filter(contract.metadata) : [];
    return { id, status: r?.status === 'passed' && r.automated === true && Array.isArray(r.evidence) && references.length === r.evidence.length && references.length ? 'passed' :
      r?.status === 'failed' ? 'failed' : 'BLOCKED_BY_ENVIRONMENT', automated: r?.automated === true,
      evidence: references };
  });
  // Source/runtime acceptance never verifies installer upgrades, physical output or signing.
  return { format: 'xm-v5desktop-acceptance-v1', cases, accepted: false, reportedCasesPassed: cases.every(c => c.status === 'passed'),
    hardwarePrintingVerified: false, installedUpgradeVerified: false, signingVerified: false, offlinePosting: false };
}
module.exports = Object.freeze({ EFFECTS, TIDB_CHECKS, SCENARIOS, validExpected, identity, independent, barrier, posRecovery,
  validCollectionExpected, collectionIdentity, collectionBarrier, collectionRecovery, recovery, tidb, compatibility, summary });
