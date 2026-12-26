'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const contract = require('./contract.cjs');

function inspectPackage(root, webBuildId) {
  if (!contract.metadata(webBuildId)) throw new Error('A public hosted web build ID is required; never substitute the shell version.');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (pkg.main !== 'electron/main.cjs' || !pkg.build?.files?.includes('electron/**/*')) throw new Error('The package must include the native entry, preload, and contract.');
  if (!contract.versionAtLeast(pkg.version, contract.minimumShellVersion)) throw new Error('Package shell version is below the supported floor.');
  if (pkg.build.files.some(rule => typeof rule !== 'string' || rule.startsWith('!electron'))) throw new Error('Native package files must not be excluded.');
  const packageFiles = [];
  for (const file of ['main.cjs', 'preload.cjs', 'contract.cjs', 'compatibility-gates.cjs', 'release-preflight.cjs']) {
    const location = path.join(root, 'electron', file);
    if (!fs.lstatSync(location).isFile()) throw new Error(`Missing or symlinked native package file: ${file}`);
    const source = fs.readFileSync(location);
    packageFiles.push({ path: `electron/${file}`, bytes: source.length, sha256: crypto.createHash('sha256').update(source).digest('hex') });
  }
  if (pkg.build.appId !== 'com.milon.sales-tracker' || pkg.build.nsis?.deleteAppDataOnUninstall === true) throw new Error('Application identity and upgrade profile must remain stable.');
  const targets = pkg.build.win?.target ?? [];
  if (!['nsis', 'portable'].every(name => targets.some(target => target.target === name && target.arch?.includes('x64')))) throw new Error('Both installed and portable x64 targets are required.');
  return { shellVersion: pkg.version, webBuildId, protocolVersion: contract.protocolVersion,
    minimumShellVersion: contract.minimumShellVersion, requiredCapabilities: [...contract.requiredCapabilities],
    packageFiles, applicationId: pkg.build.appId, packageGate: 'source-files-only',
    updateMode: 'manual', signedReleaseVerified: false, nativeAcceptanceVerified: false,
    hostedBuildEnvironment: { VITE_XM_WEB_BUILD_ID: webBuildId }, fullRestoreEnabled: false };
}
module.exports = { inspectPackage };
if (require.main === module) {
  try { console.log(JSON.stringify(inspectPackage(path.resolve(__dirname, '..'), process.argv[2]), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
