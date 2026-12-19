import { describe, it, expect } from 'vitest';
import { resolveUnlinkedReceivable, requireConsistentCreditRepairs, unlinkedLockIdentity } from './unlinkedReceivableIdentity';

const source = {customerName:'علي حسن',customerPhone:'07701234567'};
const alternate = {...source, customerName:' علي   حسن ',customerPhone:'+964 ٧٧٠ ١٢٣ ٤٥٦٧'};
const other = {...source,customerName:'محمد'};
const unnamedPhone = {...source,customerPhone:null};
const account = {id:'debt1',...source};
const stop = {code:'CONFLICT'};

describe('unlinked credit safety',()=>{
  it('shares the same lock for local and international digits',()=>{
    expect(unlinkedLockIdentity(source.customerPhone, source.customerName)).toBe(unlinkedLockIdentity(alternate.customerPhone, alternate.customerName));
    expect(unlinkedLockIdentity(null,'عَلِي حَسن')).toBe(unlinkedLockIdentity('',source.customerName));
  });
  it('allows a first unlinked account without inferring a profile',()=>{
    expect(resolveUnlinkedReceivable(source,[{...account,customerProfileId:'P'}])).toBeNull();
    expect(resolveUnlinkedReceivable(unnamedPhone,[])).toBeNull();
  });
  it('distinguishes a different valid phone from missing contact data',()=>{
    expect(resolveUnlinkedReceivable(source,[{...account,customerPhone:'07701234568'}])).toBeNull();
    expect(()=>resolveUnlinkedReceivable(source,[unnamedPhone])).toThrowError(expect.objectContaining(stop));
  });
  it('reuses only a single consistent historical account',()=>{
    expect(resolveUnlinkedReceivable(alternate,[account])).toBe(account);
    expect(()=>resolveUnlinkedReceivable(other,[account])).toThrowError(expect.objectContaining(stop));
    expect(()=>resolveUnlinkedReceivable(source,[source,alternate])).toThrowError(expect.objectContaining(stop));
  });
  it('blocks loose names or ambiguous contacts rather than inferring identity',()=>{
    expect(()=>resolveUnlinkedReceivable(unnamedPhone,[{...unnamedPhone,customerName:'عَلي حسن'}])).toThrow();
    expect(()=>resolveUnlinkedReceivable(source,[{...other,customerPhone:'Tel:07701234567'}])).toThrow();
    expect(()=>resolveUnlinkedReceivable({...source,customerPhone:'??'},[])).toThrow();
    expect(()=>resolveUnlinkedReceivable({...source,customerName:' '},[])).toThrow();
  });
  it('does not group credit across names sharing a number or unrelated numbers',()=>{
    expect(()=>requireConsistentCreditRepairs([source,other])).toThrow();
    expect(()=>requireConsistentCreditRepairs([source,{...source,customerPhone:'07701234568'}])).toThrow();
    expect(()=>requireConsistentCreditRepairs([source,alternate])).not.toThrow();
  });
  it('does not group anonymous repairs',()=>{
    expect(()=>requireConsistentCreditRepairs([unnamedPhone,unnamedPhone])).toThrow();
    expect(()=>requireConsistentCreditRepairs([unnamedPhone])).not.toThrow();
    expect(()=>requireConsistentCreditRepairs([])).toThrow();
  });
});
