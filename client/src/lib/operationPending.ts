import { TRPCClientError, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import type { AppRouter } from '../../../server/routers';
import { isReceiptKind, receiptPermissions, type ReceiptKind } from '../../../shared/receiptKinds';
import { storeAccessTicket } from './storeAccessGate';

export const changed='xm:receipt-change';
export type Pending={kind:ReceiptKind;requestId:string;key:string;sent:number;state:'submitted'|'uncertain'};
const notice='لم تتأكد نتيجة العملية السابقة. تحقّق من إيصالها أولاً، ولا تكرر الدفع.';
export function scopeKey(kind:ReceiptKind){
  const user=sessionStorage.getItem('authOpenId'),store=sessionStorage.getItem('currentStoreId');
  if(!user||!store)throw new Error('تعذّر تأكيد هوية المتجر والمستخدم. لم ترسل العملية.');
  return `xm:op:1:${encodeURIComponent(store)}:${encodeURIComponent(user)}:${kind}`;
}
export function listPending():Pending[]{
  const result:Pending[]=[];
  for(const kind of Object.keys(receiptPermissions) as ReceiptKind[]){
    const key=scopeKey(kind),raw=localStorage.getItem(key);
    if(!raw)continue;
    const entry=JSON.parse(raw);
    if(entry.kind!==kind || typeof entry.requestId!=='string' || !entry.requestId ||
      !Number.isFinite(entry.sent) || entry.sent<=0 || entry.sent>Date.now()+60000 ||
      !['submitted','uncertain'].includes(entry.state)) throw new Error(notice);
    result.push({...entry,key,kind});
  }
  return result;
}
function notify(){window.dispatchEvent(new Event(changed));}
export function savePending(kind:ReceiptKind,requestId:string):Pending {
  const key=scopeKey(kind);
  if(localStorage.getItem(key)){notify();throw new Error(notice);}
  const entry:Pending={kind,key,requestId,sent:Date.now(),state:'submitted'};
  put(entry);
  return entry;
}
function put(p:Pending){
  const {key,...record}=p;
  const value=JSON.stringify(record);
  localStorage.setItem(key,value);
  if(localStorage.getItem(key)!==value)throw new Error('تعذّر حفظ مرجع العملية. لم تُرسل.');
  notify();
}
export function finishPending(entry:Pending,confirmed:boolean){
  const raw=localStorage.getItem(entry.key);
  if(!raw||JSON.parse(raw).requestId!==entry.requestId)return;
  if(confirmed){localStorage.removeItem(entry.key);notify();}
  else put({...entry,state:'uncertain'});
}
const inFlight=new Set<string>();
export const operationLink:TRPCLink<AppRouter>=()=>({op,next})=>{
  if(op.type!=='mutation'||!isReceiptKind(op.path)||!op.input||typeof op.input!=='object'||Array.isArray(op.input))return next(op);
  const kind=op.path;
  return observable(observer=>{
    let aborted=false,sub:{unsubscribe:()=>void}|undefined,entry:Pending|undefined;
    const fail=(error:unknown)=>observer.error(TRPCClientError.from<AppRouter>(error instanceof Error?error:new Error(notice)));
    async function start(){
      if(navigator.onLine===false)throw new Error('الترحيل المالي دون اتصال غير متاح. لم تُرسل العملية ولم تُضف إلى طابور مزامنة.');
      const key=scopeKey(kind),check=storeAccessTicket(kind);
      if(inFlight.has(key))throw new Error(notice);
      inFlight.add(key);
      try {
        const data=op.input as Record<string,unknown>;
        const reserve=()=>{
          if(aborted)return;
          check();
          if(scopeKey(kind)!==key)throw new Error('تغيّرت الجلسة. لم تُرسل العملية.');
          entry=savePending(kind,typeof data.requestId==='string'?data.requestId:crypto.randomUUID());
        };
        if(navigator.locks)await navigator.locks.request(key,reserve);else reserve();
        if(!entry||aborted)return;
        check();
        const pending=entry;
        sub=next({...op,input:{...data,requestId:pending.requestId}}).subscribe({
          next(value){try{check();finishPending(pending,true);}catch(e){fail(e);return;}observer.next(value);},
          error(error){
            const rejected=['BAD_REQUEST','NOT_FOUND','FORBIDDEN','UNAUTHORIZED','UNPROCESSABLE_CONTENT'].includes(String(error.data?.code));
            try{check();finishPending(pending,rejected);}catch{/* retain the original reference after lock/session change */}
            if(rejected)observer.error(error);else fail(new Error(notice));
          },complete(){observer.complete();},
        });
      }finally{inFlight.delete(key);}
    }
    void start().catch(fail);
    return ()=>{aborted=true;sub?.unsubscribe();};
  });
};
