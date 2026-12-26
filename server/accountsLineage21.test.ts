import {readFileSync} from 'node:fs';
import {it,expect} from 'vitest';
import {rc2Input} from './fixtures/rc2/crossviewProof';
for(const file of ['client/src/components/statements/Hub.tsx','client/src/components/SalesForm.tsx']) {
  it(`preserves the historical source and rejects one byte of drift: ${file}`,()=>{
    const source=readFileSync(file);
    expect(rc2Input(file,source).length).toBeGreaterThan(0);
    const altered=Buffer.from(source);altered[Math.floor(source.length/2)]^=1;
    expect(()=>rc2Input(file,altered)).toThrow('Unreviewed crossview source');
    expect(()=>rc2Input(file,source.subarray(1))).toThrow('Unreviewed crossview source');
  });
}
