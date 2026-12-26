// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const lab=vi.hoisted(()=>({data:undefined as undefined|string[],error:null as any,queries:[] as any[]}));
vi.mock('../client/src/lib/trpc',()=>({trpc:{v2Capabilities:{useQuery:(_:any,options:any)=>{lab.queries.push(options);return {data:lab.data,error:lab.error};}}}}));
import { useV5BankEnabled } from '../client/src/hooks/useV5BankEnabled';
import { buildSalesCreatePayload } from '../client/src/hooks/v5containerSalesModel';
import { buildPaymentPayload, validatePurchasePayment } from '../client/src/components/purchases/PurchasePaymentSection';
let root:Root,container:HTMLDivElement;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;container=document.createElement('div');document.body.append(container);root=createRoot(container);lab.data=undefined;lab.error=null;lab.queries=[];});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
function Capability({allowed=true}:{allowed?:boolean}){return React.createElement("output",null,String(useV5BankEnabled(allowed)));}
it('mount eligibility is false until server explicitly grants bank and fails closed after read errors',async()=>{
 await act(async()=>root.render(React.createElement(Capability)));expect(container.textContent).toBe('false');
 lab.data=['bank'];await act(async()=>root.render(React.createElement(Capability)));expect(container.textContent).toBe('true');
 lab.error=Error('FORBIDDEN');await act(async()=>root.render(React.createElement(Capability)));expect(container.textContent).toBe('false');
});
it('a disallowed source never enables capability reads or exposes bank controls',async()=>{lab.data=['bank'];await act(async()=>root.render(React.createElement(Capability,{allowed:false})));expect(container.textContent).toBe('false');expect(lab.queries.every(q=>q.enabled===false)).toBe(true);});
it('the actual POS RPC builder retains exact confirmed account and request identity',()=>{
 const bank={accountId:'wallet',currency:'IQD' as const,reference:'bank-reference',confirmed:true as const};
 const input={requestId:'12345678-1234-4234-8234-123456789012',sellerName:'owner',customerName:'guest',saleDate:'2026-12-24',paymentMethod:'electronic' as const,saleType:'cash' as const,bank,items:[{inventoryId:'stock',name:'item',priceDinar:50000,priceUSD:0,quantity:1}]};
 const payload=buildSalesCreatePayload(input as any);expect(payload.bank).toEqual(bank);expect(payload.requestId).toBe(input.requestId);expect(payload.paymentMethod).toBe('electronic');
 expect(buildSalesCreatePayload({...input,bank:undefined} as any)).not.toHaveProperty('bank');
});
it('supplier purchase attribution enters only an integrated noncash payment payload and is mandatory there',()=>{
 const bank={accountId:'wallet',currency:'IQD' as const,reference:'wire-reference',confirmed:true as const};
 const value={method:'cash' as const,paidAmount:'',dueDate:'',channel:'bank_transfer' as const,reference:'wire-reference',bank};
 const split={ok:true as const,paid:100000,remaining:0};expect(buildPaymentPayload(value,split as any,true,true).bank).toEqual(bank);
 expect(buildPaymentPayload(value,split as any,true,false)).not.toHaveProperty('bank');
 expect(validatePurchasePayment({value:{...value,bank:undefined},total:100000,currency:'IQD',purchaseDate:'2026-12-24',allowBankTransfer:true,lang:'ar',bankSelectionEnabled:true})).not.toBeNull();
});
