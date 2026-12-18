// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const h = vi.hoisted(() => ({ canWrite: true, create: vi.fn(), reverse: vi.fn(), status: vi.fn(), refetch: vi.fn(async () => ({})),
  reconciliation: { count: 0, matched: true, issueCount: 0, issues: [], totals: { IQD: { voucher: "0", cash: "0", journal: "0" }, USD: { voucher: "0.00", cash: "0.00", journal: "0.00" } } } }));
vi.mock("@/lib/trpc", () => ({ trpc: { useUtils: () => ({ partyVouchers: { status: { fetch: h.status } } }), partyVouchers: {
  permissions: { useQuery: () => ({ data: { canWrite: h.canWrite, today: "2026-12-17" }, refetch: h.refetch, isLoading: false }) },
  history: { useQuery: () => ({ data: { rows: [], hasMore: false }, refetch: h.refetch, isLoading: false }) },
  reconciliation: { useQuery: () => ({ data: h.reconciliation, refetch: h.refetch }) },
  create: { useMutation: () => ({ mutateAsync: h.create }) }, reverse: { useMutation: () => ({ mutateAsync: h.reverse }) },
} } }));
import { PartyVouchers, validPending } from "../client/src/components/statements/PartyVouchers";
const partyKey = "party:test-a";
const key = `xm-party-voucher-v1:${JSON.stringify(["store-a", "user-a", partyKey])}`;
const pending = { version: 1, operation: "create", input: { partyKey, idempotencyKey: "unknown-request-000001", direction: "out", currency: "USD", amount: "0.30", effectiveDate: "2026-12-17", description: "Manual cash" } };
let node: HTMLDivElement, root: Root;
async function render(lang: "ar" | "en" | "ckb" = "en") { await act(async () => { root.render(React.createElement(PartyVouchers,{lang,partyKey,name:"Synthetic party"})); }); }
async function click(text: string) { const button = Array.from(node.querySelectorAll("button")).find((b) => b.textContent === text); expect(button).toBeTruthy(); await act(async () => { button!.click(); }); }
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.clearAllMocks(); h.canWrite = true; localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem("authOpenId", "user-a"); sessionStorage.setItem("currentStoreId", "store-a");
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  node = document.createElement("div"); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); });
describe("PartyVouchers safe submission UI", () => {
  it("restores unresolved request and disables new posts before any mutation", async () => {
    localStorage.setItem(key, JSON.stringify(pending)); await render(); expect(node.textContent).toContain("Unresolved request");
    const fieldset = node.querySelector("fieldset") as HTMLFieldSetElement; expect(fieldset.disabled).toBe(true);
    expect(h.create).not.toHaveBeenCalled(); expect(h.reverse).not.toHaveBeenCalled(); expect(h.status).not.toHaveBeenCalled();
  });
  it("status confirmation clears persisted uncertainty without repeating payment", async () => {
    localStorage.setItem(key, JSON.stringify(pending)); h.status.mockResolvedValue({ state: "committed", voucher: { id: "committed-id" } }); await render(); await click("Check status");
    expect(h.status).toHaveBeenCalledWith({ partyKey, idempotencyKey: pending.input.idempotencyKey }, { retry: false, staleTime: 0 });
    expect(localStorage.getItem(key)).toBeNull(); expect(h.create).not.toHaveBeenCalled(); expect(node.textContent).toContain("Voucher committed");
  });
  it("offers identical explicit resend only after not_found and retains original key and payload", async () => {
    localStorage.setItem(key, JSON.stringify(pending)); h.status.mockResolvedValue({ state: "not_found" }); h.create.mockResolvedValue({ state: "committed", voucher: { id: "resent-id" } }); await render();
    expect(node.textContent).not.toContain("Resend identical request"); await click("Check status"); expect(h.create).not.toHaveBeenCalled();
    await click("Resend identical request"); expect(h.create).toHaveBeenCalledTimes(1); expect(h.create).toHaveBeenCalledWith(pending.input); expect(localStorage.getItem(key)).toBeNull();
  });
  it("keeps unresolved state on status failure and never auto-retries mutation", async () => {
    localStorage.setItem(key, JSON.stringify(pending)); h.status.mockRejectedValue(new Error("Network loss")); await render(); await click("Check status");
    expect(localStorage.getItem(key)).not.toBeNull(); expect(node.textContent).toContain("Unable to confirm"); expect(node.textContent).not.toContain("Resend identical request"); expect(h.create).not.toHaveBeenCalled();
  });
  it("shows read-only history without write controls, while allowing unresolved status", async () => {
    h.canWrite = false; localStorage.setItem(key, JSON.stringify(pending)); h.status.mockResolvedValue({ state: "not_found" }); await render();
    expect(node.querySelector("fieldset")).toBeNull(); expect(node.textContent).toContain("Read only"); await click("Check status"); expect(node.textContent).not.toContain("Resend identical request");
  });
  it.each(["ar", "ckb"] as const)("renders %s RTL labels and localized warnings", async (lang) => { await render(lang); expect(node.querySelector("section")?.dir).toBe("rtl"); expect(node.textContent).not.toContain("New voucher"); });
  it("fails closed on malformed saved request rather than forgetting uncertainty", async () => { localStorage.setItem(key, '{"bad":true}'); await render(); expect(node.textContent).toContain("Safe request storage unavailable"); expect((node.querySelector("fieldset") as HTMLFieldSetElement).disabled).toBe(true); });
  it("validates pending request party binding and operation", () => { expect(validPending(pending, partyKey)).toBe(true); expect(validPending(pending, "party:other")).toBe(false); expect(validPending({ ...pending, operation: "debt" }, partyKey)).toBe(false); });
});
