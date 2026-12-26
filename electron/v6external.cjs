'use strict';
// Offline-importable contracts. Only a separately approved controller can supply observations.
const contract = require('./contract.cjs');
const v5 = require('./v5desktop-evidence.cjs');
const { compatible } = require('./compatibility-gates.cjs');
// Keep the original exported V5 set stable; complete acceptance also requires collections.
const WINDOWS_CASES = Object.freeze(v5.summary([]).cases.map(r => r.id).filter(id => id !== 'tidb-compatibility' && !id.startsWith('collection-')));
const COLLECTION_CASES = Object.freeze(['collection-before-interruption', 'collection-before-recovery', 'collection-after-interruption', 'collection-after-recovery']);
const REQUIRED_WINDOWS_CASES = Object.freeze([...WINDOWS_CASES, ...COLLECTION_CASES]);
const VERBS = Object.freeze([...Object.keys(v5.SCENARIOS), 'await-pos-before-barrier', 'await-pos-after-barrier',
  'reconcile-pos-before-retry', 'reconcile-pos-after-explicit-retry', 'reconcile-independent-restore-and-attachments',
  'await-collection-before-barrier', 'await-collection-after-barrier', 'reconcile-collection-before-retry', 'reconcile-collection-after-explicit-retry',
  'verify-isolated-tidb-compatibility']);
const DB = /^xm_v4desktop_[A-Za-z0-9_]{1,51}$/; // SQL identifier limit: 64 bytes including prefix.
const effectsEqual = (actual, expected) => !!actual && !!expected && v5.EFFECTS.every(key =>
  Number.isSafeInteger(actual[key]) && actual[key] === expected[key]);
