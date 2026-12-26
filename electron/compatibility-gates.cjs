'use strict';
const contract = require('./contract.cjs');
const requiredNativeCases = Object.freeze([
  'pos-kill-before-commit', 'pos-kill-after-commit', 'native-print-submit', 'native-print-cancel',
  'native-print-failure', 'native-menu-permissions', 'native-menu-draft-session',
  'native-offline-restart', 'native-backup-independent-restore', 'installed-upgrade-rollback',
]);
function object(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
function compatible(shell, web) {
  if (!object(shell) || !object(web)) return { compatible: false, reason: 'metadata' };
  const caps = Array.isArray(shell.capabilities) ? shell.capabilities : [];
  const required = [...contract.requiredCapabilities, ...(Array.isArray(web.requiredCapabilities) ? web.requiredCapabilities : [])];
  const reason = !contract.metadata(shell.id) || !contract.metadata(web.id) || !Array.isArray(web.requiredCapabilities) ||
    web.requiredCapabilities.some(cap => !contract.metadata(cap)) ? 'metadata' :
    shell.protocolVersion !== contract.protocolVersion || web.protocolVersion !== contract.protocolVersion ? 'protocol' :
    !contract.versionAtLeast(shell.version, contract.minimumShellVersion) || !contract.versionAtLeast(shell.version, web.minimumShellVersion) ? 'shell-version' :
    required.some(cap => typeof cap !== 'string' || !caps.includes(cap)) ? 'capabilities' : undefined;
  return { compatible: !reason, ...(reason ? { reason } : {}) };
}
function compatibilityMatrix(shells, webs) {
  for (const [name, values] of [['shells', shells], ['webs', webs]]) {
    if (!Array.isArray(values) || !values.length || values.length > 16 || values.some(v => !object(v) || !contract.metadata(v.id)) ||
        new Set(values.map(v => v.id)).size !== values.length) throw new Error(`Invalid ${name} matrix`);
  }
  return shells.flatMap(shell => webs.map(web => ({ shellId: shell.id, webBuildId: web.id, ...compatible(shell, web), verifiedLatest: false })));
}
/** A package switch is not a financial reversal or a database restoration. */
function upgradeGate(plan) {
  const errors = [];
  if (!object(plan) || !object(plan.from) || !object(plan.to) || !object(plan.rollback) || !object(plan.web)) return { allowed: false, errors: ['metadata'] };
  for (const [name, release] of [['from', plan.from], ['to', plan.to], ['rollback', plan.rollback]]) {
    if (!compatible(release, plan.web).compatible) errors.push(`${name}:incompatible`);
    if (!contract.metadata(release.appId) || release.appId !== plan.from.appId) errors.push(`${name}:application-identity`);
    if (release.platform !== plan.from.platform || release.arch !== plan.from.arch || !['win32', 'linux', 'darwin'].includes(release.platform) || !['x64', 'arm64'].includes(release.arch)) errors.push(`${name}:platform`);
    if (!Number.isSafeInteger(release.profileVersion) || release.profileVersion < 1 || release.profileVersion !== plan.from.profileVersion) errors.push(`${name}:profile`);
    if (release.offlinePosting !== false || release.automaticMutationReplay !== false) errors.push(`${name}:offline-posting`);
    if (release.migratesBusinessData !== false) errors.push(`${name}:data-migration`);
    if (typeof release.artifactSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(release.artifactSha256)) errors.push(`${name}:artifact-digest`);
  }
  if (plan.rollback.id !== plan.from.id || plan.rollback.artifactSha256 !== plan.from.artifactSha256) errors.push('rollback:original-artifact');
  if (!contract.versionAtLeast(plan.to.version, plan.from.version)) errors.push('upgrade:version-order');
  if (plan.preserveProfile !== true || plan.preserveDrafts !== true || plan.preserveOperationIds !== true || plan.restoreDatabase !== false) errors.push('preservation');
  return { allowed: errors.length === 0, errors, nativeUpgradeVerified: false, signingVerified: false };
}
/** Evidence must identify the fixture vs actual app; native runtime alone is not a business proof. */
function acceptanceGate(evidence) {
  const failures = [];
  if (!object(evidence) || evidence.format !== 'xm-native-acceptance-v1' || evidence.environment !== 'native-electron' ||
      evidence.fixture !== 'actual-application' || !contract.metadata(evidence.runId) || !contract.metadata(evidence.shellBuildId) ||
      !contract.metadata(evidence.webBuildId) || !contract.metadata(evidence.platform)) failures.push('actual-native-application-evidence');
  const cases = Array.isArray(evidence?.cases) ? evidence.cases : [];
  for (const id of requiredNativeCases) {
    const rows = cases.filter(row => object(row) && row.id === id);
    if (rows.length !== 1 || rows[0].status !== 'passed' || rows[0].actualNative !== true || rows[0].syntheticFault !== false ||
        !Array.isArray(rows[0].evidence) || !rows[0].evidence.length || rows[0].evidence.some(value => !contract.metadata(value))) failures.push(id);
  }
  return { accepted: failures.length === 0, failures, signingVerified: false };
}
module.exports = Object.freeze({ requiredNativeCases, compatible, compatibilityMatrix, upgradeGate, acceptanceGate });
