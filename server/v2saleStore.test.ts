/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
const state=vi.hoisted(()=>({payloads:[] as any[],fail:true}));
vi.mock("@/lib/trpc",()=>({trpc:{useUtils:()=>({invalidate:async()=>{}}),sales:{
 list:{useQuery:()=>({data:{items:[],pagination:null},isLoading:false,isFetching:false,isError:false,refetch:vi.fn()})},
 create:{useMutation:()=>({mutate:(x:any)=>state.payloads.push(x),mutateAsync:async(x:any)=>{state.payloads.push(x);if(state.fail)throw Error('uncertain');return {id:'committed',invoiceNumber:'SN1'}}})},
 update:{useMutation:()=>({})},updateItem:{useMutation:()=>({})},delete:{useMutation:()=>({})},deleteItem:{useMutation:()=>({})},bulkDelete:{useMutation:()=>({})}
}}}));
import {useSalesStore} from "../client/src/hooks/useSalesStore";

describe('XM-05-01 actual older hook actions',()=>{
 it('retains one identity across failed awaited and optimistic retry, preserving independent identical forms',async()=>{
  Object.assign(globalThis,{React,IS_REACT_ACT_ENVIRONMENT:true});state.payloads=[];state.fail=true;
  let store!:ReturnType<typeof useSalesStore>;function Harness(){store=useSalesStore();return null}
  const host=document.createElement('div'),root=createRoot(host);document.body.append(host);
  try {await act(async()=>root.render(React.createElement(Harness)));
   const data:any={sellerName:'Seller',customerName:'Legacy',saleDate:'2026-12-24',items:[{inventoryId:'stock',productType:'accessory',name:'part',quantity:1,priceDinar:100000}]};
   expect(await store.addEntryAsync(data)).toBeNull();state.fail=false;
   store.addEntry(data);expect(await store.addEntryAsync(data)).toMatchObject({id:'committed'});
   expect(state.payloads).toHaveLength(3);expect(state.payloads.every(x=>x.requestId===state.payloads[0].requestId)).toBe(true);
   expect(state.payloads[0].requestId).toMatch(/^[0-9a-f-]{36}$/);expect(data.requestId).toBeUndefined();
   await store.addEntryAsync(data);expect(state.payloads[3].requestId).not.toBe(state.payloads[0].requestId);
   await store.addEntryAsync({...data,items:[...data.items]});expect(state.payloads[4].requestId).not.toBe(state.payloads[3].requestId);
  }finally{await act(async()=>root.unmount());host.remove()}
 });
});
