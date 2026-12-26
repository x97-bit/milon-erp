import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { beforeConsistency } from './fixtures/rc2/crossviewProof';
import { beforeV3, replayV3, warrantySources, assertV3Dependency } from './fixtures/rc2/v3SourceProof';
// SHA256s from daed262efd81451472ca15de0dee3f9a073264bc, independent of candidate files.
const expected = {
  "client/src/components/sales/pos/PosCustomerPicker.tsx": "87e925ac8790087c827188a145a235b118128ff9174537930438b91d45acef6a",
  "client/src/components/statements/GlobalPartySelector.tsx": "0c9d8e98dccc9716a2fde0053f6f76d544d21098579108c6f2e73f4fd67dd32b",
  "client/src/components/statements/PartyEditor.tsx": "2c5472cf038f6019b245079537dd6eadb1413b79407263a66fc295a799c1dcdb",
  "client/src/components/statements/PartyVouchers.tsx": "2fdc8989e974525ce68637632a2d26e661ff7c061be2cc73ee4731a1761d5c3c",
  "client/src/pages/Delivery.tsx": "92019f38c9c641a0198c5ccaf629f698764b4f7a5a58862dfa42973132766e83",
  "client/src/pages/SupplierPurchases.tsx": "c1c3339c951faf5c47127ffc4fe2d469ca64545339d2e900b4baa56e11d86380",
  "client/src/pages/Warranties.tsx": "6c685d47887ff40f877a1e554002154b950192486c2f97876bbd42faf8fd6365"
};
it('pins only the reviewed user interfaces', () => {
  const steps = JSON.parse(readFileSync('server/fixtures/rc2/consistency23.json','utf8'));
  expect(Object.keys(steps).sort()).toEqual(Object.keys(expected).sort());
});
for (const [file, pin] of Object.entries(expected)) {
  it(`returns exact daed262 and detects byte drift: ${file}`, () => {
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(beforeConsistency(file,bytes)).digest('hex')).toBe(pin);
    const changed=Buffer.from(bytes);changed[Math.floor(changed.length/2)] ^= 1;
    expect(()=>beforeConsistency(file,changed)).toThrow('Unreviewed crossview source');
    expect(()=>beforeConsistency(file,bytes.subarray(1))).toThrow('Unreviewed crossview source');
  });
}

it.each(['CashRegister', 'Delivery', 'SupplierPurchases', 'Inventory', 'NewSale', 'Warranties', 'ExternalMaintenanceTab', 'LegacyExternalMaintenanceTab'])(
  'rejects wrong V3 endpoints and proves an exact bidirectional source bridge: %s', name => {
    const file = `client/src/pages/${name}.tsx`;
    const live = readFileSync(file);
    const predecessor = beforeV3(file, live);
    expect(replayV3(file, predecessor).equals(live)).toBe(true);
    expect(() => beforeV3(file, predecessor)).toThrow('Unreviewed crossview source');
    expect(() => replayV3(file, live)).toThrow('Unreviewed crossview source');
    for (const at of [0, Math.floor(live.length / 2), live.length - 1]) {
      const changed = Buffer.from(live); changed[at] ^= 1;
      expect(() => beforeV3(file, changed)).toThrow('Unreviewed crossview source');
    }
    for (const changed of [live.subarray(1), live.subarray(0, live.length - 1), Buffer.concat([live, Buffer.from('\n// unreviewed\n')])]) {
      expect(() => beforeV3(file, changed)).toThrow('Unreviewed crossview source');
    }
    const changed = Buffer.from(predecessor); changed[Math.floor(changed.length / 2)] ^= 1;
    expect(() => replayV3(file, changed)).toThrow('Unreviewed crossview source');
  },
);

it.each([...warrantySources.slice(1),
  'client/src/components/maintenance/MaintenanceCancellationParts.tsx',
  'client/src/components/maintenance/MaintenanceFinancialPanel.tsx',
  'client/src/components/delivery/DeliveryCarrierChange.tsx',
  'client/src/components/v2/DevelopmentPanels.tsx',
])('rejects moved source drift, including non-protected source bytes: %s', file => {
  const live = readFileSync(file);
  expect(() => assertV3Dependency(file, live)).not.toThrow();
  const changed = Buffer.from(live); changed[Math.floor(changed.length / 2)] ^= 1;
  for (const altered of [changed, live.subarray(1), live.subarray(0, live.length - 1), Buffer.concat([live, Buffer.from('\n// altered\n')])]) {
    expect(() => assertV3Dependency(file, altered)).toThrow('Unreviewed crossview source');
  }
});
