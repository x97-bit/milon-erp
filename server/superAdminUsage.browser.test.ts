// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(async () => { vi.stubGlobal("React", await import("react")); });
const state = vi.hoisted(() => ({
  language: "en", data: undefined as any, isLoading: false, isFetching: false, isError: false,
  refetch: vi.fn(), inputs: [] as any[],
}));
vi.mock("../client/src/lib/trpc", () => ({ trpc: { superAdmin: { getUsageStats: { useQuery: (input: any) => {
  state.inputs.push(input); return { data: state.data, isLoading: state.isLoading, isFetching: state.isFetching, isError: state.isError, refetch: state.refetch };
} } } } }));
vi.mock("../client/src/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  language: state.language, isRtl: state.language === "ar", text: (ar: string, en: string) => state.language === "ar" ? ar : en,
}) }));
import Usage from "../client/src/pages/SuperAdminUsage";
let root: Root, container: HTMLDivElement;
const fixture = () => ({ stores: [{storeId:"zero",storeName:"Last zero store",sales:0,inventory:0,users:0,rank:100}], totals:{stores:100,sales:295,inventory:200,users:99}, maxima:{sales:6,inventory:4}, matchedCount:100,page:4,pageSize:25,updatedAt:"2026-12-09T22:00:00Z" });
const render = () => act(() => root.render(React.createElement(Usage)));
const button = (name:string) => { const b=[...container.querySelectorAll("button")].find(b=>b.textContent?.trim()===name); expect(b).toBeDefined(); return b!; };
beforeEach(() => {
  vi.useFakeTimers(); (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  vi.stubGlobal("React",React); vi.stubGlobal("requestAnimationFrame",(fn:any)=>{fn();return 1;});
  vi.stubGlobal("scrollTo",vi.fn()); vi.stubGlobal("matchMedia",vi.fn(()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()})));
  container=document.createElement("div"); document.body.append(container); root=createRoot(container);
  state.language="en"; state.data=fixture(); state.isLoading=false; state.isFetching=false; state.isError=false; state.inputs=[]; state.refetch.mockReset(); state.refetch.mockResolvedValue({data:state.data});
});
afterEach(()=>{act(()=>root.unmount());container.remove();vi.useRealTimers();vi.unstubAllGlobals();});

describe("actual store usage React page",()=>{
  it("renders server global totals and rank rather than summing the single current row",()=>{
    render(); expect(container.textContent).toContain("295"); expect(container.textContent).toContain("200");
    expect(container.querySelector("tbody tr td")?.textContent).toBe("100");
    expect(container.querySelector("time")?.dateTime).toBe(state.data.updatedAt);
    expect(state.inputs.at(-1)).toEqual({search:"",page:1,pageSize:25});
  });
  it("can reach the last page and keeps it with table/document scroll during a refresh",async()=>{
    render(); act(()=>button("Last page").click()); expect(state.inputs.at(-1).page).toBe(4);
    const table=container.querySelector("[data-counter-table-scroll]") as HTMLElement;
    table.scrollLeft=173; table.scrollTop=22;
    Object.defineProperty(window,"scrollY",{configurable:true,value:487});
    await act(async()=>{button("Refresh reading").click();await Promise.resolve();});
    expect(state.refetch).toHaveBeenCalledTimes(1); expect(state.inputs.at(-1).page).toBe(4);
    expect(table.scrollLeft).toBe(173); expect(table.scrollTop).toBe(22); expect(container.querySelector("[data-counter-table-scroll]")).toBe(table);
    expect(window.scrollTo).toHaveBeenCalledWith({left:0,top:487,behavior:"instant"});
  });
  it("does not overlap refreshes, preserves last reading on failure, then enables retry",async()=>{
    let reject!: (reason:unknown)=>void; state.refetch.mockImplementation(()=>new Promise((_resolve,r)=>{reject=r;}));
    render(); await act(async()=>{button("Refresh reading").click();button("Refresh reading").click();});
    expect(state.refetch).toHaveBeenCalledTimes(1); expect(button("Refreshing…").disabled).toBe(true);
    state.isError=true; await act(async()=>{reject(new Error("network unavailable"));});
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("last successful read");
    expect(container.textContent).toContain("Last zero store"); expect(container.querySelector("time")?.dateTime).toBe(state.data.updatedAt);
    expect(button("Refresh reading").disabled).toBe(false); expect(button("Retry").disabled).toBe(false);
  });
  it("debounces server search, resets page, and clear search returns focus",()=>{
    render(); act(()=>button("Last page").click());
    const input=container.querySelector("input")!;
    act(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"Zero");input.dispatchEvent(new Event("input",{bubbles:true}));});
    act(()=>vi.advanceTimersByTime(250)); expect(state.inputs.at(-1)).toEqual({search:"Zero",page:1,pageSize:25});
    act(()=>button("Clear search").click()); act(()=>vi.advanceTimersByTime(250));
    expect(state.inputs.at(-1).search).toBe(""); expect(document.activeElement).toBe(input);
  });
  it.each(["ar","en"])("keeps error distinct from zero, with labeled controls (%s)",language=>{
    state.language=language; state.data=undefined; state.isError=true; render();
    expect(container.querySelector("tbody")).toBeNull(); expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.querySelector("[data-milon-page]")?.getAttribute("dir")).toBe(language==="ar"?"rtl":"ltr");
    expect(button(language==="ar"?"إعادة المحاولة":"Retry").disabled).toBe(false);
  });
  it("shows loading without announcing fabricated zero totals",()=>{
    state.data=undefined;state.isLoading=true;render();expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container.querySelector("tbody")).toBeNull();expect(container.textContent).toContain("Loading store usage comparison");
  });
});
