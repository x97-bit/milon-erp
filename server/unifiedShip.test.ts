/* @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnifiedHit } from "../shared/unified";

type Company = { id: string; name: string; pendingBalanceDinar: number; totalDeliveries: number };
type LookupResult = { data: Company[]; isError: boolean };
type ChildrenProps = { children?: React.ReactNode };
type SelectorProps = { role: string; disabled?: boolean; onSelect: (profileId: string, party: UnifiedHit) => void };

const state = vi.hoisted(() => ({
  companies: { data: [] as Company[], isFetching: false, isError: false, refetch: vi.fn() },
  grants: { isAdmin: false, permissions: { salesAdd: true, accountingManage: true }, isLoading: false },
  flag: true,
  create: vi.fn(), settle: vi.fn(), reset: vi.fn(), invalidate: vi.fn(), error: vi.fn(), success: vi.fn(),
  select: undefined as undefined | ((profileId: string, party: UnifiedHit) => void),
}));
vi.mock("@/lib/trpc", () => {
  const queryUtils = new Proxy({}, { get: () => ({ invalidate: state.invalidate }) });
  return { trpc: {
    useUtils: () => ({ delivery: queryUtils, accounting: queryUtils, cashRegister: queryUtils }),
    delivery: {
      listCompanies: { useQuery: () => state.companies },
      stats: { useQuery: () => ({ data: { totalPending: 5000, totalDeliveries: 1, companiesCount: 2 } }) },
      createCompany: { useMutation: () => ({ isPending: false, mutateAsync: state.create }) },
      recordSettlement: { useMutation: () => ({ isPending: false, mutateAsync: state.settle, reset: state.reset }) },
    },
  } };
});
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => state.grants }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((s, p, i) => s + p + (values[i] ?? ""), ""), useDisplayLocale: () => "en" }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ language: "en", isRtl: false, text: (_ar: string, en: string) => en }) }));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("@/components/statements/GlobalPartySelector", () => ({ GlobalPartySelector: ({ role, disabled, onSelect }: SelectorProps) => {
  state.select = onSelect;
  return state.flag ? React.createElement("button", { "data-unified-role": role, disabled, onClick: () => onSelect("profile-b", party) }, "Unified delivery") : null;
} }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant: _variant, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) => React.createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => React.createElement("input", props) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children, onOpenChange }: ChildrenProps & { open: boolean; onOpenChange: (open: boolean) => void }) => open ? React.createElement("div", null, children, React.createElement("button", { onClick: () => onOpenChange(false) }, "Dismiss")) : null,
  DialogContent: ({ children, showCloseButton: _close, ...props }: React.HTMLAttributes<HTMLDivElement> & { showCloseButton?: boolean }) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogHeader: ({ children }: ChildrenProps) => React.createElement("div", null, children),
  DialogTitle: ({ children }: ChildrenProps) => React.createElement("h2", null, children),
  DialogDescription: ({ children }: ChildrenProps) => React.createElement("p", null, children),
}));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children }: ChildrenProps) => React.createElement("div", null, children),
  CounterPageHeader: ({ title, actions }: { title: React.ReactNode; actions?: React.ReactNode }) => React.createElement("header", null, title, actions),
  CounterPanel: ({ title, children }: ChildrenProps & { title: React.ReactNode }) => React.createElement("section", null, title, children),
  CounterToolbar: ({ children }: ChildrenProps) => React.createElement("div", null, children),
}));
import Delivery from "@/pages/Delivery";

let container: HTMLDivElement;
let root: Root;
const companyA = () => ({ id: "profile-a", name: "Operational A", pendingBalanceDinar: 5000, totalDeliveries: 1 });
const companyB = () => ({ id: "profile-b", name: "Operational B", pendingBalanceDinar: -2000, totalDeliveries: 0 });
const party: UnifiedHit = { id: "party-not-profile", name: "Untrusted party", code: "P", phone: null, kind: "company", version: 1, links: [] };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}
function button(label: string) {
  const found = Array.from(container.querySelectorAll("button")).find(node => node.textContent?.trim() === label);
  expect(found).toBeTruthy();
  return found as HTMLButtonElement;
}
function input(id: string) { return container.querySelector(`#${id}`) as HTMLInputElement; }
async function click(label: string) { await act(async () => button(label).click()); }
async function render() { await act(async () => root.render(React.createElement(Delivery))); }

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  state.flag = true;
  state.select = undefined;
  Object.assign(state.grants, { isAdmin: false, permissions: { salesAdd: true, accountingManage: true }, isLoading: false });
  Object.assign(state.companies, { data: [companyA(), companyB()], isFetching: false, isError: false });
  state.companies.refetch.mockImplementation(async () => ({ data: state.companies.data, isError: false }));
  state.invalidate.mockResolvedValue(undefined);
  state.create.mockResolvedValue({ id: "new-profile" });
  state.settle.mockResolvedValue({ cashTransactionId: null });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("unified Ship: delivery operational selection", () => {
  it("recovers the operational profile and signed balance from the authoritative delivery API", async () => {
    await render();
    await click("Collect from company");
    expect(container.querySelector('[data-unified-role="delivery"]')).toBeTruthy();
    await click("Unified delivery");
    expect(state.companies.refetch).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("Operational B");
    expect(container.querySelector('[role="dialog"]')?.textContent).not.toContain("Untrusted party");
    expect(input("delivery-settlement-amount").value).toBe("2000");
    expect(state.settle).not.toHaveBeenCalled();
    await click("Record company payout");
    expect(state.settle).toHaveBeenCalledWith(expect.objectContaining({ companyId: "profile-b", amountDinar: 2000, direction: "out" }));
  });

  it("keeps legacy collection and creation available when the self-gated selector renders nothing", async () => {
    state.flag = false;
    await render();
    await click("Collect from company");
    expect(container.querySelector("[data-unified-role]")).toBeNull();
    await click("Record collection");
    expect(state.settle).toHaveBeenCalledWith(expect.objectContaining({ companyId: "profile-a", amountDinar: 5000 }));
    expect(state.settle.mock.calls[0][0]).not.toHaveProperty("direction");
    await click("Dismiss");
    await click("Add company");
    expect(input("delivery-company-name")).toBeTruthy();
    expect(container.querySelector("[data-unified-role]")).toBeNull();
  });

  it("finds an existing company from creation without inserting a duplicate or posting money", async () => {
    await render();
    await click("Add company");
    await click("Unified delivery");
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(state.success).toHaveBeenCalledWith("Existing delivery company found; no duplicate was created");
    expect(state.create).not.toHaveBeenCalled();
    expect(state.settle).not.toHaveBeenCalled();
  });

  it.each(["missing", "failed", "rejected"])("does not replace the settlement selection after a %s operational lookup", async mode => {
    await render();
    await click("Collect from company");
    if (mode === "rejected") state.companies.refetch.mockRejectedValueOnce(new Error("offline"));
    else state.companies.refetch.mockResolvedValueOnce({ data: mode === "missing" ? [companyA()] : [companyB()], isError: mode === "failed" });
    await click("Unified delivery");
    expect(input("delivery-settlement-amount").value).toBe("5000");
    expect(state.error).toHaveBeenCalledOnce();
    expect(state.create).not.toHaveBeenCalled();
    expect(state.settle).not.toHaveBeenCalled();
  });

  it("locks financial submission while resolving and discards the result after closing and reopening", async () => {
    const response = deferred<LookupResult>();
    state.companies.refetch.mockReturnValueOnce(response.promise);
    await render();
    await click("Collect from company");
    await click("Unified delivery");
    expect(button("Record collection").disabled).toBe(true);
    expect(input("delivery-settlement-amount").closest("fieldset")?.disabled).toBe(true);
    await click("Record collection");
    expect(state.settle).not.toHaveBeenCalled();
    await click("Dismiss");
    await click("Collect from company");
    await act(async () => response.resolve({ data: [companyA(), companyB()], isError: false }));
    expect(input("delivery-settlement-amount").value).toBe("5000");
    expect(button("Record collection").disabled).toBe(false);
  });

  it("discards earlier selections that resolve after the latest selection", async () => {
    const earlier = deferred<LookupResult>();
    const later = deferred<LookupResult>();
    state.companies.refetch.mockReturnValueOnce(earlier.promise).mockReturnValueOnce(later.promise);
    await render();
    await click("Collect from company");
    await act(async () => { state.select!("profile-b", party); });
    await act(async () => { state.select!("profile-a", party); });
    await act(async () => later.resolve({ data: [companyA(), companyB()], isError: false }));
    await act(async () => earlier.resolve({ data: [companyA(), companyB()], isError: false }));
    expect(input("delivery-settlement-amount").value).toBe("5000");
    expect(button("Record collection").disabled).toBe(false);
  });

  it("does not apply a pending company selection after its mutation permission is revoked", async () => {
    const response = deferred<LookupResult>();
    state.companies.refetch.mockReturnValueOnce(response.promise);
    await render();
    await click("Add company");
    await click("Unified delivery");
    state.grants.permissions.salesAdd = false;
    await render();
    await act(async () => response.resolve({ data: [companyA(), companyB()], isError: false }));
    expect(state.success).not.toHaveBeenCalled();
    expect(state.create).not.toHaveBeenCalled();
    expect(state.settle).not.toHaveBeenCalled();
  });

  it("retains independent legacy permissions without exposing either mutation workflow", async () => {
    state.grants.permissions = { salesAdd: false, accountingManage: false };
    await render();
    expect(container.querySelector("[data-unified-role]")).toBeNull();
    expect(container.textContent).toContain("Operational A");
    expect(container.textContent).not.toContain("Add company");
    expect(container.textContent).not.toContain("Collect from company");
  });
});
