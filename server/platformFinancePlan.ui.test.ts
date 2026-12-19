// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({ data: {} as any, propose: vi.fn(), approve: vi.fn(), refetch: vi.fn(), saved: vi.fn(), reactivate: vi.fn() }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ isRtl: false, language: "en", text: (_ar: string, en: string) => en }) }));
vi.mock("@/lib/trpc", () => ({ trpc: { superAdmin: { finance: {
  planReview: { useQuery: () => ({ data: fake.data, refetch: fake.refetch, isLoading: false, isFetching: false, error: null }) },
  planPropose: { useMutation: (o: any) => ({ isPending: false, mutate: (input: any) => { fake.propose(input); o.onError({ message: "Synthetic stale conflict; current price and draft preserved" }); } }) },
  planApprove: { useMutation: (o: any) => ({ isPending: false, mutate: (input: any) => { fake.approve(input); o.onError({ message: "Synthetic stale conflict; saved proposal retained" }); } }) },
  planSuspend: { useMutation: () => ({ isPending: false, mutate: vi.fn() }) },
  planReactivate: { useMutation: () => ({ isPending: false, mutate: fake.reactivate }) },
} } } }));
import VersionedPlanDialog from "../client/src/components/platformFinance/VersionedPlanDialog";
let root: Root, container: HTMLDivElement;
const plan = { id: "synthetic-plan", name: "Synthetic plan", annualAmountIQD: 75000, maxUsers: 3, maxProducts: 100, maxMonthlySales: 100, storageQuotaMB: 200 };
async function render(proposalId?: string) { await act(async () => root.render(createElement(VersionedPlanDialog, { plan, proposalId, onClose: () => {}, onSaved: fake.saved }))); }
async function input(id: string, value: string) { await act(async () => { const el = document.getElementById(id)!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); }); }
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === name)!;
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  fake.data = { snapshot: { ...plan, status: "retired" }, version: 2, hash: "a".repeat(64), proposals: [
    { id: "target", status: "pending", baseVersion: 2, baseHash: "a".repeat(64), draft: JSON.stringify({ name: "Target proposal", annualAmountIQD: 90000 }) },
    { id: "unrelated", status: "pending", baseVersion: 2, baseHash: "a".repeat(64), draft: JSON.stringify({ name: "Unrelated proposal", annualAmountIQD: 100000 }) },
  ] };
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
describe("B6 versioned plan actual UI", () => {
  it("opens only exact linked pending proposal, never another row", async () => { await render("target"); expect(document.querySelectorAll("[data-finance-proposal]")).toHaveLength(1); expect(document.querySelector("[data-finance-proposal]")!.getAttribute("data-finance-proposal")).toBe("target"); expect(document.body.textContent).not.toContain("Unrelated proposal"); });
  it("missing/processed linked proposal gives explicit warning and opens no other row", async () => { await render("missing"); expect(document.querySelectorAll("[data-finance-proposal]")).toHaveLength(0); expect(document.body.textContent).toContain("no other proposal was opened"); });
  it("stale proposal disabled, suspended state shown, local draft retained after server rejection", async () => {
    fake.data.proposals[0].baseHash = "b".repeat(64); await render("target"); expect(button("Approve this price only").disabled).toBe(true); expect(document.body.textContent).toContain("retired");
    await input("v2-annualAmountIQD", "95000"); await input("v2-reason", "Synthetic review reason");
    await act(async () => button("Save proposal from this review").click()); expect(fake.propose).toHaveBeenCalledWith(expect.objectContaining({ annualAmountIQD: 95000, baseVersion: 2, baseHash: "a".repeat(64) }));
    expect((document.getElementById("v2-annualAmountIQD") as HTMLInputElement).value).toBe("95000"); expect(document.body.textContent).toContain("Synthetic stale conflict"); expect(fake.saved).not.toHaveBeenCalled(); expect(fake.reactivate).not.toHaveBeenCalled();
    await act(async () => button("Refresh review without deleting draft").click()); expect((document.getElementById("v2-annualAmountIQD") as HTMLInputElement).value).toBe("95000");
  });
});
