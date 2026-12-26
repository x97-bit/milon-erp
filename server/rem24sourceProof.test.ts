import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { beforeRemediation } from './fixtures/rc2/crossviewProof';
const files = ["client/src/components/ProtectedRoute.tsx", "client/src/components/SalesForm.tsx", "client/src/components/statements/PartyVouchers.tsx", "client/src/pages/NewSale.tsx", "client/src/pages/Accounting.tsx", "client/src/pages/Debts.tsx", "client/src/pages/Delivery.tsx", "client/src/pages/SupplierPurchases.tsx", "client/src/pages/Warranties.tsx"];
it.each(files)('proves local delta against independent 378deef and rejects mutated or truncated source: %s',file=>{
  const bytes=readFileSync(file);
  const previous=execFileSync('git',['show','378deefec4bdb2ab742f39faf9a4c55e37e213cf:'+file]);
  expect(beforeRemediation(file,bytes).equals(previous)).toBe(true);
  const altered=Buffer.from(bytes); altered[Math.floor(bytes.length/2)]^=1;
  expect(()=>beforeRemediation(file,altered)).toThrow('Unreviewed crossview source');
  expect(()=>beforeRemediation(file,bytes.subarray(1))).toThrow('Unreviewed crossview source');
});