function assertIsolation(marker, controller, plan) {
  if (marker?.format !== 'xm-v4desktop-isolation-v1' || marker.isolatedBackend !== true || marker.syntheticDataOnly !== true ||
      !contract.metadata(marker.runId) || !DB.test(marker.databaseId) || !DB.test(marker.restoreDatabaseId) ||
      marker.databaseId.toLowerCase() === marker.restoreDatabaseId.toLowerCase()) throw Error('INVALID_ISOLATION');
  let origin;
  try { origin = new URL(marker.origin); } catch { throw Error('INVALID_ORIGIN'); }
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || Number(origin.port) < 1024 || origin.username ||
      origin.password || origin.pathname !== '/' || origin.search || origin.hash || marker.origin !== origin.origin) throw Error('INVALID_ORIGIN');
  if (controller?.format !== 'xm-v5desktop-controller-v1' || controller.runId !== marker.runId ||
      !/^[a-f0-9]{64}$/.test(controller.nonce) || controller.syntheticDataOnly !== true ||
      plan?.format !== 'xm-v5desktop-plan-v1' || plan.syntheticDataOnly !== true || !contract.metadata(plan.storeId) ||
      !/^[A-Z]{3}$/.test(plan.currency) || !v5.validExpected(plan.expectedEffects)) throw Error('INVALID_CONTROLLER_PLAN');
  const collection = plan.collection;
  if (collection !== undefined && (!['debt', 'installment'].includes(collection?.type) || !contract.metadata(collection.accountId) ||
      !v5.validCollectionExpected(collection.expectedEffects))) throw Error('INVALID_COLLECTION_PLAN');
  return Object.freeze({ runId: marker.runId, nonce: controller.nonce, databaseId: marker.databaseId,
    restoreDatabaseId: marker.restoreDatabaseId, storeId: plan.storeId, currency: plan.currency, expectedEffects: Object.freeze({ ...plan.expectedEffects }),
    collection: collection && Object.freeze({ type: collection.type, accountId: collection.accountId, expectedEffects: Object.freeze({ ...collection.expectedEffects }) }) });
}
function validateCommand(command, scope, sequence) {
  const c = command?.context;
  const collection = /^(arm|await|release|reconcile)-collection-/.test(command?.verb);
  const expected = collection ? scope.collection?.expectedEffects : scope.expectedEffects;
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > 128 || command?.format !== 'xm-v5desktop-lab-command-v1' ||
      command.runId !== scope.runId || command.nonce !== scope.nonce || command.sequence !== sequence ||
      command.requestId !== `lab-${sequence}` || c?.requestId !== command.requestId || !VERBS.includes(command.verb) ||
      c.databaseId !== scope.databaseId || c.restoreDatabaseId !== scope.restoreDatabaseId || c.storeId !== scope.storeId ||
      c.currency !== scope.currency || !effectsEqual(c.expectedEffects, expected)) throw Error('FOREIGN_OR_UNSUPPORTED_COMMAND');
  if (collection && (!scope.collection || c.operationKind !== 'collection' || c.collectionType !== scope.collection.type ||
      c.accountId !== scope.collection.accountId || !['before', 'after'].includes(c.cut))) throw Error('INVALID_COLLECTION_SCOPE');
  if (!collection && c.operationKind && c.operationKind !== 'pos') throw Error('WRONG_OPERATION_KIND');
  if (/^(await-pos|reconcile-pos|release-pos)/.test(command.verb) &&
      (!contract.metadata(c.operationId) || !['before', 'after'].includes(c.cut))) throw Error('INVALID_OPERATION_BARRIER');
  if (/^(await-collection|reconcile-collection|release-collection)/.test(command.verb) && !contract.metadata(c.operationId)) throw Error('INVALID_OPERATION_BARRIER');
  if (/^await-pos-/.test(command.verb) && command.verb !== `await-pos-${c.cut}-barrier`) throw Error('WRONG_BARRIER_CUT');
  if (/^arm-pos-/.test(command.verb) && command.verb !== `arm-pos-${c.cut}`) throw Error('WRONG_BARRIER_CUT');
  if (/^await-collection-/.test(command.verb) && command.verb !== `await-collection-${c.cut}-barrier`) throw Error('WRONG_BARRIER_CUT');
  if (/^arm-collection-/.test(command.verb) && command.verb !== `arm-collection-${c.cut}`) throw Error('WRONG_BARRIER_CUT');
  if (command.verb === 'reconcile-independent-restore-and-attachments' && !contract.metadata(c.nativeRequestId)) throw Error('INVALID_RESTORE_REQUEST');
  return Object.freeze({ ...c, runId: scope.runId, nonce: scope.nonce, sequence, requestId: command.requestId });
}
function verifyProof(command, proof, scope, sequence) {
  let c;
  try { c = validateCommand(command, scope, sequence); } catch { return false; }
  const verb = command.verb;
  if (verb.startsWith('await-pos-')) return v5.barrier(proof, c);
  if (verb === 'reconcile-pos-before-retry') return v5.posRecovery(proof, c, 'before-retry');
  if (verb === 'reconcile-pos-after-explicit-retry') return v5.posRecovery(proof, c, 'after-retry');
  if (verb.startsWith('await-collection-')) return v5.collectionBarrier(proof, c);
  if (verb === 'reconcile-collection-before-retry') return v5.collectionRecovery(proof, c, 'before-retry');
  if (verb === 'reconcile-collection-after-explicit-retry') return v5.collectionRecovery(proof, c, 'after-retry');
  if (verb === 'reconcile-independent-restore-and-attachments') return v5.recovery(proof, c);
  if (verb === 'verify-isolated-tidb-compatibility') return v5.tidb(proof, c);
  return !!(v5.identity(proof, c) && v5.independent(proof) && proof.restoreDatabaseId === c.restoreDatabaseId &&
    proof.isolatedRestoreTarget === true && proof.exclusiveRun === true && proof.noProductionCredentials === true &&
    proof.noLivePaymentProviders === true && proof.scenario === verb &&
    (!['attest-isolation', 'prepare-independent-recovery-archive'].includes(verb) || proof.emptyRestoreTarget === true) &&
    v5.SCENARIOS[verb]?.every(key => proof.checks?.[key] === true) &&
    (!verb.includes('collection-') || v5.collectionIdentity(proof, c) && proof.cut === c.cut) &&
    ['webBuildId', 'releaseId', 'entrySha256', 'operationId', 'action'].every(key => !c[key] || proof[key] === c[key]));
}
function windowsReport(report, plan, scope, records = []) {
  const errors = [];
  if (report?.format !== 'xm-v5desktop-acceptance-v1' || report.runId !== scope.runId || report.platform !== 'win32' ||
      report.fixture !== 'actual-application-synthetic-data' || report.offlinePosting !== false ||
      report.upgradeScope !== 'approved-source-runtime-switch') errors.push('report-identity');
  const cases = v5.summary(report?.cases).cases.filter(r => REQUIRED_WINDOWS_CASES.includes(r.id));
  const matrix = Array.isArray(report?.compatibilityMatrix) ? report.compatibilityMatrix : [];
  const releases = Array.isArray(plan?.releases) ? plan.releases : [];
  const webs = Array.isArray(plan?.webs) ? plan.webs : [];
  if (releases.length !== 2 || webs.length !== 2 || new Set(releases.map(r => r.id)).size !== 2 ||
      new Set(webs.map(w => w.id)).size !== 2 || matrix.length !== 4) errors.push('matrix-cardinality');
  const observedCommands = records.filter(r => r?.command?.verb === 'inspect' &&
    r.command.runId === scope.runId && r.command.nonce === scope.nonce &&
    r.result?.format === 'xm-v5desktop-result-v1' && r.result.runId === scope.runId && r.result.nonce === scope.nonce &&
    Number.isSafeInteger(r.command.sequence) && r.command.sequence >= 1 && r.command.sequence <= 512 &&
    r.result.sequence === r.command.sequence && !r.result.error).map(r => r.result.result);
  for (const shell of releases) for (const web of webs) {
    const matches = matrix.filter(r => r?.shellId === shell.id && r.webBuildId === web.id);
    const valid = observed => {
      const info = observed?.bridge;
      return observed?.platform === 'win32' && observed.connection === 'app' && observed.offlinePosting === false &&
        info?.onlineOnly === true && info.offlinePosting === false && info.shellVersion === shell.version &&
        info.webBuildId === web.id && info.protocolVersion === web.protocolVersion &&
        compatible({ ...shell, protocolVersion: info.protocolVersion, capabilities: info.negotiatedCapabilities },
          { ...web, minimumShellVersion: web.minimumShellVersion || contract.minimumShellVersion,
            requiredCapabilities: web.requiredCapabilities || [...contract.requiredCapabilities] }).compatible;
    };
    if (matches.length !== 1 || !valid(matches[0].observed) || !observedCommands.some(valid)) errors.push('matrix-observation');
  }
  // A report alone is never independent acceptance. Every lab reference must resolve to an acknowledged verified proof.
  const verified = records.filter(r => r?.command?.verb === 'verify' &&
    r.command.runId === scope.runId && r.command.nonce === scope.nonce && r.result?.runId === scope.runId &&
    r.result.nonce === scope.nonce && r.result.format === 'xm-v5desktop-result-v1' && !r.result.error &&
    Number.isSafeInteger(r.command.sequence) && r.command.sequence >= 1 && r.command.sequence <= 512 && r.result.sequence === r.command.sequence &&
    r.result.result?.verified === true && contract.metadata(r.result.result.observationId) &&
    r.labCommand?.sequence === r.command.parameters?.labSequence &&
    verifyProof(r.labCommand, r.proof, scope, r.labCommand.sequence) &&
    r.proof.observationId === r.result.result.observationId &&
    (!r.labCommand.verb.includes('collection-') ||
      (r.labCommand.verb.startsWith('await-collection-') ? r.command.parameters.kind === 'collection-barrier' :
        r.labCommand.verb.startsWith('reconcile-collection-') ? r.command.parameters.kind === 'collection' &&
          r.command.parameters.stage === (r.labCommand.verb === 'reconcile-collection-before-retry' ? 'before-retry' : 'after-retry') :
          r.command.parameters.kind === 'attest' && r.command.parameters.scenario === r.labCommand.verb)) &&
    ['requestId', 'databaseId', 'restoreDatabaseId', 'storeId', 'currency', 'operationId', 'cut', 'nativeRequestId', 'action', 'releaseId', 'entrySha256',
      'operationKind', 'collectionType', 'accountId', 'receiptId', 'webBuildId']
      .every(key => r.command.parameters?.context?.[key] === r.labCommand.context?.[key]) &&
    effectsEqual(r.command.parameters?.context?.expectedEffects, r.labCommand.context?.expectedEffects));
  const nativeRecords = records.filter(r => r?.command?.runId === scope.runId && r.command.nonce === scope.nonce &&
    r.result?.runId === scope.runId && r.result.nonce === scope.nonce && r.result.format === 'xm-v5desktop-result-v1' &&
    !r.result.error && Number.isSafeInteger(r.command.sequence) && r.command.sequence >= 1 && r.command.sequence <= 512 &&
    r.result.sequence === r.command.sequence);
  if (new Set(nativeRecords.map(r => r.command.sequence)).size !== nativeRecords.length) errors.push('duplicate-native-sequence');
  const hasNative = (verb, predicate) => nativeRecords.some(r => r.command.verb === verb && predicate(r.result.result, r.command.parameters || {}));
  for (const row of cases) {
    const hasLab = (verb, predicate = () => true) => verified.some(r => r.labCommand.verb === verb &&
      row.evidence.includes(r.proof.observationId) && predicate(r.labCommand.context, r.proof));
    let verifiedCase = false;
    if (/^pos-(before|after)-interruption$/.test(row.id)) verifiedCase = hasLab(`await-pos-${row.id.split('-')[1]}-barrier`);
    else if (/^pos-(before|after)-recovery$/.test(row.id)) verifiedCase =
      ['reconcile-pos-before-retry', 'reconcile-pos-after-explicit-retry'].every(verb =>
        hasLab(verb, c => c.cut === row.id.split('-')[1]));
    else if (/^collection-(before|after)-(interruption|recovery)$/.test(row.id)) {
      const cut = row.id.split('-')[1];
      const held = verified.filter(r => r.labCommand.verb === `await-collection-${cut}-barrier`);
      const input = h => {
        const read = (selector, predicate) => nativeRecords.filter(r => r.command.verb === 'read' && selector &&
          r.command.parameters?.selector === selector && r.command.sequence < h.command.sequence && predicate(r.result.result));
        return read(plan?.collection?.draftSelector, r => typeof r?.value === 'string' && r.value.length > 0).some(draft =>
          read(plan?.collection?.operationSelector, r => r?.value === h.labCommand.context.operationId).some(operation =>
            nativeRecords.some(flush => flush.command.verb === 'flush' && flush.result.result?.status === 'profile-flushed' &&
              flush.command.sequence > Math.max(draft.command.sequence, operation.command.sequence) && nativeRecords.some(submit =>
                submit.command.verb === 'click' && submit.command.parameters?.selector === plan?.collection?.submitSelector &&
                submit.result.result?.status === 'input-dispatched' && submit.command.sequence > flush.command.sequence &&
                submit.command.sequence < h.command.sequence))));
      };
      const interrupted = h => records.some(r => {
        const i = r?.interruption;
        return i?.format === 'xm-v6desktop-owned-interruption-v1' && i.runId === scope.runId && i.nonce === scope.nonce &&
          i.operationKind === 'collection' && i.operationId === h.labCommand.context.operationId && i.cut === cut &&
          i.observationId === h.proof.observationId && i.exitConfirmed === true && Number.isSafeInteger(i.pid) && i.pid > 0 &&
          typeof i.started === 'string' && /^[0-9]{1,20}$/.test(i.started) && typeof i.binary === 'string' && /[\\/]electron\.exe$/i.test(i.binary) &&
          typeof releases[1]?.executable === 'string' && i.binary.toLowerCase() === releases[1].executable.toLowerCase();
      });
      if (row.id.endsWith('interruption')) verifiedCase = held.some(h => row.evidence.includes(h.proof.observationId) && input(h) && interrupted(h));
      else verifiedCase = held.some(h => input(h) && interrupted(h) && verified.some(prior => {
        const c = h.labCommand.context;
        const same = r => r.labCommand.context.cut === cut && ['operationId', 'accountId', 'collectionType'].every(k => r.labCommand.context[k] === c[k]);
        return prior.labCommand.verb === 'reconcile-collection-before-retry' && same(prior) && row.evidence.includes(prior.proof.observationId) &&
          nativeRecords.some(r => r.command.verb === 'read' && r.command.parameters?.selector === plan?.collection?.operationSelector &&
            r.result.result?.value === c.operationId && r.command.sequence > h.command.sequence && r.command.sequence < prior.command.sequence) &&
          nativeRecords.some(restored => restored.command.verb === 'read' && restored.command.parameters?.selector === plan?.collection?.draftSelector &&
            restored.command.sequence > h.command.sequence && restored.command.sequence < prior.command.sequence && nativeRecords.some(original =>
              original.command.verb === 'read' && original.command.parameters?.selector === plan?.collection?.draftSelector &&
              original.command.sequence < h.command.sequence && original.result.result?.value === restored.result.result?.value &&
              typeof restored.result.result?.value === 'string' && restored.result.result.value.length > 0)) &&
          verified.some(release => release.labCommand.verb === 'release-collection-barrier' && same(release) &&
            release.labCommand.sequence > h.labCommand.sequence && release.labCommand.sequence < prior.labCommand.sequence) &&
          (cut !== 'after' || prior.proof.receiptId === h.proof.receiptId) && verified.some(final =>
            final.labCommand.verb === 'reconcile-collection-after-explicit-retry' && same(final) && row.evidence.includes(final.proof.observationId) &&
            final.labCommand.sequence > prior.labCommand.sequence && prior.labCommand.sequence > h.labCommand.sequence &&
            nativeRecords.filter(r => r.command.verb === 'click' && r.command.parameters?.selector === plan?.collection?.retrySelector &&
              r.result.result?.status === 'input-dispatched' && r.command.sequence > prior.command.sequence && r.command.sequence < final.command.sequence).length === 1 &&
            (cut !== 'after' || final.proof.receiptId === prior.proof.receiptId));
      }));
    }
    else if (row.id === 'menu-navigation') verifiedCase = ['dashboard', 'purchases', 'inventory', 'maintenance', 'returns', 'reports', 'settings']
      .every(action => hasLab('observe-native-menu-route-permissions-draft-session', c => c.action === action));
    else if (['restore', 'attachment-recovery'].includes(row.id)) verifiedCase = hasLab('reconcile-independent-restore-and-attachments', c =>
      hasNative('outcome', (r, p) => p.requestId === c.nativeRequestId && r?.status === 'completed' && r.verified === 'independent-reconciliation'));
    else if (row.id === 'network-interruption') verifiedCase = hasLab('verify-network-restart-no-financial-replay') &&
      hasNative('network', (_r, p) => p.offline === true) && hasNative('network', (_r, p) => p.offline === false);
    else if (row.id === 'upgrade-verification' || row.id === 'rollback-verification') verifiedCase =
      hasLab(row.id === 'upgrade-verification' ? 'verify-source-upgrade' : 'verify-source-rollback');
    else if (row.id === 'native-startup') verifiedCase = observedCommands.some(r => r?.connection === 'app' &&
      r.platform === 'win32' && r.bridge?.webBuildId === webs[1]?.id && r.bridge?.shellVersion === releases[1]?.version &&
      r.offlinePosting === false && r.bridge?.offlinePosting === false &&
      contract.requiredCapabilities.every(c => r.bridge?.negotiatedCapabilities?.includes(c)));
    else if (row.id === 'backup') verifiedCase = hasNative('outcome', r => r?.status === 'completed' && r.verified === 'file-readback');
    else if (row.id === 'native-print-cancel') verifiedCase = hasNative('menu', (r, p) => p.action === 'print' &&
      r?.status === 'cancelled' && r.success === false);
    else if (row.id === 'native-print-submit') verifiedCase = plan.allowHardwarePrint === true &&
      hasNative('printers', r => r?.printers?.some(p => p.name === plan.defaultPrinterName && p.isDefault === true)) &&
      hasNative('menu', (r, p) => p.action === 'print' && r?.status === 'submitted' && r.success === true);
    else if (row.id === 'version-compatibility') verifiedCase = !errors.some(e => e.startsWith('matrix-'));
    if (row.status === 'passed' && !verifiedCase) { row.status = 'BLOCKED_BY_ENVIRONMENT'; row.automated = false; }
  }
  const technical = errors.length === 0 && cases.every(r => r.status === 'passed');
  return { format: 'xm-v6external-windows-verification-v1', runId: scope.runId, cases, errors,
    windowsSourceRuntimeVerified: technical, accepted: false, externalAcceptance: 'BLOCKED_BY_ENVIRONMENT',
    tidbAcceptance: 'SEPARATE_REQUIRED', hardwarePrintingVerified: false, installedUpgradeVerified: false,
    signingVerified: false, offlinePosting: false, automaticMutationReplay: false };
}
module.exports = Object.freeze({ WINDOWS_CASES, COLLECTION_CASES, REQUIRED_WINDOWS_CASES, VERBS, DB, assertIsolation, validateCommand, verifyProof, windowsReport });
