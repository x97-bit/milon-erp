'use strict';
/** Opt-in future native contract harness. Never loads hosted app, DB or a provider.
 * Its synthetic fixture evidence must NOT close actual-app/hardware findings. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const contract = require('./contract.cjs');
const { acceptanceGate } = require('./compatibility-gates.cjs');
function fixtureHTML() {
  return `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>XM synthetic native fixture</title>
  <h1>مختبر سطح المكتب الاصطناعي — ليس التطبيق المالي</h1><button id="submit">إرسال اصطناعي</button><output id="state"></output>
  <script>
  window.operation = JSON.parse(localStorage.getItem('xm-native-draft') || 'null');
  window.started = false;
  document.querySelector('#submit').onclick = async () => {
    if (!window.operation) window.operation = { operationId: crypto.randomUUID(), draft: { barcode: 'SYNTHETIC', quantity: 1, total: 50000, currency: 'IQD' } };
    localStorage.setItem('xm-native-draft', JSON.stringify(window.operation));
    window.started = true;
    const response = await fetch('/submit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(window.operation) });
    window.receipt = await response.json();
  };
  window.nativeReady = (async () => {
    const api = window.electronAPI, info = await api.getBridgeInfo();
    window.commands = [];
    api.onDesktopCommand(value => window.commands.push(value.action));
    window.results = [];
    api.onOperationResult(value => window.results.push(value));
    api.onRequestBackup(request => api.sendBackupData({ requestId: request.requestId, data: { version: 'synthetic-v1', exportDate: '2026-12-24T00:00:00Z', data: { fixture: true } } }));
    return api.bridgeReady({ protocolVersion: 1, capabilities: ${JSON.stringify([...contract.requiredCapabilities, 'portable-backup-v1'])}, webBuildId: 'native-synthetic-fixture', bridgeId: 'fixture-lease', minimumShellVersion: '1.0.0' });
  })();
  </script></html>`;
}
function rootGate(root) {
  const resolved = path.resolve(root);
  if (!fs.existsSync(path.join(resolved, '.xm-native-disposable'))) throw new Error('A pre-created isolated root with .xm-native-disposable marker is required');
  if (fs.lstatSync(resolved).isSymbolicLink()) throw new Error('Symlinked profile root denied');
  if (!fs.lstatSync(path.join(resolved, '.xm-native-disposable')).isFile()) throw new Error('Disposable marker must be an ordinary file');
  if (fs.realpathSync(resolved) !== resolved) throw new Error('Indirect profile path denied');
  if (fs.readdirSync(resolved).some(file => file !== '.xm-native-disposable')) throw new Error('Disposable root must be empty except its marker; never reuse native evidence');
  return resolved;
}
function runNative(binary, root) {
  root = rootGate(root);
  if (!path.isAbsolute(binary) || !fs.statSync(binary).isFile()) throw new Error('Explicit installed native Electron executable required; no download fallback');
  const runs = [];
  for (const cut of ['before', 'after']) {
    const profile = path.join(root, cut);
    fs.mkdirSync(profile, { recursive: true });
    for (const stage of ['kill', 'restart']) {
      const result = spawnSync(binary, [__filename, '--child', profile, cut, stage], {
        env: { PATH: process.env.PATH, HOME: root, NODE_ENV: 'test', DISPLAY: process.env.DISPLAY,
          XAUTHORITY: process.env.XAUTHORITY, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR }, timeout: 45000, encoding: 'utf8', maxBuffer: 16000,
      });
      const expectedKill = stage === 'kill' && (result.signal === 'SIGKILL' || result.status === 137);
      if (result.error || (!expectedKill && result.status !== 0)) throw new Error(`Native ${cut}/${stage} failed: ${String(result.error || result.stderr).slice(0, 1000)}`);
      const evidenceFile = path.join(profile, stage === 'kill' ? 'cut.json' : 'restart.json');
      if (!fs.existsSync(evidenceFile)) throw new Error(`Native evidence missing for ${cut}/${stage}; termination alone is not success`);
      runs.push(JSON.parse(fs.readFileSync(evidenceFile, 'utf8')));
    }
  }
  const evidence = { format: 'xm-native-acceptance-v1', runId: crypto.randomUUID(), environment: 'native-electron',
    fixture: 'synthetic-native-contract', platform: process.platform, shellBuildId: 'local-source', webBuildId: 'native-synthetic-fixture',
    cases: runs, actualApplicationVerified: false, hardwarePrintingVerified: false, databaseRecoveryVerified: false };
  evidence.acceptance = acceptanceGate(evidence);
  fs.writeFileSync(path.join(root, 'native-contract-evidence.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  return evidence;
}
async function child(profile, cut, stage) {
  const electron = require('electron');
  electron.app.setPath('userData', profile);
  const journalFile = path.join(profile, 'synthetic-journal.json');
  const loadJournal = () => fs.existsSync(journalFile) ? JSON.parse(fs.readFileSync(journalFile, 'utf8')) : { operations: {}, sales: 0, inventory: 0, cash: 0 };
  const save = (file, value) => {
    const fd = fs.openSync(path.join(profile, file), 'w', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(value, null, 2) + '\n'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
  };
  const http = require('node:http');
  const server = http.createServer((request, response) => {
    if (request.url === '/submit' && request.method === 'POST') {
      let text = '';
      request.on('data', chunk => { text += chunk; if (text.length > 4096) request.destroy(); });
      request.on('end', async () => {
        const operation = JSON.parse(text);
        if (stage === 'kill' && cut === 'before') {
          save('cut.json', { id: 'pos-kill-before-commit', stage, operation, journal: loadJournal(), actualNative: true, syntheticFault: true });
          await electron.session.defaultSession.flushStorageData();
          process.kill(process.pid, 'SIGKILL'); return;
        }
        const journal = loadJournal();
        if (!journal.operations[operation.operationId]) {
          journal.operations[operation.operationId] = { operationId: operation.operationId, receiptId: 'synthetic-' + operation.operationId, draft: operation.draft };
          journal.sales++; journal.inventory++; journal.cash++;
          save('synthetic-journal.json', journal);
        }
        if (stage === 'kill') {
          save('cut.json', { id: 'pos-kill-after-commit', stage, operation, journal, actualNative: true, syntheticFault: true });
          await electron.session.defaultSession.flushStorageData();
          process.kill(process.pid, 'SIGKILL'); return;
        }
        response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(journal.operations[operation.operationId]));
      }); return;
    }
    response.setHeader('content-type', 'text/html; charset=utf-8'); response.end(fixtureHTML());
  });
  // Used only after explicit future run; loopback fixture never routes to live app.
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const originFile = path.join(profile, 'origin-port');
  let port = server.address().port;
  if (stage === 'kill') fs.writeFileSync(originFile, String(port));
  else {
    const originalPort = Number(fs.readFileSync(originFile, 'utf8'));
    await new Promise(resolve => server.close(resolve));
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(originalPort, '127.0.0.1', resolve); });
    port = originalPort;
  }
  const origin = `http://127.0.0.1:${port}`;
  // Exactly two URL constants are substituted; native windows, menus, preload,
  // lifecycle and IPC use the current production main source. No production hook.
  let source = fs.readFileSync(path.join(__dirname, 'main.cjs'), 'utf8');
  if (!source.includes("const DEV_URL = `http://localhost:${SERVER_PORT}`;") ||
      !source.includes("const PROD_URL = 'https://mustafa.manus.space';")) throw new Error('Native source origin changed; fixture adapter must be reviewed before execution');
  source = source.replace("const DEV_URL = `http://localhost:${SERVER_PORT}`;", `const DEV_URL = ${JSON.stringify(origin)};`)
    .replace("const PROD_URL = 'https://mustafa.manus.space';", `const PROD_URL = ${JSON.stringify(origin)};`);
  const safeElectron = { ...electron, app: new Proxy(electron.app, { get(target, key) {
    if (key === 'whenReady') return () => ({ then() {} });
    if (key === 'getVersion') return () => '1.0.0';
    const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
  } }) };
  await electron.app.whenReady();
  electron.session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    let allowed = details.url.startsWith('data:') || details.url === 'about:blank';
    try { allowed ||= new URL(details.url).origin === origin; } catch { /* deny */ }
    callback({ cancel: !allowed });
  });
  const context = { require(name) { if (name === 'electron') return safeElectron; if (name === './contract.cjs') return contract; return require(name); },
    __dirname, process: { env: { NODE_ENV: 'production' }, platform: process.platform }, URL, Buffer,
    setTimeout(fn, ms) { if (ms === 1500) return null; return setTimeout(fn, ms); }, clearTimeout, console };
  vm.createContext(context); vm.runInContext(source, context, { filename: 'electron/main.cjs' });
  vm.runInContext('createWindow()', context);
  const window = vm.runInContext('mainWindow', context);
  await vm.runInContext('loadApp()', context);
  // Local renderer handshake may run before did-finish-load; wait for readiness.
  const ready = await window.webContents.executeJavaScript('window.nativeReady');
  if (!ready) throw new Error('Real preload/native IPC negotiation failed');
  if (stage === 'restart') {
    const prior = JSON.parse(fs.readFileSync(path.join(profile, 'cut.json'), 'utf8'));
    const operation = await window.webContents.executeJavaScript('window.operation');
    if (JSON.stringify(operation) !== JSON.stringify(prior.operation)) throw new Error('Draft or original operation identity lost across native termination');
    const journal = loadJournal();
    if (journal.sales !== (cut === 'after' ? 1 : 0) || journal.inventory !== journal.sales || journal.cash !== journal.sales) throw new Error('Unexpected synthetic financial effect');
    if (cut === 'after' && JSON.stringify(journal.operations[operation.operationId]) !== JSON.stringify(prior.journal.operations[operation.operationId])) throw new Error('Original receipt lost before explicit retry');
    // Explicit user retry ONLY, not restart auto-posting, with the same ID.
    await window.webContents.executeJavaScript("document.querySelector('#submit').click(); new Promise(resolve => { const t=setInterval(()=>{if(window.receipt){clearInterval(t);resolve(window.receipt)}},10) })");
    const final = loadJournal();
    if (final.sales !== 1 || final.inventory !== 1 || final.cash !== 1 || Object.keys(final.operations).length !== 1 || !final.operations[operation.operationId]) throw new Error('Synthetic duplicate effect or receipt mismatch');
    const menu = electron.Menu.getApplicationMenu();
    menu.items[0].submenu.items.find(item => item.accelerator === 'CmdOrCtrl+N').click();
    const commands = await window.webContents.executeJavaScript('window.commands');
    if (commands.join(',') !== 'new-sale') throw new Error('Native menu command duplication');
    // Exercise production native menu/IPC/file readback with synthetic dialog selections.
    // No printer or complete database recovery is claimed from these adapters.
    const destination = path.join(profile, 'portable-export.json');
    safeElectron.dialog = { ...electron.dialog, showSaveDialog: async () => ({ canceled: false, filePath: destination }),
      showMessageBox: async () => ({ response: 0 }), showErrorBox(title, message) { throw new Error(title + ': ' + message); } };
    // Main captured its original dialog object; replace its save method only for fixture.
    const originalSaveDialog = electron.dialog.showSaveDialog;
    electron.dialog.showSaveDialog = safeElectron.dialog.showSaveDialog;
    menu.items[0].submenu.items.find(item => item.accelerator === 'CmdOrCtrl+B').click();
    const backupResult = await window.webContents.executeJavaScript("new Promise(resolve => { const t=setInterval(()=>{const r=window.results.find(r=>r.operation==='portable-backup' && r.status==='completed');if(r){clearInterval(t);resolve(r)}},10) })");
    electron.dialog.showSaveDialog = originalSaveDialog;
    const exported = JSON.parse(fs.readFileSync(destination, 'utf8'));
    if (!exported.data.fixture || backupResult.verified !== 'file-readback') throw new Error('Native-source portable backup readback failed');
    const originalPrint = window.webContents.print;
    window.webContents.print = (_options, callback) => callback(false, 'synthetic user cancelled');
    const printResult = await menu.items[0].submenu.items.find(item => item.accelerator === 'CmdOrCtrl+P').click();
    window.webContents.print = originalPrint;
    if (printResult.status !== 'cancelled') throw new Error('Native-source print cancellation contract failed');
    save('restart.json', { id: 'native-offline-restart', cut, stage, operation, receipt: final.operations[operation.operationId], journal: final, commands,
      backupResult, printResult, status: 'passed', actualNative: true, syntheticFault: true, evidence: ['local-native-profile', 'synthetic-journal'] });
    server.close(); electron.app.exit(0); return;
  }
  await window.webContents.executeJavaScript("document.querySelector('#submit').click()");
}
module.exports = { fixtureHTML, rootGate, runNative };
if (require.main === module) {
  if (process.argv[2] === '--child') child(...process.argv.slice(3)).catch(error => { console.error(error.message); process.exit(1); });
  else if (process.argv[2] === '--run-future' && process.argv.length === 5) {
    try { console.log(JSON.stringify(runNative(process.argv[3], process.argv[4]))); } catch (error) { console.error(error.message); process.exitCode = 1; }
  } else { console.error('Not executed. Future authorized native use: node electron/native-harness.cjs --run-future /absolute/installed/electron /marked/disposable/root'); process.exitCode = 2; }
}
