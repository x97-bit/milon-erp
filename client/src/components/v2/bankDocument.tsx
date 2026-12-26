import React, { useEffect, useRef, useState } from 'react';
import { BankAccountSelect } from './bankSource';
import { bankSelectionProblem, isBankPaymentMethod, type BankDocumentSelection } from '@shared/v4bankSelection';
export type BankDocumentControlProps = { paymentMethod:string; currency:'IQD'|'USD'; value?:BankDocumentSelection; onChange:(value:BankDocumentSelection|undefined)=>void; enabled:boolean; disabled?:boolean; required?:boolean };
/** Mount in the ORIGINAL form; never sends a second mutation or an external transfer.
 * enabled means the parent has mounted atomic server integration and permission checks.
 */
export function BankDocumentControl({paymentMethod,currency,value,onChange,enabled,disabled=false,required=false}:BankDocumentControlProps) {
 const applicable=isBankPaymentMethod(paymentMethod),[accountId,setAccountId]=useState(value?.accountId??''),[reference,setReference]=useState(value?.reference??''),[confirmed,setConfirmed]=useState(value?.confirmed===true);
 const context=useRef([currency,paymentMethod,enabled].join(':'));
 useEffect(()=>{if(value){setAccountId(value.accountId);setReference(value.reference);setConfirmed(value.confirmed===true);}else setConfirmed(false);},[value?.accountId,value?.reference,value?.confirmed]);
 useEffect(()=>{const next=[currency,paymentMethod,enabled].join(':');if(!disabled&&context.current!==next){context.current=next;setAccountId('');setConfirmed(false);if(value)onChange(undefined);}},[currency,paymentMethod,enabled,disabled,value,onChange]);
 useEffect(()=>{if(!disabled&&value&&(!enabled||!applicable||value.currency!==currency)){onChange(undefined);setAccountId('');setConfirmed(false);}},[disabled,enabled,applicable,currency,value,onChange]);
 const update=(a:string,r:string,c:boolean)=>{setAccountId(a);setReference(r);setConfirmed(c);if(!enabled||disabled)return;onChange(a&&r.trim().length>=3&&r.trim().length<=100&&c?{accountId:a,currency,reference:r.trim(),confirmed:true}:undefined);};
 if(!applicable)return null;
 const problem=bankSelectionProblem(paymentMethod,currency,value,required);
 return <fieldset disabled={!enabled||disabled} aria-label="حساب المستند غير النقدي" className="space-y-2 rounded border p-3">
  <BankAccountSelect enabled={enabled} disabled={disabled} currency={currency} value={accountId} onChange={id=>update(id,reference,false)}/>
  <label>مرجع الدفع غير النقدي<input aria-label="مرجع حساب المستند" maxLength={100} value={reference} onChange={e=>update(accountId,e.target.value,false)} className="w-full rounded border p-2"/></label>
  <label><input aria-label="تأكيد حساب المستند" type="checkbox" checked={confirmed} onChange={e=>update(accountId,reference,e.target.checked)}/>أؤكد الحساب والعملة والمرجع؛ حفظ المستند لا ينفذ تحويلاً خارجياً</label>
  {!enabled&&<p role="note">اختيار الحساب غير مفعّل حتى يربط حفظ المستند داخل معاملته الأصلية.</p>}
  {enabled&&problem&&<p role="alert">{problem}</p>}
 </fieldset>;
}
