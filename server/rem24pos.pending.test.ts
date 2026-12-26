// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createTRPCProxyClient,TRPCClientError} from '@trpc/client';
import {observable} from '@trpc/server/observable';
import {operationLink,savePending,scopeKey,listPending} from '../client/src/lib/operationPending';
import {publishSessionChange} from '../client/src/lib/sessionEvents';

describe('POS/offline pending transport contract',()=>{
 beforeEach(()=>{localStorage.clear();sessionStorage.clear();sessionStorage.setItem('authOpenId','synthetic-pos');sessionStorage.setItem('currentStoreId','synthetic-store');});
 afterEach(()=>{vi.restoreAllMocks();});
 it.each([{state:'confirmed'},{sent:'yesterday'},{requestId:''}])('retains malformed pending %s and fails closed',change=>{
  const entry=savePending('delivery.recordSettlement','pos-reference-001');
  localStorage.setItem(entry.key,JSON.stringify({...entry,...change}));
  expect(()=>listPending()).toThrow();expect(localStorage.getItem(entry.key)).toBeTruthy();
 });
 it('never sends or queues offline and never sends when connection returns',async()=>{
  const received=vi.fn(({op}:any)=>observable<any>(o=>{o.next({result:{data:{id:'fake'}}});o.complete();}));
  const transport=vi.fn(()=>received);
  const api=createTRPCProxyClient<any>({links:[operationLink as any,transport]});
  const offline=vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
  await expect(api.delivery.recordSettlement.mutate({amountDinar:1})).rejects.toThrow('دون اتصال');
  expect(received).not.toHaveBeenCalled();expect(localStorage.getItem(scopeKey('delivery.recordSettlement'))).toBeNull();
  offline.mockRestore();window.dispatchEvent(new Event('online'));expect(listPending()).toEqual([]);expect(received).not.toHaveBeenCalled();
 });
 it('retains reference on a late definite rejection after session change',async()=>{
  let reject:(e:any)=>void=()=>{};
  const path=vi.fn(({op}:any)=>observable<any>(o=>{reject=e=>o.error(e);}));
  const api=createTRPCProxyClient<any>({links:[operationLink as any,()=>path]});
  const sent=api.delivery.recordSettlement.mutate({amountDinar:1,requestId:'pos-reference-002'}).catch(e=>e);
  await vi.waitFor(()=>expect(path).toHaveBeenCalledTimes(1));
  publishSessionChange();reject(new TRPCClientError('denied',{result:{error:{message:'denied',code:-32000,data:{code:'FORBIDDEN'}}}}));
  await sent;expect(listPending()).toHaveLength(1);expect(listPending()[0].requestId).toBe('pos-reference-002');
 });
});
