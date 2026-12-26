/* @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const s=vi.hoisted(()=>({ language:"ar", manage:true,read:true,settle:vi.fn(),reverse:vi.fn(),register:vi.fn(),transition:vi.fn(),invalidate:vi.fn(),statement:{data:undefined as any,isFetching:false,isError:false},shipments:{data:{items:[] as any[],hasMore:false},isFetching:false,isError:false},error:vi.fn() }));
vi.mock("@/lib/trpc",()=>{
  const utils:any=new Proxy(()=>{}, {get:(_t,k)=> k==="invalidate" ? s.invalidate : utils});
  const mutation=(fn:any,options:any)=>({isPending:false,isError:false,error:null,reset:vi.fn(),mutateAsync:async (input:any)=>{try{const result=await fn(input);await options?.onSuccess?.(result,input);return result;}catch(e){options?.onError?.(e);throw e;}},mutate:(input:any)=>void fn(input)});
  return {trpc:{useUtils:()=>utils,delivery:{
    listCompanies:{useQuery:()=>({data:[{id:"company-a",name:"شركة اختبار",pendingBalanceDinar:150000,totalDeliveries:1}],isFetching:false,isError:false,refetch:vi.fn()})},
    stats:{useQuery:()=>({data:{totalPending:150000,totalPayable:0,totalDeliveries:1,companiesCount:1},isFetching:false,isError:false})},
    createCompany:{useMutation:(o:any)=>mutation(vi.fn(),o)},recordSettlement:{useMutation:(o:any)=>mutation(s.settle,o)},
    statement:{useQuery:()=>s.statement},listShipments:{useQuery:()=>s.shipments},shipmentHistory:{useQuery:()=>({data:[],isError:false})},
    registerShipment:{useMutation:(o:any)=>mutation(s.register,o)},transitionShipment:{useMutation:(o:any)=>mutation(s.transition,o)},voidSettlement:{useMutation:(o:any)=>mutation(s.reverse,o)},
  }}};
});
vi.mock("@/hooks/usePermissions",()=>({usePermissions:()=>({isAdmin:false,isLoading:false,permissions:{salesAdd:true,accountingManage:s.manage,accountingView:s.read}})}));
vi.mock("@/contexts/WorkspaceLocale",()=>({useWorkspaceLanguage:()=>({language:s.language,isRtl:s.language!=="en",text:(ar:string,en:string)=>s.language==="en"?en:ar})}));
vi.mock("@/lib/displayCopy",()=>({useDisplayLocale:()=>s.language,useDisplayCopy:()=> (parts:TemplateStringsArray,...values:any[])=>parts.reduce((a,p,i)=>a+p+(values[i]??""),"")}));
vi.mock("@/components/statements/GlobalPartySelector",()=>({GlobalPartySelector:()=>null}));
vi.mock("sonner",()=>({toast:{success:vi.fn(),error:s.error}}));
vi.mock("@/components/ui/button",()=>({Button:({children,variant:_v,...p}:any)=>React.createElement("button",p,children)}));
vi.mock("@/components/ui/input",()=>({Input:(p:any)=>React.createElement("input",p)}));
vi.mock("@/components/ui/dialog",()=>({Dialog:({open,children}:any)=>open?React.createElement("div",null,children):null,DialogContent:({children,showCloseButton:_c,...p}:any)=>React.createElement("div",{role:"dialog",...p},children),DialogHeader:({children}:any)=>React.createElement("div",null,children),DialogTitle:({children}:any)=>React.createElement("h2",null,children),DialogDescription:({children}:any)=>React.createElement("p",null,children)}));
vi.mock("@/components/counter/CounterPage",()=>({CounterPage:({children}:any)=>React.createElement("div",null,children),CounterPageHeader:({title,actions}:any)=>React.createElement("header",null,title,actions),CounterPanel:({title,children}:any)=>React.createElement("section",null,title,children),CounterToolbar:({children}:any)=>React.createElement("div",null,children)}));
import Delivery from "@/pages/Delivery";
let host:HTMLDivElement, root:Root;
function button(text:string){ const b=[...host.querySelectorAll("button")].find(b=>b.textContent?.trim()===text); expect(b).toBeTruthy(); return b!; }
async function click(text:string){await act(async()=>button(text).click());}
async function fill(id:string,value:string){await act(async()=>{const e=host.querySelector<HTMLInputElement>(`#${id}`)!;expect(e).toBeTruthy();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(e,value);e.dispatchEvent(new Event("input",{bubbles:true}));});}
async function render(){await act(async()=>root.render(React.createElement(Delivery)));}
beforeEach(()=>{vi.stubGlobal("React",React);(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.clearAllMocks();s.language="ar";s.manage=true;s.read=true;s.statement={data:undefined,isFetching:false,isError:false};s.shipments={data:{items:[],hasMore:false},isFetching:false,isError:false};s.settle.mockResolvedValue({cashTransactionId:"cash-a"});host=document.createElement("div");document.body.appendChild(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
describe("rem24 delivery operational UI",()=>{
  it("submits explicit net cash and fee reason, refusing missing approval",async()=>{
    await render();expect(host.querySelector("main")?.getAttribute("dir")).toBe("rtl");await click("تحصيل من الشركة");
    await fill("delivery-settlement-amount","145000");await fill("delivery-settlement-fee","5000");
    expect(button("تسجيل التحصيل").disabled).toBe(true);await fill("delivery-settlement-fee-reason","أجرة على المتجر");expect(button("تسجيل التحصيل").disabled).toBe(false);
    await click("تسجيل التحصيل");expect(s.settle).toHaveBeenCalledWith(expect.objectContaining({amountDinar:145000,feeDinar:5000,feeReason:"أجرة على المتجر"}));
  });
  it("preserves a zero-fee gross settlement and supports fee-only settlement without suggesting fictional cash",async()=>{
    await render();await click("تحصيل من الشركة");expect((host.querySelector("#delivery-settlement-fee") as HTMLInputElement).value).toBe("0");
    await fill("delivery-settlement-amount","0");await fill("delivery-settlement-fee","150000");await fill("delivery-settlement-fee-reason","استقطاع فقط");expect(button("تسجيل التحصيل").disabled).toBe(false);
    s.settle.mockResolvedValue({cashTransactionId:null});await click("تسجيل التحصيل");expect(s.settle).toHaveBeenCalledWith(expect.objectContaining({amountDinar:0,feeDinar:150000}));expect(host.textContent).toContain("دون قبض أو صرف وهمي");
  });
  it("optional shipment allocation must equal cash plus approved fee and sends exact IDs",async()=>{
    await render();await click("تحصيل من الشركة");await fill("delivery-settlement-amount","145000");await fill("delivery-settlement-fee","5000");await fill("delivery-settlement-fee-reason","أجرة معتمدة");
    await fill("delivery-allocation-shipment","shipment-a");await fill("delivery-allocation-amount","70000");await click("إضافة توزيع");expect(button("تسجيل التحصيل").disabled).toBe(true);
    await fill("delivery-allocation-shipment","shipment-b");await fill("delivery-allocation-amount","80000");await click("إضافة توزيع");expect(button("تسجيل التحصيل").disabled).toBe(false);await click("تسجيل التحصيل");
    expect(s.settle).toHaveBeenCalledWith(expect.objectContaining({allocations:[{shipmentId:"shipment-a",amountDinar:70000},{shipmentId:"shipment-b",amountDinar:80000}]}));
  });
  it("viewer reads paginated statement, no mutation actions; incomplete evidence never shows invented closing",async()=>{
    s.manage=false;s.statement.data={complete:false,totals:[{currency:"IQD",opening:null,movement:5000,closing:null,current:75000}],items:[],hasMore:true};
    await render();expect(host.textContent).not.toContain("تحصيل من الشركة");await click("كشف الشركة والشحنات");
    const select=host.querySelector("select")!;await act(async()=>{select.value="company-a";select.dispatchEvent(new Event("change",{bubbles:true}));});
    expect(host.textContent).toContain("لا يُعتمد رصيد افتتاح أو إقفال تخميني");expect(host.textContent).not.toContain("تسجيل شحنة جديدة");
  });
  it("English operations retain LTR and do not label invoice count as successful deliveries",async()=>{
    s.language="en";await render();expect(host.querySelector("main")?.getAttribute("dir")).toBe("ltr");expect(host.textContent).toContain("Outstanding delivery invoices");await click("Company statement and shipments");expect(host.textContent).toContain("Failed/returned logistics never restore stock");
  });
});
