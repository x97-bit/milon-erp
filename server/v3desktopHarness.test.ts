import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { runInNewContext } from 'node:vm';
import contract from '../electron/contract.cjs';
import gates from '../electron/compatibility-gates.cjs';

function dryRun(defect?: string) {
  const source = readFileSync('electron/native-harness.cjs', 'utf8');
  const files = new Map<string, string>();
  const calls: any[] = [];
  const root = '/synthetic/native';
  const fs = { existsSync: (p: string) => p.endsWith('.xm-native-disposable') || files.has(p),
    lstatSync: (p: string) => ({ isFile: () => !(defect === 'marker' && p.endsWith('.xm-native-disposable')), isSymbolicLink: () => defect === 'symlink' && p === root }),
    realpathSync: (p: string) => defect === 'indirect' ? '/another' : p,
    readdirSync: () => defect === 'reused' ? ['.xm-native-disposable', 'prior-evidence.json'] : ['.xm-native-disposable'],
    statSync: () => ({ isFile: () => true }), mkdirSync: vi.fn(),
    readFileSync: (p: string) => files.get(p), writeFileSync: (p: string, text: string) => files.set(p, text) };
  const module = { exports: {} as any };
  const require = Object.assign((name: string) => {
    if (name === 'node:fs') return fs;
    if (name === 'node:path') return path;
    if (name === 'node:crypto') return crypto;
    if (name === './contract.cjs') return contract;
    if (name === './compatibility-gates.cjs') return gates;
    if (name === 'node:child_process') return { spawnSync(binary: string, args: string[], options: any) {
      calls.push({ binary, args, options });
      const profile = args[2], cut = args[3], stage = args[4];
      if (defect !== 'no-evidence') files.set(path.join(profile, stage === 'kill' ? 'cut.json' : 'restart.json'), JSON.stringify({ id: 'synthetic', cut, stage, actualNative: true, syntheticFault: true }));
      if (defect === 'timeout') return { error: new Error('timeout'), signal: 'SIGTERM', status: null };
      if (defect === 'wrong-termination') return { signal: 'SIGTERM', status: null, stderr: 'wrong termination' };
      return { signal: stage === 'kill' ? 'SIGKILL' : null, status: stage === 'kill' ? null : 0 };
    } };
    return {};
  }, { main: null });
  runInNewContext(source, { require, module, __filename: '/synthetic/native-harness.cjs', process: { env: { PATH: '/bin' }, platform: 'linux' } });
  return { api: module.exports, fs, calls, files, root };
}

describe('V3 future native harness dry run (no actual native process, no writes)', () => {
  it('composes two actual native process cuts and restart stages, but rejects synthetic evidence for actual-app closure', () => {
    const d = dryRun(); const evidence = d.api.runNative('/synthetic/electron', d.root);
    expect(d.calls).toHaveLength(4);
    expect(d.calls.map(call => call.args.slice(3))).toEqual([['before', 'kill'], ['before', 'restart'], ['after', 'kill'], ['after', 'restart']]);
    expect(d.calls.every(call => call.options.timeout === 45000 && call.options.maxBuffer === 16000)).toBe(true);
    expect(evidence).toMatchObject({ fixture: 'synthetic-native-contract', actualApplicationVerified: false, hardwarePrintingVerified: false, databaseRecoveryVerified: false });
    expect(evidence.acceptance.accepted).toBe(false);
    expect(d.files.has(d.root + '/native-contract-evidence.json')).toBe(true);
  });
  it.each(['marker', 'symlink', 'indirect', 'reused'])('rejects unsafe disposable profile: %s before launching any process', defect => {
    const d = dryRun(defect); expect(() => d.api.runNative('/synthetic/electron', d.root)).toThrow();
    expect(d.calls).toHaveLength(0); expect(d.fs.mkdirSync).not.toHaveBeenCalled();
  });
  it.each(['no-evidence', 'timeout', 'wrong-termination'])('refuses %s rather than treating any child termination as verification', defect => {
    const d = dryRun(defect); expect(() => d.api.runNative('/synthetic/electron', d.root)).toThrow();
    expect(d.files.has(d.root + '/native-contract-evidence.json')).toBe(false);
  });
  it('rejects relative native executable with no fallback installation', () => {
    const d = dryRun(); expect(() => d.api.runNative('electron', d.root)).toThrow('Explicit installed'); expect(d.calls).toHaveLength(0);
  });
  it('contains reproducible local fixture points for native source menu/IPC backup and print, never a full-restore claim', () => {
    const d = dryRun(), html = d.api.fixtureHTML();
    expect(html).toContain('api.onRequestBackup'); expect(html).toContain('api.onOperationResult');
    expect(html).toContain('portable-backup-v1');
    const source = readFileSync('electron/native-harness.cjs', 'utf8');
    expect(source).toContain('flushStorageData'); expect(source).toContain("backupResult.verified !== 'file-readback'");
    expect(source).toContain("printResult.status !== 'cancelled'");
    expect(source).not.toContain('restoreBackup()');
  });
});

describe('V3 source package gate negative fixtures (in memory)', () => {
  function preflight(defect: string) {
    const source = readFileSync('electron/release-preflight.cjs', 'utf8');
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    if (defect === 'excluded') pkg.build.files.push('!electron/**');
    if (defect === 'identity') pkg.build.appId = 'another.app';
    if (defect === 'profile') pkg.build.nsis.deleteAppDataOnUninstall = true;
    if (defect === 'portable') pkg.build.win.target = [{ target: 'nsis', arch: ['x64'] }];
    const module = { exports: {} as any };
    const require = Object.assign((name: string) => {
      if (name === './contract.cjs') return contract;
      if (name === 'node:path') return path;
      if (name === 'node:crypto') return crypto;
      if (name === 'node:fs') return { readFileSync: (p: string) => p.endsWith('package.json') ? JSON.stringify(pkg) : Buffer.from('synthetic-source'),
        lstatSync: () => ({ isFile: () => defect !== 'symlink' }) };
      throw new Error(name);
    }, { main: null });
    runInNewContext(source, { require, module }); return module.exports;
  }
  it.each(['excluded', 'identity', 'profile', 'portable', 'symlink'])('refuses unsafe package %s', defect => {
    expect(() => preflight(defect).inspectPackage('/synthetic', 'web-test')).toThrow();
  });
  it('rejects missing web capability metadata instead of assuming an empty requirement', () => {
    expect(gates.compatible({ id: 'shell-a', version: '1.0.0', protocolVersion: 1, capabilities: contract.requiredCapabilities },
      { id: 'web-a', protocolVersion: 1, minimumShellVersion: '1.0.0' })).toMatchObject({ compatible: false, reason: 'metadata' });
  });
});
