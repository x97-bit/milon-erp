import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { beforeRemediation, rc2Input } from './fixtures/rc2/crossviewProof';
import { beforeV2, replayV2, beforeCheckpointRemediation, v2Checkpoint } from './fixtures/rc2/remediationV2Proof';
import { releaseBytes } from './fixtures/rc2/releaseProof';

// Independently obtained from the immutable a5caa1d checkpoint, never from HEAD or live bytes.
const checkpointHashes: Record<string, string> = {
  'client/src/components/SalesForm.tsx': '779adb506c6fc4eef41f9990e52e8cb10d48b9cce85c4510ff50e8f70a16deb3',
  'client/src/hooks/useSalesStore.ts': 'e93a24fc3eb1789fa53b19d4d56990e20923d06778d994f8e31c81215de015a1',
  'client/src/pages/AccountStatements.tsx': '172fbd9f99eb49a875ff6cef30d8952d707e5cdf3c80cc1d739f33adbfd70803',
  'client/src/pages/Accounting.tsx': '56560e97718574df9a5a88de6419eab952756e36698caf977e5d6eb22558e8c2',
  'client/src/pages/Inventory.tsx': 'e8d50011720a8f39e647ca0ac620d94324db0bc3edcaa1d986518eebc9d11fee',
  'client/src/pages/NewSale.tsx': '9a1992bc3808843e1eb763cc3fb9bb6c8969036fca496aba2dc31cbfac78867f',
  'client/src/pages/StoreAppLauncher.tsx': 'f52fcaaf18f0dfcfadea1788dc88dd61abff2f9e8b37861fb23fe08d00b545d0',
  'client/src/pages/SupplierPurchases.tsx': '880a68aba8c7c2fb265c5902f1014369ce846bffa1af608af1f4b2f932b38c51',
};
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const original = (revision: string, file: string) => execFileSync('git', ['show', `${revision}:${file}`], { maxBuffer: 2 * 1024 * 1024 });

for (const [file, pin] of Object.entries(checkpointHashes)) {
  it(`proves both exact V2 endpoints and preserves the old release chain: ${file}`, () => {
    const live = readFileSync(file);
    const independent = original(v2Checkpoint, file);
    expect(sha(independent)).toBe(pin);
    const checkpoint = beforeV2(file, live);
    expect(sha(checkpoint)).toBe(pin);
    expect(checkpoint.equals(independent)).toBe(true);
    expect(replayV2(file, independent).equals(live)).toBe(true);
    expect(releaseBytes(file, rc2Input(file, live)).length).toBeGreaterThan(0);
    // Neither transition may silently accept an already-rewound or wrong-endpoint stream.
    expect(() => beforeV2(file, independent)).toThrow('Unreviewed crossview source');
    expect(() => replayV2(file, live)).toThrow('Unreviewed crossview source');
  });

  it(`rejects mutation and truncation at either V2 endpoint: ${file}`, () => {
    const live = readFileSync(file);
    const checkpoint = original(v2Checkpoint, file);
    for (const at of [0, Math.floor(live.length / 2), live.length - 1]) {
      const changed = Buffer.from(live); changed[at] ^= 1;
      expect(() => beforeV2(file, changed)).toThrow('Unreviewed crossview source');
      expect(() => rc2Input(file, changed)).toThrow('Unreviewed crossview source');
    }
    for (const changed of [live.subarray(1), live.subarray(0, live.length - 1), Buffer.concat([live, Buffer.from('\n')])]) {
      expect(() => beforeV2(file, changed)).toThrow('Unreviewed crossview source');
      expect(() => rc2Input(file, changed)).toThrow('Unreviewed crossview source');
    }
    const changed = Buffer.from(checkpoint); changed[Math.floor(changed.length / 2)] ^= 1;
    for (const altered of [changed, checkpoint.subarray(1), checkpoint.subarray(0, checkpoint.length - 1)]) {
      expect(() => replayV2(file, altered)).toThrow('Unreviewed crossview source');
    }
  });
}

it.each(['client/src/hooks/useSalesStore.ts', 'client/src/pages/Inventory.tsx'])(
  'fills only the independently verified checkpoint-to-378deef gap: %s', file => {
    const checkpoint = original(v2Checkpoint, file);
    const earlier = original('378deefec4bdb2ab742f39faf9a4c55e37e213cf', file);
    expect(beforeCheckpointRemediation(file, checkpoint).equals(earlier)).toBe(true);
    expect(beforeRemediation(file, readFileSync(file)).equals(earlier)).toBe(true);
    const changed = Buffer.from(checkpoint); changed[Math.floor(changed.length / 2)] ^= 1;
    expect(() => beforeCheckpointRemediation(file, changed)).toThrow('Unreviewed crossview source');
    expect(() => beforeCheckpointRemediation(file, checkpoint.subarray(1))).toThrow('Unreviewed crossview source');
  },
);
