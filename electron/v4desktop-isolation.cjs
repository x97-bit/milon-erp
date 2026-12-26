'use strict';
/** Opt-in only: this is an isolation guard, never a backend/financial proof. */
const fs = require('node:fs');
const path = require('node:path');
const contract = require('./contract.cjs');
const MARKER = 'XM-V4-DISPOSABLE.json';
function canonical(location) {
  const resolved = path.resolve(location);
  const stat = fs.lstatSync(resolved);
  if (stat.isSymbolicLink() || !stat.isDirectory() || fs.realpathSync(resolved).toLowerCase() !== resolved.toLowerCase()) {
    throw new Error('Acceptance root must be a direct ordinary directory, not a link/junction');
  }
  return resolved;
}
function readMarker(root) {
  const file = path.join(root, MARKER);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw new Error('Invalid disposable marker');
  const marker = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (marker.format !== 'xm-v4desktop-isolation-v1' || !contract.metadata(marker.runId) ||
      marker.isolatedBackend !== true || marker.syntheticDataOnly !== true ||
      !/^xm_v4desktop_[A-Za-z0-9_]{1,64}$/.test(marker.databaseId) ||
      !/^xm_v4desktop_[A-Za-z0-9_]{1,64}$/.test(marker.restoreDatabaseId) || marker.databaseId === marker.restoreDatabaseId) {
    throw new Error('Explicit synthetic, isolated, distinct source/restore database declarations required');
  }
  let origin;
  try { origin = new URL(marker.origin); } catch { throw new Error('Invalid acceptance origin'); }
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port ||
      Number(origin.port) < 1024 || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
      marker.origin !== origin.origin) throw new Error('Acceptance permits an explicit 127.0.0.1 HTTP origin and port only');
  return marker;
}
function configure(app, env, platform = process.platform) {
  if (env.XM_V4_DESKTOP_ACCEPTANCE !== '1' || platform !== 'win32') throw new Error('Acceptance requires explicit Windows opt-in');
  const location = env.XM_V4_DESKTOP_ROOT;
  if (typeof location !== 'string' || !path.isAbsolute(location) || location.startsWith('\\\\') ||
      (path.sep === '\\' && !/^[A-Za-z]:\\/.test(location))) throw new Error('Explicit local absolute acceptance root required');
  const root = canonical(location);
  if (root === path.parse(root).root || root.toLowerCase() === path.resolve(app.getPath('userData')).toLowerCase()) {
    throw new Error('Never use an installed/default profile or filesystem root');
  }
  const marker = readMarker(root);
  const allowed = new Set([MARKER, 'user-data', 'startup.json']);
  if (env.XM_V5_DESKTOP_AUTOMATION === '1' && env.XM_V5_DESKTOP_CONSENT === 'AUTOMATE-ISOLATED-SYNTHETIC') allowed.add('automation');
  if (fs.readdirSync(root).some(name => !allowed.has(name))) throw new Error('Acceptance root contains unowned files');
  const profile = path.join(root, 'user-data');
  if (fs.existsSync(profile)) canonical(profile);
  else fs.mkdirSync(profile, { mode: 0o700 });
  const startup = path.join(root, 'startup.json');
  if (fs.existsSync(startup)) {
    const stat = fs.lstatSync(startup);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw new Error('Unsafe startup evidence path');
  }
  // Prevent a default Chromium session path from surviving the profile switch.
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  if (!app.requestSingleInstanceLock({ runId: marker.runId })) throw new Error('Acceptance profile already has a running native instance');
  return Object.freeze({ origin: marker.origin, root, runId: marker.runId,
    installNetworkIsolation(session) {
      session.webRequest.onBeforeRequest((details, callback) => {
        let allowed = details.url === 'about:blank' || details.url.startsWith('data:');
        try { const url = new URL(details.url); allowed ||= !url.username && !url.password && url.origin === marker.origin; }
        catch { /* malformed requests are denied */ }
        callback({ cancel: !allowed });
      });
      session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      session.setPermissionCheckHandler(() => false);
    },
    recordStartup(info) {
      // No arbitrary renderer payload, credentials, drafts or business records.
      const evidence = { format: 'xm-v4desktop-startup-v1', runId: marker.runId, platform,
        shellVersion: info.shellVersion, webBuildId: info.webBuildId, protocolVersion: info.protocolVersion,
        capabilities: info.negotiatedCapabilities, isolatedProfile: true, loopbackOnly: true,
        nativeBridgeObserved: true, actualApplicationVerified: false, financialReconciliationVerified: false,
        hardwarePrintingVerified: false, upgradeVerified: false, signingVerified: false };
      try { fs.writeFileSync(startup, JSON.stringify(evidence) + '\n', { mode: 0o600, flag: 'w' }); }
      catch { throw new Error('Acceptance startup evidence could not be recorded'); }
    },
  });
}
module.exports = Object.freeze({ MARKER, configure });
