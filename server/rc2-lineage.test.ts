import { describe, expect, it } from 'vitest';
import { historicBytes } from './fixtures/rc2/releaseProof';
import { execFileSync } from 'node:child_process';

// This immutable revision owns the tree anchored by releaseProof.ts. Never bless HEAD.
const approvedRevision = '7f154359c07306d1fe6d5a0279b504bc3d820214';
const approvedBytes = (file: string) => execFileSync('git', ['show', `${approvedRevision}:${file}`], { maxBuffer: 2 * 1024 * 1024 });

// Do not modify the real checkout; inputs exercise the same verifier as the contracts.
const protectedPaths = [
  'App.tsx', 'components/AppLayout.tsx', 'components/ProtectedRoute.tsx',
  'components/public/PublicShell.tsx', 'config/storeNavigation.ts', 'pages/NewSale.tsx',
  'pages/StoreAppLauncher.tsx', 'styles/milon-identity.css',
  'pages/Debts.tsx', 'pages/SuperAdminAuditLog.tsx', 'pages/SubscriptionBlocked.tsx',
].map(name => `client/src/${name}`);

describe('RC2 | byte-level approval must reject edits before reconstruction', () => {
  it.each(protectedPaths)('detects a one-byte edit and an omitted line: %s', file => {
    const input = approvedBytes(file);
    expect(historicBytes(file, input).length).toBeGreaterThan(0);
    const edited = Buffer.from(input);
    const first = edited.findIndex(b => b >= 65 && b <= 122);
    expect(first).toBeGreaterThanOrEqual(0);
    edited[first] ^= 1;
    const cut = input.indexOf(10) + 1;
    expect(cut).toBeGreaterThan(0);
    for (const changed of [edited, input.subarray(cut)]) {
      expect(() => historicBytes(file, changed)).toThrow(/Unexpected source change|Wrong source bytes/);
    }
    expect(() => historicBytes(file, input, 'not-the-approved-revision')).toThrow(/Missing historical reference/);
  });
});
