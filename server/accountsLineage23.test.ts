import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { rc2Input, beforeSingle } from './fixtures/rc2/crossviewProof';

// Independent hashes of git show b20473f9a12b814aeac498f32657594fc998d9fa:<file>.
const original: Record<string, string> = {
  'client/src/components/statements/Hub.tsx': 'd6063b12b73e9f6e6d36b4bf2f0d604cdc3585b4c16f74b1dac4c3159ce4c7f4',
  'client/src/pages/AccountStatements.tsx': 'dd0adaf345adaf03a54d76ff6b78ea204af052dc3dafadcc959baf4a8c31087a',
  'client/src/pages/Debts.tsx': '33a1715936fd33bb8cec92095d3c40cf7219c258a86e03e9dfbe581748a06692',
};
type Step = { previous: string; edits: [number, number, string][] };
const steps: Record<string, Step> = JSON.parse(readFileSync('server/fixtures/rc2/accounts23.json', 'utf8'));
it('only covers the three reviewed surfaces', () => {
  expect(Object.keys(steps).sort()).toEqual(Object.keys(original).sort());
});
for (const [file, pinned] of Object.entries(original)) {
  it(`reconstructs exact b20473f and rejects drift: ${file}`, () => {
    const source = readFileSync(file);
    const lines = beforeSingle(file, source).toString('utf8').split(/(?<=\n)/);
    const { edits, previous } = steps[file];
    expect(previous).toBe(pinned);
    for (const [at, drop, text] of [...edits].reverse()) lines.splice(at, drop, text);
    expect(createHash('sha256').update(lines.join('')).digest('hex')).toBe(pinned);
    expect(rc2Input(file, source).length).toBeGreaterThan(0);
    const altered = Buffer.from(source);
    altered[Math.floor(source.length / 2)] ^= 1;
    expect(() => rc2Input(file, altered)).toThrow('Unreviewed crossview source');
    expect(() => rc2Input(file, source.subarray(1))).toThrow('Unreviewed crossview source');
  });
}
