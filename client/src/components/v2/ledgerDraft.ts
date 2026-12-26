export type LedgerPending={name:string;payload:Record<string,any>};
export type LedgerDraft={fields:Record<string,any>;pending:LedgerPending|null};
const commands=new Set(['configure','addAccount','map','createPeriod','setPeriodStatus','opening','post','reverse','adjustment']);
export function ledgerDraftKey(storeId:string,userId:string){if(!storeId||!userId)throw new Error('هوية المسودة غير مكتملة');return 'xm-v3-ledger:'+JSON.stringify([storeId,userId]);}
export function readLedgerDraft(storage:Pick<Storage,'getItem'>,key:string):LedgerDraft{
 const raw=storage.getItem(key);if(!raw)return {fields:{},pending:null};
 if(raw.length>131072)throw new Error('مسودة الأستاذ أكبر من حد الاستعادة الآمنة');
 const d=JSON.parse(raw);if(d.version!==1||d.scope!==key||!d.fields||typeof d.fields!=='object'||Array.isArray(d.fields))throw new Error('مسودة الأستاذ غير صالحة؛ لا يمكن استبدال طلب مجهول النتيجة');
 for(const [name,value] of Object.entries(d.fields)){if(name==='opening'){if(!Array.isArray(value)||value.length>200||value.some(l=>!l||typeof l.accountId!=='string'||!['IQD','USD'].includes(l.currency)||typeof l.debitMinor!=='string'||typeof l.creditMinor!=='string'||typeof l.sourceRowRef!=='string'))throw new Error('سطور مسودة الأستاذ غير صالحة');}else if(typeof value!=='string'||value.length>10000)throw new Error('حقل مسودة الأستاذ غير صالح');}
 if(d.pending&&(!commands.has(d.pending.name)||!d.pending.payload||d.pending.payload.optIn!==true||typeof d.pending.payload.requestId!=='string'||!d.pending.payload.requestId))throw new Error('هوية طلب الأستاذ المحفوظ غير صالحة');
 return {fields:d.fields,pending:d.pending??null};
}
export function writeLedgerDraft(storage:Pick<Storage,'setItem'>,key:string,draft:LedgerDraft){storage.setItem(key,JSON.stringify({version:1,scope:key,...draft}));}
