// Run from the extracted source. No Git, services, credentials or DB URL required.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const files = [
  'internalUxPerformanceContract', 'launcherIosArtworkContract',
  'publicHeaderMinimalUnderlineContract', 'workspaceV8-integration-contracts',
  'rc2-nav', 'rc2-return', 'rc2-launcher', 'rc2-header', 'rc2-underline',
  'rc2-finance', 'rc2-lineage',
].map(name => `server/${name}.test.ts`);
for (const name of files) {
  if (!existsSync(join(cwd, name))) throw new Error(`Missing RC2 test file: ${name}`);
}
const env = { LANG: 'C.UTF-8', NODE_ENV: 'test' };
for (const key of ['HOME','PATH','SystemRoot','USERPROFILE','TEMP','TMP','TMPDIR','PATHEXT','COMSPEC']) {
  if (process.env[key]) env[key] = process.env[key];
}
const report = process.argv[2];
const args = ['node_modules/vitest/vitest.mjs', 'run', '--maxWorkers=2', '--minWorkers=1', ...files];
if (report) args.push('--reporter=json', `--outputFile=${report}`);
const result = spawnSync(process.execPath, args, { cwd, env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
