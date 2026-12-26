/* @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const h=vi.hoisted(()=>({send:vi.fn(),success:vi.fn(),error:vi.fn()}));
vi.mock("@/lib/trpc",()=>({trpc:{delivery:{reassignShipment:{useMutation:()=>({mutateAsync:h.send,isPending:false})}}}}));
vi.mock("@/contexts/WorkspaceLocale",()=>({useWorkspaceLanguage:()=>({text:(ar:string)=>ar})}));
vi.mock("sonner",()=>({toast:{success:h.success,error:h.error}}));
vi.mock("@/components/ui/button",()=>({Button:({children,variant:_v,...p}:any)=>React.createElement("button",p,children)}));
import { DeliveryCarrierChange } from "@/components/delivery/DeliveryCarrierChange";
let host:HTMLDivElement,root:Root;
const shipment={id:"shipment-a",companyId:"company-a",version:3,state:"failed",collectedDinar:0,settledDinar:0};
const props=()=>({shipment,companies:[{id:"company-a",name:"قديم"},{id:"company-b",name:"بديل",isActive:true},{id:"inactive",name:"خامل",isActive:false}],eventDate:"2026-12-24",reason:"سبب تبديل صريح",canManage:true,refreshing:false,onCommitted:vi.fn(async()=>{})});
async function render(p:any){await act(async()=>root.render(React.createElement(DeliveryCarrierChange,p)));}
async function choose(){await act(async()=>{const select=host.querySelector("select")!;select.value="company-b";select.dispatchEvent(new Event("change",{bubbles:true}));});}
async function click(){await act(async()=>host.querySelector("button")!.click());}
beforeEach(()=>{vi.stubGlobal("React",React);(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.clearAllMocks();sessionStorage.clear();localStorage.clear();sessionStorage.setItem("authOpenId","owner-a");sessionStorage.setItem("currentStoreId","store-a");h.send.mockResolvedValue({id:"shipment-a",version:4});host=document.createElement("div");document.body.appendChild(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
describe("XM-09-04 authorized carrier change UI",()=>{
  it("sends explicit current version and stable operation identity, excluding old/inactive carriers",async()=>{
    const p=props();await render(p);expect([...host.querySelectorAll("option")].map(o=>o.value)).toEqual(["","company-b"]);await choose();await click();
    expect(h.send).toHaveBeenCalledWith({id:"shipment-a",version:3,companyId:"company-b",eventDate:"2026-12-24",reason:"سبب تبديل صريح",requestId:expect.any(String)});
    expect(p.onCommitted).toHaveBeenCalledTimes(1);expect(host.querySelector("button")!.disabled).toBe(true);expect(localStorage.length).toBe(0);
  });
  it("keeps exactly the same intent after lost response, reason/date changes and unmount",async()=>{
    h.send.mockRejectedValueOnce(Error("lost response"));const p=props();await render(p);await choose();await click();const original=h.send.mock.calls[0][0];expect(localStorage.length).toBe(1);
    await render({...p,eventDate:"2026-12-25",reason:"نية جديدة لا تعتمد"});await click();expect(h.send.mock.calls[1][0]).toEqual(original);
    expect(localStorage.length).toBe(0);
  });
  it("recovers persisted intent after reopening, without current date/version substitution",async()=>{
    h.send.mockRejectedValueOnce(Error("lost response"));await render(props());await choose();await click();const original=h.send.mock.calls[0][0];
    await act(async()=>root.unmount());root=createRoot(host);await render({...props(),shipment:{...shipment,version:4},eventDate:"2026-12-25"});await click();expect(h.send.mock.calls[1][0]).toEqual(original);
  });
  it("successful commit plus failed refresh never enables another financial transfer",async()=>{
    const p={...props(),onCommitted:vi.fn(async()=>{throw Error("refresh failed")})};await render(p);await choose();await click();await click();expect(h.send).toHaveBeenCalledTimes(1);expect(host.textContent).toContain("تم الاعتماد");expect(h.error).toHaveBeenCalledWith(expect.stringContaining("لا تكرر العملية"));
  });
  it("retains the original owner's receipt when the session changes during a response",async()=>{
    h.send.mockImplementationOnce(async()=>{sessionStorage.setItem("authOpenId","owner-b");return {id:"shipment-a",version:4};});
    const p=props();await render(p);await choose();await click();expect(localStorage.length).toBe(1);expect(p.onCommitted).not.toHaveBeenCalled();
    await click();expect(h.send).toHaveBeenCalledTimes(1);expect(host.textContent).toContain("احتُفظ بالطلب الأصلي");
  });
  it.each(["collected","permission","refreshing","reason","session"])("blocks unsafe %s submission",async invalid=>{
    const p=props();if(invalid==="collected")p.shipment={...shipment,collectedDinar:1};if(invalid==="permission")p.canManage=false;if(invalid==="refreshing")p.refreshing=true;if(invalid==="reason")p.reason="";
    await render(p);if(invalid==="permission"){expect(host.textContent).toBe("");return;}
    await choose();if(invalid==="session")sessionStorage.setItem("currentStoreId","store-b");await click();expect(h.send).not.toHaveBeenCalled();
  });
  it("malformed pending state never silently creates a replacement identity",async()=>{
    localStorage.setItem("xm:shipping:1:store-a:owner-a:shipment-a","corrupt");await render(props());expect(host.textContent).toContain("لم تُرسل عملية جديدة");expect(host.querySelector("button")!.disabled).toBe(true);expect(h.send).not.toHaveBeenCalled();
  });
  it("never overwrites another tab's pending carrier intent",async()=>{
    await render(props());await choose();
    const stored=JSON.stringify({id:"shipment-a",version:3,companyId:"company-b",eventDate:"2026-12-24",reason:"طلب التبويب الثاني",requestId:"other-tab-request-0001"});
    localStorage.setItem("xm:shipping:1:store-a:owner-a:shipment-a",stored);await click();
    expect(h.send).not.toHaveBeenCalled();expect(localStorage.getItem("xm:shipping:1:store-a:owner-a:shipment-a")).toBe(stored);
  });
});
