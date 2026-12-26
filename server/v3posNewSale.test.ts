/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ query: vi.fn(), add: vi.fn(), access: vi.fn(), assertAccess: vi.fn(), form: null as any, stamp: "session-a", listeners: new Set<() => void>(), toast: vi.fn() }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((all, part, i) => all + part + (values[i] ?? ""), "") }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en }) }));
vi.mock("@/components/SalesForm", () => ({ SalesForm: (props: any) => { h.form = props; return React.createElement("div", { "data-testid": "form", "data-scope": props.draftScope }); } }));
vi.mock("@/hooks/useSalesStore", () => ({ useSalesStore: () => ({ addEntryAsync: h.add }) }));
vi.mock("@/hooks/useBusinessSettings", () => ({ useBusinessSettings: () => ({ settings: { storeNumber: "SYNTHETIC" } }) }));
vi.mock("@/contexts/WorkspaceBackMotion", () => ({ useWorkspaceBack: () => ({ leave: (next: () => void) => next() }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/new-sale", vi.fn()] }));
vi.mock("sonner", () => ({ toast: { success: h.toast } }));
vi.mock("@/lib/sessionEvents", () => ({ sessionChangeStamp: () => h.stamp, subscribeToSessionChanges: (fn: () => void) => { h.listeners.add(fn); return () => h.listeners.delete(fn); } }));
vi.mock("@/lib/storeAccessGate", () => ({ storeAccessTicket: (...args: unknown[]) => { h.access(...args); return h.assertAccess; } }));
const client = { users: { me: { query: h.query } } };
vi.mock("@/lib/trpc", () => ({ trpc: { useUtils: () => ({ client }) } }));
import NewSale from "@/pages/NewSale";

let root: Root, host: HTMLDivElement;
const identity = { storeId: "store-a", openId: "actor-a" };
const draft = { requestId: "original-saved-operation", guest: true, customerName: "", sellerName: "Synthetic", items: [{ inventoryId: "off-page-249999", quantity: 1, priceDinar: 25000 }] };
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  h.stamp = "session-a"; h.form = null; h.query.mockReset().mockResolvedValue(identity); h.add.mockReset().mockResolvedValue({ id: "sale-a", invoiceNumber: "SN-A" });
  h.access.mockReset(); h.assertAccess.mockReset(); h.toast.mockReset();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function render() { await act(async () => root.render(React.createElement(NewSale))); }

describe("XM-15-01 V3 NewSale session recovery", () => {
  it("verifies scope before rendering and keeps the original pending payload through a verified submission", async () => {
    await render(); expect(h.form.draftScope).toBe(JSON.stringify([identity.storeId, identity.openId])); expect(h.form.storeNumber).toBe("SYNTHETIC");
    const before = JSON.stringify(draft); const result = await h.form.onSubmit(draft, ["off-page-249999"]);
    expect(result.id).toBe("sale-a"); expect(h.query).toHaveBeenCalledTimes(2); expect(h.access).toHaveBeenCalledWith("sales.create");
    expect(h.assertAccess).toHaveBeenCalledTimes(2); expect(h.add).toHaveBeenCalledTimes(1);
    expect(h.add).toHaveBeenCalledWith(draft, { throwOnError: true }); expect(JSON.stringify(draft)).toBe(before);
  });
  it("offers explicit retry after failed verification and never posts on reconnect or retry", async () => {
    h.query.mockRejectedValueOnce(new Error("synthetic offline")); await render();
    expect(host.querySelector("[role=alert]")).not.toBeNull(); expect(host.querySelector("[data-testid=form]")).toBeNull();
    await act(async () => window.dispatchEvent(new Event("online"))); expect(h.query).toHaveBeenCalledTimes(1); expect(h.add).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    expect(h.form.draftScope).toBe(JSON.stringify([identity.storeId, identity.openId])); expect(h.add).not.toHaveBeenCalled();
  });
  it.each([{ storeId: "store-b", openId: "actor-a" }, { storeId: "store-a", openId: "actor-b" }, null])("retains the original draft without mutation if live principal becomes %j", async changed => {
    await render(); const submit = h.form.onSubmit; const before = JSON.stringify(draft); h.query.mockResolvedValueOnce(changed);
    await expect(submit(draft, [])).rejects.toThrow("principal changed"); expect(h.add).not.toHaveBeenCalled(); expect(JSON.stringify(draft)).toBe(before);
  });
  it("rejects offline submission before verification and rejects a lock acquired during verification", async () => {
    await render(); const submit = h.form.onSubmit;
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await expect(submit(draft, [])).rejects.toThrow("not verified"); expect(h.query).toHaveBeenCalledTimes(1); expect(h.add).not.toHaveBeenCalled();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true); h.assertAccess.mockImplementationOnce(() => { throw new Error("synthetic lock"); });
    await expect(submit(draft, [])).rejects.toThrow("synthetic lock"); expect(h.add).not.toHaveBeenCalled();
  });
  it("ignores late verification from a prior session and forbids a stale submit callback", async () => {
    let finish: (value: any) => void = () => {};
    h.query.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })); await render();
    await act(async () => { h.stamp = "session-b"; for (const fn of h.listeners) fn(); });
    expect(h.form.draftScope).toBe(JSON.stringify([identity.storeId, identity.openId]));
    await act(async () => finish({ storeId: "wrong-store", openId: "old-user" })); expect(h.form.draftScope).toBe(JSON.stringify([identity.storeId, identity.openId]));
    const submit = h.form.onSubmit; h.stamp = "session-c";
    await expect(submit(draft, [])).rejects.toThrow("not verified"); expect(h.add).not.toHaveBeenCalled();
  });
});
