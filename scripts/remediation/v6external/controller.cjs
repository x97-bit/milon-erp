'use strict';
// No built-in SQL/HTTP/controller mocks. Explicitly approved adapter must observe the actual isolated application.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const native = require('../../../electron/v5desktop-native.cjs');
const gates = require('../../../electron/v6external.cjs');
function scopeAt(root) {
  native.direct(root, true);
  if (path.resolve(root) === path.parse(path.resolve(root)).root) throw Error('ROOT_DENIED');
  const control = path.join(root, 'automation');
  native.direct(control, true);
  const marker = native.readJSON(path.join(root, 'XM-V4-DISPOSABLE.json'), 4096);
  const controller = native.readJSON(path.join(control, 'controller.json'), 4096);
  const plan = native.readJSON(path.join(control, 'plan.json'));
  return { control, marker, plan, scope: gates.assertIsolation(marker, controller, plan) };
}
function digestFile(file) {
  const stat = native.direct(file);
  if (stat.size > 1024 * 1024) throw Error('ADAPTER_TOO_LARGE');
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function publish(file, value) {
  native.direct(path.dirname(file), true);
  const encoded = JSON.stringify(value) + '\n';
  if (Buffer.byteLength(encoded) > 1024 * 1024) throw Error('PROOF_TOO_LARGE');
  // Atomic final publication; all pending/failed evidence retained. No deletion, overwrites or cleanup.
  const pending = file + '.pending';
  native.writeJSON(pending, value);
  fs.linkSync(pending, file); // Existing result rejects atomically; pending remains as the exact published bytes.
}
async function service(root, adapterFile, sha256, consent, timeoutSeconds = 120, signal) {
  if (consent !== 'OBSERVE-ISOLATED-SYNTHETIC' || !/^[a-f0-9]{64}$/.test(sha256) ||
      !Number.isInteger(timeoutSeconds) || timeoutSeconds < 5 || timeoutSeconds > 600) throw Error('EXPLICIT_CONTROLLER_CONSENT_REQUIRED');
  if (signal?.aborted) return { status: 'BLOCKED_BY_ENVIRONMENT', accepted: false, processed: 0 };
  const { control, scope } = scopeAt(root);
  if (digestFile(adapterFile) !== sha256) throw Error('APPROVED_ADAPTER_DIGEST_MISMATCH');
  if (fs.existsSync(path.join(control, 'v6-controller-owner.json')) ||
      fs.readdirSync(control).some(n => /^lab\.(?:command|result)\./.test(n))) throw Error('FRESH_CONTROLLER_REQUIRED');
  native.writeJSON(path.join(control, 'v6-controller-owner.json'), { format: 'xm-v6external-controller-v1',
    runId: scope.runId, nonce: scope.nonce, adapterSha256: sha256, pid: process.pid, accepted: false });
  // require only after identity, digest and run-once ownership are checked. Adapter execution is explicit authorization.
  const adapter = require(adapterFile);
  if (typeof adapter.observe !== 'function') throw Error('APPROVED_ADAPTER_OBSERVE_REQUIRED');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const wait = () => new Promise(resolve => setTimeout(resolve, 75));
  try {
    for (let sequence = 1; sequence <= 128; sequence++) {
      const file = path.join(control, `lab.command.${sequence}.json`);
      while (!fs.existsSync(file)) {
        if (controller.signal.aborted) return { status: 'BLOCKED_BY_ENVIRONMENT', accepted: false, processed: sequence - 1 };
        await wait();
      }
      if (controller.signal.aborted) return { status: 'BLOCKED_BY_ENVIRONMENT', accepted: false, processed: sequence - 1 };
      const command = native.readJSON(file);
      gates.validateCommand(command, scope, sequence);
      // Do not let an adapter change the identity or approved expectations it is observing.
      Object.freeze(command.context.expectedEffects); Object.freeze(command.context); Object.freeze(command);
      // Observe once; adapter must honor cancellation and retain any commit barrier safely. No mutation retry.
      let onAbort;
      const cancelled = new Promise((_resolve, reject) => {
        onAbort = () => reject(Error('CONTROLLER_TIMEOUT_UNCONFIRMED'));
        controller.signal.addEventListener('abort', onAbort, { once: true });
      });
      let proof;
      try { proof = await Promise.race([adapter.observe(Object.freeze(command), Object.freeze(scope), controller.signal), cancelled]); }
      finally { controller.signal.removeEventListener('abort', onAbort); }
      if (controller.signal.aborted) throw Error('CONTROLLER_TIMEOUT_UNCONFIRMED');
      if (!gates.verifyProof(command, proof, scope, sequence)) throw Error('INDEPENDENT_PROOF_REJECTED');
      publish(path.join(control, `lab.result.${sequence}.json`), proof);
    }
    return { status: 'command-limit', accepted: false, processed: 128 };
  } finally {
    controller.abort(); clearTimeout(timer); signal?.removeEventListener('abort', abort);
  }
}
function verify(root) {
  const { control, scope, plan } = scopeAt(root);
  const report = native.readJSON(path.join(control, 'acceptance.json'), 1024 * 1024);
  const records = [];
  for (let sequence = 1; sequence <= 512; sequence++) {
    const commandFile = path.join(control, `command.${sequence}.json`);
    const resultFile = path.join(control, `result.${sequence}.json`);
    if (!fs.existsSync(commandFile) || !fs.existsSync(resultFile)) continue;
    const command = native.readJSON(commandFile), result = native.readJSON(resultFile);
    const record = { command, result };
    const lab = command.parameters?.labSequence;
    if (command.verb === 'verify' && Number.isSafeInteger(lab) && lab >= 1 && lab <= 128) {
      const request = path.join(control, `lab.command.${lab}.json`), proof = path.join(control, `lab.result.${lab}.json`);
      if (fs.existsSync(request) && fs.existsSync(proof)) {
        record.labCommand = native.readJSON(request); record.proof = native.readJSON(proof, 1024 * 1024);
      }
    }
    records.push(record);
  }
  for (let sequence = 1; sequence <= 128; sequence++) {
    const file = path.join(control, `interruption.${sequence}.json`);
    if (fs.existsSync(file)) records.push({ interruption: native.readJSON(file, 4096) });
  }
  return gates.windowsReport(report, plan, scope, records);
}
async function main(argv) {
  if (argv[0] === 'verify' && argv.length === 2) {
    const result = verify(argv[1]);
    process.stdout.write(JSON.stringify(result) + '\n');
    process.exitCode = result.errors.length || result.cases.some(r => r.status === 'failed') ? 1 : 2;
  } else if (argv[0] === 'serve' && argv.length === 6) {
    const result = await service(argv[1], argv[2], argv[3], argv[4], Number(argv[5]));
    process.stdout.write(JSON.stringify(result) + '\n'); process.exitCode = 2;
  } else throw Error('USE_VERIFY_ROOT_OR_SERVE_ROOT_ADAPTER_SHA256_CONSENT_TIMEOUT');
}
if (require.main === module) main(process.argv.slice(2)).catch(() => {
  process.stderr.write('V6 external controller stopped; outcome unconfirmed. Preserve owned processes, barriers and evidence for review.\n');
  process.exitCode = 1;
});
module.exports = Object.freeze({ scopeAt, digestFile, publish, service, verify });
