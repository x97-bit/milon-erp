import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JSDOM } from "jsdom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { UnifiedHit } from "../shared/unified";

const state = vi.hoisted(() => ({
  fetch: vi.fn(),
  flag: true,
  selector: null as null | { role: string; disabled: boolean; onSelect: (id: string, party: unknown) => void },
}));
vi.mock("@/components/statements/GlobalPartySelector", () => ({
  GlobalPartySelector: (props: typeof state.selector) => {
    state.selector = props;
    return state.flag ? React.createElement("button", { disabled: props?.disabled, "data-testid": "global-party" }, "Customer") : null;
  },
}));
vi.mock("@/lib/trpc", () => ({ trpc: { useUtils: () => ({ customerDirectory: { detail: { fetch: state.fetch } } }) } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en }) }));

import { PosUnifiedCustomerSelector } from "@/components/sales/pos/PosUnifiedCustomerSelector";

const party: UnifiedHit = { id: "party-not-profile", name: "Party display only", code: "P-TEST", phone: "masked", kind: "person", version: 1, links: [] };
const profile = { id: "operational-customer", name: "Authoritative customer", phone: "07000000000", publicCode: "C-TEST", canEdit: false, version: "test" };
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};
let root: Root | undefined;
let host: HTMLDivElement;
let selected: ReturnType<typeof vi.fn>;
let pending: ReturnType<typeof vi.fn>;
async function render(disabled = false, key = "draft-1") {
  await act(async () => root!.render(React.createElement(PosUnifiedCustomerSelector, { disabled, onSelect: selected, onPendingChange: pending, key })));
}
async function select(id = profile.id) {
  await act(async () => { state.selector!.onSelect(id, party); });
}
let dom: JSDOM;
beforeAll(() => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://synthetic-pos.invalid" });
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("navigator", dom.window.navigator);
});
afterAll(() => { dom.window.close(); vi.unstubAllGlobals(); });
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.fetch.mockReset(); state.flag = true; state.selector = null;
  selected = vi.fn(); pending = vi.fn();
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; host.remove(); });

describe("Unified POS operational customer selection", () => {
  it("loads the operational ID and selects authoritative contact fields, never party fields", async () => {
    state.fetch.mockResolvedValue(profile);
    await render(); await select();
    expect(state.selector?.role).toBe("customer");
    expect(state.fetch).toHaveBeenCalledWith({ id: profile.id }, { staleTime: 0, gcTime: 0, retry: false });
    expect(selected).toHaveBeenCalledTimes(1);
    expect(selected).toHaveBeenCalledWith(profile);
    expect(pending.mock.calls.map(call => call[0])).toEqual([true, false]);
  });

  it("does no profile read before a deliberate selection and preserves the selector's OFF behavior", async () => {
    state.flag = false; await render();
    expect(host.textContent).toBe(""); expect(state.fetch).not.toHaveBeenCalled(); expect(selected).not.toHaveBeenCalled();
  });

  it("does not resolve a disabled selection", async () => {
    await render(true); await select();
    expect(state.fetch).not.toHaveBeenCalled(); expect(selected).not.toHaveBeenCalled();
  });

  it("ignores an earlier response after a newer explicit selection", async () => {
    const first = deferred<typeof profile>(); const second = deferred<typeof profile>();
    state.fetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await render(); await select("customer-a"); await select("customer-b");
    await act(async () => second.resolve({ ...profile, id: "customer-b" }));
    await act(async () => first.resolve({ ...profile, id: "customer-a" }));
    expect(selected).toHaveBeenCalledTimes(1); expect(selected.mock.calls[0][0].id).toBe("customer-b");
    expect(pending.mock.calls.at(-1)).toEqual([false]);
  });

  it("ignores a response after the customer/invoice draft remounts", async () => {
    const request = deferred<typeof profile>(); state.fetch.mockReturnValue(request.promise);
    await render(); await select(); await render(false, "new-invoice");
    await act(async () => request.resolve(profile));
    expect(selected).not.toHaveBeenCalled(); expect(pending.mock.calls.at(-1)).toEqual([false]);
  });

  it("cancels a read when disabled, including disable then re-enable", async () => {
    const request = deferred<typeof profile>(); state.fetch.mockReturnValue(request.promise);
    await render(); await select(); await render(true); await render(false);
    await act(async () => request.resolve(profile));
    expect(selected).not.toHaveBeenCalled(); expect(host.querySelector('[role="status"]')).toBeNull();
    expect(pending.mock.calls.at(-1)).toEqual([false]);
  });

  it("retains the old selection on read failure or profile ID mismatch and permits retry", async () => {
    state.fetch.mockRejectedValueOnce(new Error("synthetic failure")).mockResolvedValueOnce({ ...profile, id: "wrong-profile" }).mockResolvedValueOnce(profile);
    await render(); await select();
    expect(host.querySelector('[role="alert"]')).not.toBeNull(); expect(selected).not.toHaveBeenCalled();
    await select(); expect(selected).not.toHaveBeenCalled();
    await select(); expect(selected).toHaveBeenCalledTimes(1); expect(selected).toHaveBeenCalledWith(profile); expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("uses only the regular customer picker in SalesForm and keeps identity and overlay checkout guards", () => {
    const source = readFileSync(new URL("../client/src/components/SalesForm.tsx", import.meta.url), "utf8") + readFileSync(new URL("../client/src/hooks/v4containerSaleSubmission.ts", import.meta.url), "utf8") + readFileSync(new URL("../client/src/hooks/v4containerSaleForm.ts", import.meta.url), "utf8");
    // The standalone adapter contracts above remain strict, but its second
    // search UI is intentionally no longer mounted in the normal workflow.
    expect(source).not.toContain("PosUnifiedCustomerSelector");
    expect(source).not.toContain("pos-customer-picker-switch");
    expect(source).toContain("<PosCustomerPicker");
    expect(source).toContain("submittingRef.current || checkoutRefreshRef.current || customerOverlayOpen");
    expect(source).toContain("refreshingCheckout || customerOverlayOpen || selectedItems.length === 0");
    expect(source).toContain("customerProfileId: trustedCustomerProfile?.id");
    expect(source).toContain("customerProfileMatchesDraft(customerProfile, customerName, customerPhone)");
    expect(source).toContain("requiresProfile || !guestMode || customerSearchDirty");
    expect(source).toContain("onOpenChange={setCustomerOverlayOpen}");
    expect(source).toContain("legacy={true}");
  });
});
