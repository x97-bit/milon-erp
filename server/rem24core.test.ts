// @vitest-environment jsdom
import {beforeEach,describe,expect,it} from 'vitest';
import { parseUnits,formatUnits,allocateUnits,convertAtSnapshot,limits } from '../shared/operationMoney';
import { operationFingerprint, operationRequestId } from './operationReceipt';
import { finishPending,listPending,savePending } from '../client/src/lib/operationPending';

describe('operational currency contracts',()=>{
  it.each(['١٠٠٠','۱۰۰۰','1,000','١٬٠٠٠'])('accepts %s exactly',input=>expect(parseUnits(input,'IQD')).toBe(1000n));
  it.each(['100.50','-500','5-00','1e6','١..٢','10,00','12x34','0.1','Infinity','', '1 0'])('rejects malformed integer %s',input=>expect(()=>parseUnits(input,'IQD')).toThrow());
  it('computes exact cents and limits',()=>{
    expect(parseUnits(1234567.89,'USD',limits.expenseUSD)).toBe(123456789n);
    expect(formatUnits(parseUnits(0.10,'USD')+parseUnits('٠٫٢٠','USD'),'USD')).toBe('0.30');
    expect(()=>parseUnits(1.005,'USD')).toThrow();
    for(const max of [limits.expenseUSD,limits.journalUSD,limits.debt]){
      expect(parseUnits(formatUnits(max,'USD'),'USD',max)).toBe(max);
      expect(()=>parseUnits(formatUnits(max+1n,'USD'),'USD',max)).toThrow();
    }
    expect(()=>parseUnits(2147483648,'IQD',limits.int)).toThrow();
    expect(parseUnits(2147483647,'IQD',limits.int)).toBe(limits.int);
  });
  it('preserves all units and document rates',()=>{
    expect(allocateUnits(10n,[1n,1n,1n])).toEqual([4n,3n,3n]);
    expect(allocateUnits(-10n,[1n,1n,1n])).toEqual([-4n,-3n,-3n]);
    expect(convertAtSnapshot(100n,1310n,100n)).toBe(1310n);
    expect(()=>convertAtSnapshot(100n,1n,0n)).toThrow();
  });
});
describe('receipt and recovery',()=>{
  beforeEach(()=>{localStorage.clear();sessionStorage.setItem('authOpenId','synthetic');sessionStorage.setItem('currentStoreId','A');});
  it('canonicalizes properties but preserves line order and changed intent',()=>{
    expect(operationFingerprint({one:1,two:{b:2,a:1}})).toBe(operationFingerprint({two:{a:1,b:2},one:1,unused:undefined}));
    expect(operationFingerprint({lines:[1,2]})).not.toBe(operationFingerprint({lines:[2,1]}));
    expect(()=>operationFingerprint({amount:NaN})).toThrow();
    expect(()=>operationRequestId.parse(' ')).toThrow();
  });
  it('keeps the reference through ambiguous responses and separates account scopes',()=>{
    const first=savePending('delivery.recordSettlement','test-first-001');finishPending(first,false);
    expect(listPending()[0]).toMatchObject({requestId:first.requestId,state:'uncertain'});
    expect(()=>savePending(first.kind,'test-first-002')).toThrow();
    sessionStorage.setItem('currentStoreId','B');expect(listPending()).toEqual([]);
    sessionStorage.setItem('currentStoreId','A');sessionStorage.setItem('authOpenId','different');expect(listPending()).toEqual([]);
    sessionStorage.setItem('authOpenId','synthetic');finishPending(listPending()[0],true);
    const second=savePending(first.kind,'test-first-002');finishPending(first,true);
    expect(listPending()).toEqual([second]);
  });
});
