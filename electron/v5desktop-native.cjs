'use strict';
// Opt-in acceptance controller. No arbitrary script/IPC/path commands and no dialog/printer replacements.
const fs = require('node:fs');
const path = require('node:path');
const contract = require('./contract.cjs');
const evidence = require('./v5desktop-evidence.cjs');
const MENUS = Object.freeze({ 'new-sale': [0, 'CmdOrCtrl+N'], dashboard: [1, 'CmdOrCtrl+1'], purchases: [1, 'CmdOrCtrl+2'],
  inventory: [1, 'CmdOrCtrl+3'], maintenance: [1, 'CmdOrCtrl+4'], returns: [1, 'CmdOrCtrl+5'],
  reports: [1, 'CmdOrCtrl+6'], settings: [1, 'CmdOrCtrl+7'], backup: [0, 'CmdOrCtrl+B'], print: [0, 'CmdOrCtrl+P'], restore: [4, null] });
function direct(file, directory = false) {
  const absolute = path.resolve(file);
  if (!path.isAbsolute(file) || absolute.startsWith('\\\\')) throw new Error('Direct local absolute path required');
  const stat = fs.lstatSync(absolute);
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile()) ||
      fs.realpathSync(absolute).toLowerCase() !== absolute.toLowerCase()) throw new Error('Indirect/invalid acceptance path');
  return stat;
}
function readJSON(file, maximum = 65536) {
  const stat = direct(file);
  if (stat.size > maximum) throw new Error('Oversized acceptance message');
  const text = fs.readFileSync(file, 'utf8');
  if (Buffer.byteLength(text) > maximum) throw new Error('Oversized acceptance message');
  const value = JSON.parse(text);
  return value;
}
function writeJSON(file, value) {
  direct(path.dirname(file), true);
  if (fs.existsSync(file)) throw new Error('Evidence is append-only; existing destination denied');
  const fd = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function selector(value) {
  // Deliberately small grammar; no combinators, pseudo selectors, scripts or arbitrary attributes.
  if (typeof value !== 'string' || value.length > 160 || !/^(?:#[A-Za-z][A-Za-z0-9_-]*|\[data-testid="[A-Za-z0-9_-]+"\])$/.test(value)) {
    throw new Error('Use one stable ID or data-testid selector');
  }
  return value;
}
function cleanResult(value) {
  const result = {};
  for (const key of ['operation', 'requestId', 'status', 'success', 'verified', 'format']) {
    if (typeof value?.[key] === 'boolean' || (typeof value?.[key] === 'string' && value[key].length <= 128)) result[key] = value[key];
  }
  return result;
}
function configure(isolation, app, env) {
  if (!isolation || env.XM_V5_DESKTOP_AUTOMATION !== '1' || process.platform !== 'win32' ||
      env.XM_V5_DESKTOP_CONSENT !== 'AUTOMATE-ISOLATED-SYNTHETIC') throw new Error('V5 requires explicit Windows/V4 isolated automation consent');
  const directory = path.join(isolation.root, 'automation');
  direct(directory, true);
  const config = readJSON(path.join(directory, 'controller.json'), 4096);
  if (config.format !== 'xm-v5desktop-controller-v1' || config.runId !== isolation.runId ||
      !/^[a-f0-9]{64}$/.test(config.nonce) || config.syntheticDataOnly !== true) throw new Error('Invalid controller identity');
  const outcomes = new Map();
  const start = env.XM_V5_DESKTOP_START_SEQUENCE || '1';
  if (!/^[1-9][0-9]{0,2}$/.test(start) || Number(start) > 512) throw new Error('Invalid non-replaying start sequence');
  if (Number(start) > 1) {
    const prior = readJSON(path.join(directory, `result.${Number(start) - 1}.json`));
    if (prior.nonce !== config.nonce || prior.runId !== config.runId || prior.sequence !== Number(start) - 1 || prior.error) throw new Error('Restart requires an acknowledged previous command');
  }
  let hooks, sequence = Number(start), stopped = false, timer;
  function observeResult(value) {
    const result = cleanResult(value);
    if (result.requestId && outcomes.size < 128) outcomes.set(result.requestId, result);
  }
  async function documentAction(parameters, operation) {
    const window = hooks.getWindow();
    if (!window || window.isDestroyed() || !hooks.isAppURL(window.webContents.getURL()) ||
        !hooks.getBridgeInfo().negotiatedCapabilities.includes('bridge-lease-v1')) throw new Error('Actual negotiated application document required');
    const documentURL = window.webContents.getURL();
    const webBuildId = hooks.getBridgeInfo().webBuildId;
    function sameDocument() {
      if (window !== hooks.getWindow() || window.isDestroyed() || window.webContents.getURL() !== documentURL ||
          !hooks.isAppURL(window.webContents.getURL()) || hooks.getBridgeInfo().webBuildId !== webBuildId ||
          !hooks.getBridgeInfo().negotiatedCapabilities.includes('bridge-lease-v1')) throw new Error('Document/lease changed while locating input');
    }
    const target = selector(parameters.selector);
    // Only geometry and synthetic draft values are read. Renderer data never selects a native path.
    const literal = JSON.stringify(target);
    const waitForElement = `let all; const deadline=Date.now()+10000;
      do { all=document.querySelectorAll(${literal}); if(all.length>1) throw Error('Selector is ambiguous');
        if(all.length===1) break; if(Date.now()>deadline) throw Error('Selector unavailable');
        await new Promise(resolve=>setTimeout(resolve,50)); } while(true);`;
    if (operation === 'read') {
      const result = await window.webContents.executeJavaScript(`(async () => {
      ${waitForElement}
      const e = all[0]; if(e.matches('input[type=password],input[type=file]')) throw Error('Sensitive field denied');
      const value = ('value' in e ? e.value : e.textContent).trim();
      if(value.length > 2048) throw Error('Oversized synthetic draft');
      return {value, operationId: e.getAttribute('data-operation-id'), pathname: location.pathname};
      })()`);
      sameDocument();
      return result;
    }
    if (operation === 'fill' && (typeof parameters.value !== 'string' || parameters.value.length > 128 ||
        !/^(?:XM-V5-[A-Za-z0-9 _.-]+|[0-9]{1,8}(?:\.[0-9]{1,4})?)$/.test(parameters.value))) throw new Error('Only explicit synthetic labels/numbers may be inserted; no credentials');
    const box = await window.webContents.executeJavaScript(`(async () => {
      ${waitForElement}
      const e = all[0]; if(e.matches('input[type=password],input[type=file]') || e.disabled) throw Error('Unsafe/disabled input');
      ${operation === 'fill' ? "if(!e.matches('input[type=text],input[type=number],input:not([type]),textarea')) throw Error('Not a synthetic editable field');" : ''}
      e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect();
      const x=Math.round(r.left+r.width/2), y=Math.round(r.top+r.height/2);
      if(!r.width || !r.height || x<0 || y<0 || x>=innerWidth || y>=innerHeight || !e.contains(document.elementFromPoint(x,y))) throw Error('Target not visibly clickable');
      return {x,y};
    })()`);
    sameDocument();
    window.focus();
    window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...box });
    window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...box });
    if (operation === 'fill') {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers: ['control'] });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers: ['control'] });
      await window.webContents.insertText(parameters.value);
    }
    return { status: 'input-dispatched', financialSuccess: false };
  }
  async function execute(command) {
    if (!command || command.runId !== isolation.runId || command.nonce !== config.nonce || command.sequence !== sequence) throw new Error('Stale/foreign acceptance command');
    const p = command.parameters || {};
    switch (command.verb) {
      case 'inspect': {
        const window = hooks.getWindow();
        const info = hooks.getBridgeInfo();
        return { status: 'observed', platform: process.platform, packaged: app.isPackaged,
          applicationName: app.getName(), url: window?.webContents.getURL().startsWith('data:') ? 'offline-or-loading' : window?.webContents.getURL(),
          connection: hooks.getConnectionState(), bridge: info, offlinePosting: false, hardwarePrintingVerified: false, signingVerified: false };
      }
      case 'read': case 'click': case 'fill': return documentAction(p, command.verb);
      case 'menu': {
        if (!Object.hasOwn(MENUS, p.action)) throw new Error('Unknown native menu command');
        const [group, accelerator] = MENUS[p.action];
        const items = hooks.Menu.getApplicationMenu()?.items[group]?.submenu?.items;
        const item = accelerator ? items?.find(i => i.accelerator === accelerator) : items?.[1];
        if (!item || !item.enabled || typeof item.click !== 'function') throw new Error('Reviewed native menu item unavailable');
        // Call the actual MenuItem callback, never a replaced print/dialog adapter.
        return cleanResult(await item.click(item, hooks.getWindow(), {}));
      }
      case 'outcome': return outcomes.get(p.requestId) || { status: 'pending' };
      case 'printers': return { printers: (await hooks.getWindow().webContents.getPrintersAsync()).map(p => ({ name: p.name, isDefault: p.isDefault, status: p.status })) };
      case 'verify': {
        if (!Number.isSafeInteger(p.labSequence) || p.labSequence < 1 || p.labSequence > 128) throw new Error('Invalid lab sequence');
        const proof = readJSON(path.join(directory, `lab.result.${p.labSequence}.json`), 10 * 1024 * 1024);
        const context = { ...p.context, runId: isolation.runId, nonce: config.nonce, sequence: p.labSequence };
        let verified = false;
        if (p.kind === 'barrier') verified = context.operationKind !== 'collection' && evidence.barrier(proof, context);
        else if (p.kind === 'pos') verified = context.operationKind !== 'collection' && evidence.posRecovery(proof, context, p.stage);
        else if (p.kind === 'collection-barrier') verified = evidence.collectionBarrier(proof, context);
        else if (p.kind === 'collection') verified = evidence.collectionRecovery(proof, context, p.stage);
        else if (p.kind === 'recovery') verified = evidence.recovery(proof, context);
        else if (p.kind === 'tidb') verified = evidence.tidb(proof, context);
        else if (p.kind === 'attest') verified = !!(evidence.identity(proof, context) && evidence.independent(proof) &&
          proof.restoreDatabaseId === context.restoreDatabaseId && proof.isolatedRestoreTarget === true &&
          (!['attest-isolation', 'prepare-independent-recovery-archive'].includes(p.scenario) || proof.emptyRestoreTarget === true) &&
          proof.exclusiveRun === true && proof.noProductionCredentials === true && proof.noLivePaymentProviders === true &&
          proof.scenario === p.scenario && evidence.SCENARIOS[p.scenario]?.every(check => proof.checks?.[check] === true) &&
          (!p.scenario?.includes('collection-') || evidence.collectionIdentity(proof, context) && proof.cut === context.cut) &&
          (!context.webBuildId || proof.webBuildId === context.webBuildId) &&
          (!context.releaseId || proof.releaseId === context.releaseId) &&
          (!context.entrySha256 || proof.entrySha256 === context.entrySha256) &&
          (!context.operationId || proof.operationId === context.operationId) &&
          (!context.action || proof.action === context.action));
        else throw new Error('Unknown proof kind');
        return { verified: !!verified, observationId: verified ? proof.observationId : null,
          receiptId: verified && contract.metadata(proof.receiptId) ? proof.receiptId : null };
      }
      case 'network': {
        if (typeof p.offline !== 'boolean') throw new Error('Explicit network mode required');
        if (p.offline) {
          await hooks.session.flushStorageData();
          hooks.session.enableNetworkEmulation({ offline: true });
          hooks.getWindow().reload(); // A real dirty-document veto remains honored.
        } else { hooks.session.disableNetworkEmulation(); await hooks.retryConnection(); }
        return { status: 'network-mode-applied', offline: p.offline, machineNetworkChanged: false };
      }
      case 'flush': await hooks.session.flushStorageData(); return { status: 'profile-flushed' };
      case 'close': stopped = true; setTimeout(() => app.quit(), 100); return { status: 'close-requested' };
      default: throw new Error('Unsupported fixed acceptance verb');
    }
  }
  async function poll() {
    if (stopped) return;
    const file = path.join(directory, `command.${sequence}.json`);
    if (fs.existsSync(file)) {
      try {
        direct(directory, true);
        const command = readJSON(file, 4096);
        const result = await execute(command);
        writeJSON(path.join(directory, `result.${sequence}.json`), { format: 'xm-v5desktop-result-v1', runId: isolation.runId,
          nonce: config.nonce, sequence, result });
        sequence++;
        if (sequence > 512) stopped = true;
      } catch {
        // Do not export exception messages (which may contain renderer data or local paths).
        try { writeJSON(path.join(directory, `result.${sequence}.json`), { format: 'xm-v5desktop-result-v1', runId: isolation.runId,
          nonce: config.nonce, sequence, error: 'NATIVE_COMMAND_FAILED' }); } catch { /* Append-only evidence failure is fatal to this controller. */ }
        stopped = true;
      }
    }
    if (!stopped) { timer = setTimeout(poll, 75); timer.unref?.(); }
  }
  app.on('before-quit', () => { stopped = true; clearTimeout(timer); });
  return Object.freeze({ observeResult,
    prepareSession(session) { if (env.XM_V5_DESKTOP_NETWORK_OFFLINE === '1') session.enableNetworkEmulation({ offline: true }); },
    attach(value) { if (hooks) throw new Error('Controller already attached'); hooks = value; poll(); },
  });
}
module.exports = Object.freeze({ MENUS, direct, readJSON, writeJSON, selector, cleanResult, configure });
