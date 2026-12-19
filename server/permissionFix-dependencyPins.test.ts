import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { hooks } = require('../.pnpmfile.cjs');
describe('narrow production dependency patches', () => {
 it('keeps DOMPurify optional and only narrows the known jsPDF edge', () => {
  const pkg={name:'jspdf',version:'4.2.1',dependencies:{fflate:'^0.8.1'},optionalDependencies:{dompurify:'^3.3.1',html2canvas:'^1.0.0-rc.5'}};
  expect(hooks.readPackage(pkg)).toEqual({...pkg,optionalDependencies:{dompurify:'3.4.17',html2canvas:'^1.0.0-rc.5'}});
  const other={name:'other',version:'1.0.0',optionalDependencies:{dompurify:'^3.3.1'}};
  expect(hooks.readPackage(structuredClone(other))).toEqual(other);
 });
 it('narrows only the rate-limiter compatible address-parser dependency', () => {
  const pkg={name:'express-rate-limit',version:'8.7.0',dependencies:{debug:'^4.4.3','ip-address':'^10.2.0'}};
  expect(hooks.readPackage(pkg)).toEqual({...pkg,dependencies:{debug:'^4.4.3','ip-address':'10.7.4'}});
  const future={name:'express-rate-limit',version:'9.0.0',dependencies:{'ip-address':'^11.0.0'}};
  expect(hooks.readPackage(structuredClone(future))).toEqual(future);
 });
});
