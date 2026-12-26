import * as React from 'react';
export const supplier={id:'touch-supplier /?& العربية',name:'مورد اصطناعي',preferredCurrency:'IQD',createdAt:new Date('2026-12-01')};
const w=window as any;w.rpcCalls=[];w.mutations=[];w.permissions={purchasesView:true,purchasesManage:true,suppliersView:true,suppliersManage:false,reportsView:false,accountingView:false,debtsManage:false};
export function usePermissions(){return {permissions:w.permissions,isLoading:false};}
export function useWorkspaceLanguage(){return {text:(ar:string)=>ar,isRtl:true,language:'ar',locale:'ar'};}
const query=(path:string)=>(input?:any,opts?:any)=>{
 const enabled=opts?.enabled!==false;
 if(enabled)w.rpcCalls.push({path,input});
 const data=path==='suppliers.list'?[supplier]:path==='supplierPurchases.list'?{items:[],pagination:{page:1,totalPages:1,total:0}}:path==='supplierPayments.accountStatement'?{timeline:[],summary:{openingBalanceUSD:0,openingBalanceIQD:0,currentBalanceUSD:0,currentBalanceIQD:0,storedBalanceUSD:0,storedBalanceIQD:0,reconciliationDifferenceUSD:0,reconciliationDifferenceIQD:0,closingBalanceUSD:0,closingBalanceIQD:0,totalPurchasesUSD:0,totalPurchasesIQD:0,totalPaidUSD:0,totalPaidIQD:0,netPaidUSD:0,netPaidIQD:0,totalReversedUSD:0,totalReversedIQD:0,purchaseCount:0,remainingBalanceUSD:0,remainingBalanceIQD:0}}:[];
 return {data:enabled?data:undefined,isLoading:false,isFetching:false,isError:enabled&&path==='supplierPayments.accountStatement'&&input?.supplierId!==supplier.id,refetch:async()=>({data,isSuccess:true})};
};
function proxy(path=''):any{return new Proxy(function(){},{get(_t,k){const name=String(k);if(name==='useQuery')return query(path);if(name==='useMutation')return ()=>({isPending:false,mutateAsync:async(input:any)=>{w.mutations.push({path,input});throw Error('Financial mutations forbidden in browser fixture')},mutate:()=>{throw Error('Financial mutations forbidden')}});if(name==='useUtils')return ()=>proxy();if(name==='invalidate')return async()=>{};if(name==='fetch')return async()=>[];return proxy(path?`${path}.${name}`:name)}})}
export const trpc=proxy();
export function GlobalPartySelector(){return null;}
export function toast(){}
export function playPageFlipOpenSound(){}
export function playPageFlipCloseSound(){}
export function playSuccessSound(){}
