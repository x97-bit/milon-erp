// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  canWrite: false, error: undefined as Error | undefined, loading: false,
  create: vi.fn(), reverse: vi.fn(), status: vi.fn(), refetch: vi.fn(async () => ({})),
}));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ partyVouchers: { status: { fetch: h.status } } }),
  partyVouchers: {
    permissions: { useQuery: () => ({ data: { canWrite: h.canWrite, today: "2026-12-23" }, error: h.error, isLoading: h.loading, refetch: h.refetch }) },
    history: { useQuery: () => ({ data: { rows: [{ id: "synthetic-voucher", effectiveDate: "2026-12-23", userId: "synthetic-operator", kind: "receipt", direction: "in", currency: "IQD", amount: "10", description: "Synthetic history entry", sessionId: "synthetic-till", cashTransactionId: "synthetic-cash", journalEntryId: "synthetic-journal", journalSequence: 1, reversal: null, reversalOf: null, issues: [] }], hasMore: false }, isLoading: false, refetch: h.refetch }) },
    reconciliation: { useQuery: () => ({ data: { matched: true, totals: { IQD: { voucher: "10", cash: "10", journal: "10" }, USD: { voucher: "0.00", cash: "0.00", journal: "0.00" } } }, refetch: h.refetch }) },
    create: { useMutation: () => ({ mutateAsync: h.create }) },
    reverse: { useMutation: () => ({ mutateAsync: h.reverse }) },
  },
} }));
import { PartyVouchers } from "../client/src/components/statements/PartyVouchers";
let node: HTMLDivElement, root: Root;
async function render(partyKey = "employee:e-a", lang: "ar" | "en" | "ckb" = "en") {
  await act(async () => root.render(React.createElement(PartyVouchers, { lang, partyKey, name: "Synthetic party" })));
}
function button(label: string) { return Array.from(node.querySelectorAll("button")).find(b => b.textContent === label); }
beforeEach(() => {
  vi.stubGlobal("React", React); vi.clearAllMocks();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  h.canWrite = false; h.error = undefined; h.loading = false;
  localStorage.clear(); sessionStorage.clear();
  sessionStorage.setItem("authOpenId", "synthetic-operator"); sessionStorage.setItem("currentStoreId", "store-a");
  node = document.createElement("div"); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); });

describe("B8 party voucher write capability UI", () => {
  it.each(["employee:e-a", "party:p-a"])("keeps history but hides create and reversal when %s lacks employee management", async partyKey => {
    await render(partyKey);
    expect(node.textContent).toContain("Synthetic history entry");
    expect(node.textContent).toContain("employee management");
    expect(node.textContent).toContain("accounting management");
    expect(node.querySelector(".pv-create")).toBeNull(); expect(button("Audited reversal")).toBeUndefined();
    expect(h.create).not.toHaveBeenCalled(); expect(h.reverse).not.toHaveBeenCalled();
  });
  it.each(["employee:e-a", "party:p-a", "customer:c-a"])("shows create and reversal only when the server grants %s", async partyKey => {
    h.canWrite = true; await render(partyKey);
    expect(node.querySelector(".pv-create")).not.toBeNull(); expect(button("Audited reversal")).toBeDefined();
    expect((node.querySelector("fieldset") as HTMLFieldSetElement).disabled).toBe(false);
    expect(node.textContent).not.toContain("Read only — posting requires");
    expect(h.create).not.toHaveBeenCalled(); expect(h.reverse).not.toHaveBeenCalled();
  });
  it("does not mislabel a system failure as missing permissions even with a stale grant", async () => {
    h.canWrite = true; h.error = new Error("Synthetic system failure"); await render();
    expect(node.querySelector('[role="alert"]')?.textContent).toContain("Permissions or history could not load");
    expect(node.textContent).not.toContain("Read only — posting requires");
    expect(node.querySelector(".pv-create")).toBeNull(); expect(button("Audited reversal")).toBeUndefined();
  });
  it("does not offer writes or a permission-denial explanation while the grant is loading", async () => {
    h.canWrite = true; h.loading = true; await render();
    expect(node.querySelector(".pv-create")).toBeNull(); expect(button("Audited reversal")).toBeUndefined();
    expect(node.textContent).not.toContain("Read only — posting requires");
  });
  it.each(["ar", "ckb"] as const)("preserves RTL and localized employee-management explanation for %s", async lang => {
    await render("party:p-a", lang);
    expect(node.querySelector("section")?.dir).toBe("rtl");
    expect(node.textContent).not.toContain("Read only");
    expect(node.textContent).toContain(lang === "ar" ? "إدارة الموظفين" : "بەڕێوەبردنی کارمەندان");
    expect(node.querySelector(".pv-create")).toBeNull();
  });
  it("allows checking an unresolved request without offering resend when employee write access is denied", async () => {
    const partyKey = "employee:e-a";
    const storageKey = `xm-party-voucher-v1:${JSON.stringify(["store-a", "synthetic-operator", partyKey])}`;
    const pending = { version: 1, operation: "create", input: { partyKey, idempotencyKey: "synthetic-pending-0001", direction: "in", currency: "IQD", amount: "10", effectiveDate: "2026-12-23", description: "Synthetic pending voucher" } };
    localStorage.setItem(storageKey, JSON.stringify(pending)); h.status.mockResolvedValue({ state: "not_found" });
    await render(partyKey);
    await act(async () => button("Check status")!.click());
    expect(h.status).toHaveBeenCalledWith({ partyKey, idempotencyKey: pending.input.idempotencyKey }, { retry: false, staleTime: 0 });
    expect(button("Resend identical request")).toBeUndefined();
    expect(localStorage.getItem(storageKey)).toBe(JSON.stringify(pending));
    expect(h.create).not.toHaveBeenCalled(); expect(h.reverse).not.toHaveBeenCalled();
  });
});
