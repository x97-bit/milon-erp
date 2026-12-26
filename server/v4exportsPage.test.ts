/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { v4exportsFixtures, v4exportsRange } from "./v4exportsFixtures";
const state = vi.hoisted(() => ({ facts: {} as any, calls: [] as any[], files: [] as any[], grants: new Set<string>(), hold: false, release: undefined as undefined | (() => void), changed: false }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isLoading: false, isError: false, refetch: vi.fn(), canView: (p: string) => state.grants.has(p) }) }));
vi.mock("@/lib/trpc", () => {
  const read = (key: string) => async (input: any) => {
    state.calls.push({ key, input });
    if (state.hold) await new Promise<void>(resolve => { state.release = resolve; });
    const data = structuredClone(state.facts[key]);
    if (input.completeExport?.snapshot && state.changed) data.summary.totalUSD = 900;
    return data;
  };
  const screen = (key: string) => ({ useQuery: (_: any, opt: any) => ({ data: opt.enabled ? structuredClone(state.facts[key]) : undefined, isError: false, isFetching: false }) });
  return { trpc: { useUtils: () => ({ client: { reports: { purchases: { query: read("purchases") }, returns: { query: read("returns") }, stock: { query: read("stock") } } } }), reports: { sales: { useQuery: () => ({}) }, purchases: screen("purchases"), returns: screen("returns"), stock: screen("stock") } } };
});
vi.mock("@/utils/reportsHubExports", async original => {
  const actual = await original<typeof import("@/utils/reportsHubExports")>();
  const save = async (format: string, doc: any, filename: string, check: () => Promise<void>) => { await check(); state.files.push({ format, doc, filename }); };
  return { ...actual, downloadReportPdf: (...a: any[]) => save("pdf", a[0], a[1], a[2]), downloadReportExcel: (...a: any[]) => save("xlsx", a[0], a[1], a[2]) };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
import { toast } from "sonner";
import Reports from "@/pages/Reports";
import { publishSessionChange } from "@/lib/sessionEvents";
let root: Root | undefined, container: HTMLDivElement;
async function render(key: string) {
  window.history.replaceState({}, "", `/reports?tab=${key}&period=custom&from=${v4exportsRange.startDate}&to=${v4exportsRange.endDate}${key === "stock" ? "&type=phone&source=manual" : ""}`);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(createElement(Reports)));
}
const button = (label: string) => Array.from(container.querySelectorAll("button")).find(b => b.textContent?.trim() === label)!;
const click = async (label: string) => { await act(async () => { button(label).click(); }); };
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.facts = v4exportsFixtures(); state.calls = []; state.files = []; state.grants = new Set(["reports", "purchases", "returns", "inventory"]); state.hold = false; state.release = undefined; state.changed = false;
  sessionStorage.setItem("authOpenId", "viewer-a"); sessionStorage.setItem("currentStoreId", "store-a"); vi.clearAllMocks();
});
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); sessionStorage.clear(); vi.unstubAllGlobals(); });
describe("V4 actual Reports buttons with source/render ports mocked", () => {
  it.each(["purchases", "returns", "stock"] as const)("%s uses fresh full source and post-render verification for both buttons", async key => {
    await render(key); expect(state.calls).toHaveLength(0);
    await click("Excel"); await click("PDF");
    expect(state.files.map(f => f.format)).toEqual(["xlsx", "pdf"]);
    expect(state.calls).toHaveLength(4);
    for (const call of state.calls) expect(call.input).toMatchObject(v4exportsRange);
    if (key === "stock") expect(state.calls.every(c => c.input.productType === "phone" && c.input.source === "manual")).toBe(true);
    expect(toast.success).toHaveBeenCalledTimes(2); expect(toast.error).not.toHaveBeenCalled();
    if (key === "purchases") expect(container.querySelectorAll("[data-metric-value]")).toHaveLength(5);
  });
  it("rejects post-render source change and releases both buttons", async () => {
    state.changed = true; await render("purchases"); await click("Excel");
    expect(state.files).toHaveLength(0); expect(toast.error).toHaveBeenCalledTimes(1); expect(toast.success).not.toHaveBeenCalled();
    expect(button("Excel").disabled).toBe(false); expect(button("PDF").disabled).toBe(false);
  });
  it.each(["cancel", "identity", "session-event", "unmount"])("%s during source read saves no file and starts no verification", async reason => {
    state.hold = true; await render("purchases"); await click("Excel");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(state.calls).toHaveLength(1);
    await act(async () => {
      if (reason === "cancel") container.querySelector<HTMLButtonElement>("[data-report-export-cancel]")!.click();
      if (reason === "identity") sessionStorage.setItem("currentStoreId", "store-b");
      if (reason === "session-event") publishSessionChange();
      if (reason === "unmount") { root!.unmount(); root = undefined; }
      state.hold = false; state.release!();
    });
    expect(state.files).toHaveLength(0); expect(state.calls).toHaveLength(1); expect(toast.success).not.toHaveBeenCalled();
    if (reason === "cancel" || reason === "session-event") expect(toast.info).toHaveBeenCalledTimes(1);
  });
});
