// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const h = vi.hoisted(() => ({ canWrite: true, allocate: vi.fn(), setoff: vi.fn(), refund: vi.fn(), reverse: vi.fn(), refetch: vi.fn(async () => ({})), invalidate: vi.fn(async () => undefined) }));
vi.mock("@/lib/trpc", () => ({ trpc: { useUtils: () => ({ unified: { statement: { invalidate: h.invalidate } }, partyBrowse: { invalidate: h.invalidate } }), unified: {
  financeBalances: { useQuery: () => ({ data: { advances: [{ id: "advance-a", direction: "in", currency: "IQD", amount: "100", remaining: "60", voucherId: "v", effectiveDate: "2026-12-24" }], settlements: [] }, refetch: h.refetch }) },
  financeClaims: { useQuery: () => ({ data: { items: [{ sourceType: "debt", sourceId: "debt-a", side: "receivable", currency: "IQD", remaining: "100" }] }, refetch: h.refetch }) },
  allocateAdvance: { useMutation: () => ({ mutateAsync: h.allocate }) }, setoff: { useMutation: () => ({ mutateAsync: h.setoff }) }, refundAdvance: { useMutation: () => ({ mutateAsync: h.refund }) }, reverseAllocation: { useMutation: () => ({ mutateAsync: h.reverse }) },
} } }));
import { PartyFinance } from "../client/src/components/statements/PartyFinance";
let root: Root, node: HTMLDivElement;
const key = 'xm-party-finance-v1:["store-a","user-a","party-a"]';
const pending = { kind: "allocate", input: { partyId: "party-a", requestId: "persisted-request-0001", effectiveDate: "2026-12-24", reason: "Reviewed allocation", approved: true,
  advanceId: "advance-a", targets: [{ sourceType: "debt", sourceId: "debt-a", currency: "IQD", expectedRemaining: "100", amount: "40" }] } };
async function render(lang: "ar" | "en" | "ckb" = "en") { await act(async () => { root.render(React.createElement(PartyFinance, { partyId: "party-a", canWrite: h.canWrite, lang })); }); }
async function resend() { const button = [...node.querySelectorAll("button")].find(b => b.textContent === "Resend exact request with same key")!; expect(button).toBeTruthy(); await act(async () => button.click()); }
beforeEach(() => { vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; vi.clearAllMocks(); h.canWrite = true;
  localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem("currentStoreId", "store-a"); sessionStorage.setItem("authOpenId", "user-a");
  node = document.createElement("div"); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); });
describe("party finance exact request UI", () => {
  it("restores uncertainty without auto-submitting or allowing a replacement", async () => { localStorage.setItem(key, JSON.stringify(pending)); await render(); expect(node.textContent).toContain("Unresolved saved request"); expect(node.querySelector("fieldset")?.disabled).toBe(true); expect(h.allocate).not.toHaveBeenCalled(); });
  it("resends only the persisted payload with its original receipt key", async () => { localStorage.setItem(key, JSON.stringify(pending)); h.allocate.mockResolvedValue({ id: "s1", cashEffect: "0" }); await render(); await resend(); expect(h.allocate).toHaveBeenCalledTimes(1); expect(h.allocate).toHaveBeenCalledWith(pending.input); expect(localStorage.getItem(key)).toBeNull(); expect(node.textContent).toContain("Operation committed"); expect(h.refund).not.toHaveBeenCalled(); });
  it("keeps unknown result and exact request after a transport failure", async () => { localStorage.setItem(key, JSON.stringify(pending)); h.allocate.mockRejectedValue(Error("unknown")); await render(); await resend(); expect(JSON.parse(localStorage.getItem(key)!)).toEqual(pending); expect(node.textContent).toContain("Outcome unknown"); expect(h.allocate).toHaveBeenCalledTimes(1); });
  it("does not turn post-commit local cleanup failure into a new financial request", async () => { localStorage.setItem(key, JSON.stringify(pending)); h.allocate.mockResolvedValue({ id: "s1" }); await render(); const spy = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw Error("storage failed"); }); await resend(); expect(node.textContent).toContain("Operation committed"); expect(node.textContent).not.toContain("Outcome unknown"); expect(h.allocate).toHaveBeenCalledTimes(1); spy.mockRestore(); });
  it("hides posting controls for read-only viewers", async () => { h.canWrite = false; await render(); expect(node.querySelector("fieldset")).toBeNull(); expect(h.allocate).not.toHaveBeenCalled(); expect(h.refund).not.toHaveBeenCalled(); });
  it.each(["ar", "ckb"] as const)("preserves RTL and localized notices in %s", async lang => { await render(lang); expect(node.querySelector("section")?.dir).toBe("rtl"); expect(node.textContent).not.toContain("Advances and documented allocations"); });
  it("refuses a saved request belonging to another party rather than forgetting it", async () => { localStorage.setItem(key, JSON.stringify({ ...pending, input: { ...pending.input, partyId: "other" } })); await render(); expect(node.querySelector("[role=alert]")).toBeTruthy(); expect(node.querySelector("fieldset")?.disabled).toBe(true); expect(h.allocate).not.toHaveBeenCalled(); });
});
