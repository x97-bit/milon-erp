/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  locale: "en", allowed: true, directory: true, workflow: true, unified: true,
  searchError: false, searchFetching: false, unlinked: false,
  search: vi.fn(), unifiedSearch: vi.fn(), detail: vi.fn(), maintenanceById: vi.fn(), byId: vi.fn(), create: vi.fn(),
  useAsCustomer: vi.fn(),
  selected: vi.fn(), cleared: vi.fn(), opened: vi.fn(), dirty: vi.fn(), submitted: vi.fn(),
  refetch: vi.fn(async () => ({})), invalidate: vi.fn(),
  canView: () => true,
  text: (ar: string, en: string) => state.locale === "en" ? en : ar,
  stock: [{ id: "stock-a", name: "Charger", productType: "accessory", quantity: 5, reservedQuantity: 0, salePriceDinar: 25000, purchasePriceDinar: 10000, barcode: "6900001" }],
}));
const profile = { id: "profile-a", publicCode: "C-12345-ABCDE", name: "Customer profile name", phone: "07701234567" };
const other = { ...profile, id: "other-profile", publicCode: "C-OTHER" };
const party = { id: "party-a", code: "A-001", name: "Different unified account name", phone: "00000000000", kind: "person", version: 3, links: [{ role: "customer", sourceKey: "customer:profile-a", name: "Different link label" }] };
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ customerDirectory: { detail: { fetch: state.detail }, maintenanceById: { fetch: state.maintenanceById }, invalidate: state.invalidate }, unified: { byId: { fetch: state.byId }, invalidate: state.invalidate }, partyBrowse: { invalidate: state.invalidate }, partyDirectory: { invalidate: state.invalidate }, statementDirectory: { invalidate: state.invalidate } }),
  inventory: { listAvailable: { useQuery: () => ({ data: state.stock, isLoading: false, isError: false, refetch: state.refetch }) } },
  cashRegister: { salesGate: { useQuery: () => ({ data: { state: "open" }, isLoading: false, isError: false, refetch: state.refetch }) } },
  delivery: { listCompanies: { useQuery: () => ({ data: [{ id: "company-a", name: "Courier" }], refetch: state.refetch }) }, createCompany: { useMutation: () => ({}) } },
  customerDirectory: {
    availability: { useQuery: () => ({ data: { enabled: state.directory, workflow: state.workflow }, isLoading: false, isError: false, refetch: state.refetch }) },
    search: { useQuery: (input: any, options: any) => { state.search(input, options); return { data: { items: input.query ? [other, profile] : [], unlinked: state.unlinked && input.query ? [{ ...party, links: [] }] : [], exactNameCount: 2, hasMore: false }, isLoading: false, isFetching: state.searchFetching, isError: state.searchError, refetch: state.refetch }; } },
    create: { useMutation: () => ({ mutateAsync: state.create }) },
    update: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    exactPhone: { useQuery: () => ({ data: { items: [], total: 0 }, isLoading: false, isFetching: false, isError: false }) },
  },
  partyDirectory: { useAsCustomer: { useMutation: () => ({ mutateAsync: state.useAsCustomer }) } },
  unified: {
    capabilities: { useQuery: () => ({ data: { enabled: state.unified, visible: ["customer"], roles: [] }, isError: false }) },
    search: { useQuery: (input: any, options: any) => { state.unifiedSearch(input, options); return { data: { items: [party], more: false }, isFetching: false, isError: false }; } },
  },
} }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: false, isLoading: false, canView: state.canView, permissions: { salesAdd: state.allowed } }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: state.locale, language: state.locale === "en" ? "en" : "ar", isRtl: state.locale !== "en", text: state.text }) }));
vi.mock("@/lib/scanSounds", () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn(), playInfoSound: vi.fn() }));
vi.mock("wouter", () => ({ useLocation: () => ["/new-sale", vi.fn()], Link: ({ href, children }: any) => React.createElement("a", { href }, children) }));
vi.mock("@/components/sales/pos/CustomerCard", () => ({ CustomerCard: ({ profile, onChange }: any) => React.createElement("section", { "data-testid": "selected-card", "data-profile-id": profile.id }, profile.name, React.createElement("button", { onClick: onChange }, "Change customer")) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? React.createElement("div", { role: "dialog" }, children) : null,
  DialogContent: ({ children, "data-testid": testId }: any) => React.createElement("div", { "data-testid": testId }, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogClose: ({ children, ...props }: any) => React.createElement("button", props, children),
}));

import { SalesForm } from "@/components/SalesForm";
import { MaintenanceIntakeIdentity } from "@/components/maintenance/MaintenanceIntakeIdentity";
let root: Root;
let host: HTMLDivElement;
const q = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const button = (label: string) => {
  const result = [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === label || node.getAttribute("aria-label") === label);
  expect(result, label).toBeDefined();
  return result!;
};
async function click(node: HTMLElement) { await act(async () => node.click()); }
async function input(selector: string, value: string) {
  const node = q<HTMLInputElement | HTMLSelectElement>(selector)!;
  expect(node, selector).not.toBeNull();
  await act(async () => {
    const proto = node instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
async function key(key: string, node: EventTarget = document.body) { await act(async () => { node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); }
async function tick() { await act(async () => { await vi.advanceTimersByTimeAsync(250); }); }
async function renderSales() { await act(async () => root.render(React.createElement(SalesForm, { isOpen: true, onClose: vi.fn(), onSubmit: state.submitted }))); }
async function renderMaintenance(patch: Record<string, unknown> = {}) {
  await act(async () => root.render(React.createElement(MaintenanceIntakeIdentity, {
    selected: null, editing: false, canLink: true, available: true, loading: false, error: false, disabled: false,
    onSelect: state.selected, onClear: state.cleared, onRetry: state.refetch, onOpenChange: state.opened, onDirtyChange: state.dirty, ...patch,
  })));
}
async function selectProfile() {
  await input('[data-testid="pos-customer-search"]', profile.name); await tick();
  const search = q('[data-testid="pos-customer-search"]')!;
  await key("ArrowDown", search); await key("ArrowDown", search); await key("Enter", search);
}
async function basket() { await renderSales(); await input("#pos-q", "6900001"); await key("Enter", q("#pos-q")!); }
async function openCreate() {
  await click(q<HTMLButtonElement>('[data-testid="pos-customer-create"]')!);
  await input('[data-testid="pos-customer-create-review"] input', "New Customer");
}
async function openUnlinkedAccount() {
  await input('[data-testid="pos-customer-search"]', party.code); await tick();
  await click([...host.querySelectorAll("button")].find(node => node.textContent?.includes("Use account as customer"))!);
}
function expectOneSearch() {
  expect(host.querySelectorAll('[data-testid="pos-customer-search"]')).toHaveLength(1);
  expect(host.querySelectorAll('[data-testid="pos-customer-picker"]')).toHaveLength(1);
  expect(q("[data-unified-selector]")).toBeNull();
  expect(q('[data-testid="pos-customer-picker-switch"]')).toBeNull();
}
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.useFakeTimers();
  state.locale = "en"; state.allowed = true; state.directory = true; state.workflow = true; state.unified = true;
  state.searchError = false; state.searchFetching = false; state.unlinked = false;
  for (const spy of [state.search, state.unifiedSearch, state.detail, state.maintenanceById, state.byId, state.create, state.useAsCustomer, state.selected, state.cleared, state.opened, state.dirty, state.submitted, state.refetch]) spy.mockReset();
  state.detail.mockResolvedValue(profile); state.maintenanceById.mockResolvedValue(profile); state.byId.mockResolvedValue(party); state.create.mockResolvedValue({ ...profile, id: "new-profile" });
  state.useAsCustomer.mockResolvedValue(profile);
  state.refetch.mockResolvedValue({});
  sessionStorage.setItem("authDisplayName", "Cashier");
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); sessionStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

// By-ID adapter rejection, ambiguity and stale-response contracts remain in
// identitySelection.maintenance.test.ts and unifiedPOS.test.ts. These are the
// intentional replacement contracts for the no-longer-mounted second UI.
describe("maintenance one identity search", () => {
  it("uses the maintenance-scoped picker without salesAdd and requires the highlighted homonym ID", async () => {
    state.allowed = false;
    await renderMaintenance(); expectOneSearch();
    await input('[data-testid="pos-customer-search"]', profile.name); await tick();
    await key("Enter", q('[data-testid="pos-customer-search"]')!);
    expect(state.selected).not.toHaveBeenCalled();
    await key("ArrowDown", q('[data-testid="pos-customer-search"]')!);
    await key("ArrowDown", q('[data-testid="pos-customer-search"]')!);
    await key("Enter", q('[data-testid="pos-customer-search"]')!);
    expect(state.selected.mock.calls).toEqual([[profile]]);
    expect(state.search.mock.calls.every(([input]) => input.scope === "maintenance")).toBe(true);
    expect(state.detail).not.toHaveBeenCalled();
  });

  it.each([{ canLink: false }, { available: false }, { lockedCustomerProfileId: "locked-profile" }])(
    "does not expose either selection UI when maintenance linkage is gated: %j", async patch => {
      await renderMaintenance(patch);
      expect(q('[data-testid="pos-customer-picker"]')).toBeNull(); expect(q("[data-unified-selector]")).toBeNull();
      expect(state.search).not.toHaveBeenCalled(); expect(state.maintenanceById).not.toHaveBeenCalled(); expect(state.detail).not.toHaveBeenCalled();
    },
  );

  it("retains a selected identity on unavailable directory and clears only by explicit no-profile choice", async () => {
    await renderMaintenance({ selected: other, available: false, error: true });
    expect(q('[data-testid="maintenance-retained-customer"]')?.textContent).toContain(other.publicCode);
    expect(state.cleared).not.toHaveBeenCalled();
    await click(button("Continue without a profile")); expect(state.cleared).toHaveBeenCalledTimes(1);
  });

  it.each(["searchError", "searchFetching"] as const)("cannot choose cached rows during %s", async flag => {
    await renderMaintenance(); await input('[data-testid="pos-customer-search"]', profile.name); await tick();
    state[flag] = true; await renderMaintenance();
    await key("ArrowDown", q('[data-testid="pos-customer-search"]')!); await key("Enter", q('[data-testid="pos-customer-search"]')!);
    expect(state.selected).not.toHaveBeenCalled(); expect(q('[data-testid="pos-customer-result"]')).toBeNull();
  });

  it("keeps create-and-select scoped to maintenance and forwards the save lock", async () => {
    await renderMaintenance(); await openCreate();
    expect(state.opened.mock.calls.some(([open]) => open === true)).toBe(true);
    expect(state.dirty.mock.calls.some(([dirty]) => dirty === true)).toBe(true);
    expect(state.create).not.toHaveBeenCalled();
    await click(q<HTMLButtonElement>('[data-testid="pos-customer-create-confirm"]')!);
    expect(state.create.mock.calls[0][0]).toMatchObject({ name: "New Customer", scope: "maintenance" });
    expect(state.selected.mock.calls).toEqual([[{ ...profile, id: "new-profile" }]]);
    expect(state.opened.mock.calls.at(-1)).toEqual([false]);
  });

  it.each([{ canLink: false }, { available: false }, { lockedCustomerProfileId: "locked-profile" }])(
    "discards a pending profile creation on context loss %j", async patch => {
      const request = deferred<typeof profile>(); state.create.mockReturnValue(request.promise);
      await renderMaintenance(); await openCreate(); await click(q<HTMLButtonElement>('[data-testid="pos-customer-create-confirm"]')!);
      await renderMaintenance(patch); await act(async () => request.resolve(profile));
      expect(state.selected).not.toHaveBeenCalled(); expect(state.opened.mock.calls.at(-1)).toEqual([false]);
    },
  );

  it("explicit no-profile choice is reachable while the picker is open and invalidates the intake generation", async () => {
    const request = deferred<typeof profile>(); state.create.mockReturnValue(request.promise);
    await renderMaintenance(); await openCreate(); await click(q<HTMLButtonElement>('[data-testid="pos-customer-create-confirm"]')!);
    await click(button("Continue without a profile"));
    expect(state.cleared).toHaveBeenCalledTimes(1); expect(state.opened.mock.calls.at(-1)).toEqual([false]);
    await renderMaintenance({ key: "next-intake-generation" }); await act(async () => request.resolve(profile));
    expect(state.selected).not.toHaveBeenCalled(); expectOneSearch();
  });

  it("ignores late creation after unmount", async () => {
    const request = deferred<typeof profile>(); state.create.mockReturnValue(request.promise);
    await renderMaintenance(); await openCreate(); await click(q<HTMLButtonElement>('[data-testid="pos-customer-create-confirm"]')!);
    await act(async () => root.render(null)); await act(async () => request.resolve(profile));
    expect(state.selected).not.toHaveBeenCalled();
  });

  it("never clears a locked identity or a disabled selected intake", async () => {
    await renderMaintenance({ selected: other, disabled: true });
    await click(button("Continue without a profile")); expect(state.cleared).not.toHaveBeenCalled();
    await renderMaintenance({ selected: other, lockedCustomerProfileId: profile.id });
    expect(q('[data-maintenance-customer-identity="linked"]')?.textContent).toContain(profile.id);
    expect(q('[data-testid="pos-customer-picker"]')).toBeNull(); expect(state.selected).not.toHaveBeenCalled();
  });

  it("exposes unlinked account confirmation through the same picker and reports the intake save lock", async () => {
    state.unlinked = true; state.allowed = false;
    await renderMaintenance(); await openUnlinkedAccount(); expectOneSearch();
    expect(state.useAsCustomer).not.toHaveBeenCalled(); expect(state.selected).not.toHaveBeenCalled();
    expect(state.opened.mock.calls.at(-1)).toEqual([true]);
    await click(button("Confirm and select customer"));
    expect(state.useAsCustomer.mock.calls[0][0]).toMatchObject({ id: party.id, code: party.code, expectedName: party.name, confirmed: true });
    expect(state.selected.mock.calls).toEqual([[profile]]); expect(state.opened.mock.calls.at(-1)).toEqual([false]);
  });
});

describe("SalesForm one visible identity picker", () => {
  it("exposes only the picker itself, then the selected card, then the same search on change", async () => {
    await renderSales(); expectOneSearch();
    await selectProfile();
    expect(q('[data-testid="selected-card"]')?.getAttribute("data-profile-id")).toBe(profile.id);
    expect(q('[data-testid="pos-customer-picker"]')).toBeNull(); expect(q("[data-unified-selector]")).toBeNull();
    await click(button("Change customer")); expectOneSearch();
  });

  it("keeps keyboard selection explicit and selects the highlighted ID, not an arbitrary first result", async () => {
    await renderSales(); await input('[data-testid="pos-customer-search"]', profile.name); await tick();
    const search = q('[data-testid="pos-customer-search"]')!;
    await key("Enter", search); expect(q('[data-testid="selected-card"]')).toBeNull();
    await key("ArrowDown", search); await key("ArrowDown", search); await key("Enter", search);
    expect(q('[data-testid="selected-card"]')?.getAttribute("data-profile-id")).toBe(profile.id);
  });

  it.each(["F3", "F6"])("retains %s from the selected customer card without a second search", async shortcut => {
    await renderSales(); await selectProfile(); await key(shortcut); await tick(); expectOneSearch();
    if (shortcut === "F6") expect(q('[data-testid="pos-customer-create-review"]')).not.toBeNull();
    else expect(document.activeElement).toBe(q('[data-testid="pos-customer-search"]'));
  });

  it("retains F7 on the selected customer and ignores it without identity", async () => {
    const listener = vi.fn(); window.addEventListener("xm:customer-profile", listener);
    try {
      await renderSales(); await key("F7"); expect(listener).not.toHaveBeenCalled();
      await selectProfile(); await key("F7"); expect(listener).toHaveBeenCalledTimes(1);
    } finally { window.removeEventListener("xm:customer-profile", listener); }
  });

  it("retains create-and-select in the single picker", async () => {
    await renderSales(); await openCreate(); await click(q<HTMLButtonElement>('[data-testid="pos-customer-create-confirm"]')!);
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(state.create.mock.calls[0][0]).toMatchObject({ name: "New Customer", scope: "sale" });
    expect(q('[data-testid="selected-card"]')?.getAttribute("data-profile-id")).toBe("new-profile");
  });

  it("preserves quick cash guest checkout and its display label without persisting a translated name", async () => {
    state.submitted.mockResolvedValue({ id: "guest-sale", invoiceNumber: "GUEST-001", totalPriceDinar: 25000 });
    await basket(); await click(q<HTMLButtonElement>('[data-testid="pos-pay"]')!);
    const review = q('[data-testid="pos-review-dialog"]');
    expect(review).not.toBeNull();
    expect(review?.textContent).toContain("Walk-in guest");
    await click(button("Confirm and save sale"));
    expect(state.submitted).toHaveBeenCalledTimes(1);
    expect(state.submitted.mock.calls[0][0]).toMatchObject({ guest: true, customerName: "", customerProfileId: undefined, saleType: "cash", priceDinar: 25000 });
    expect(host.textContent).toContain("Walk-in guest");
    expect(host.textContent).toContain("GUEST-001");
    expect(state.search.mock.calls.every(([, options]) => !options.enabled)).toBe(true);
    expect(state.unifiedSearch.mock.calls.every(([, options]) => !options.enabled)).toBe(true);
  });

  it("typed text is neither identity selection nor implicit guest checkout", async () => {
    await basket(); await input('[data-testid="pos-customer-search"]', profile.name); await tick();
    await click(q<HTMLButtonElement>('[data-testid="pos-pay"]')!);
    expect(q('[data-testid="pos-review-dialog"]')).toBeNull(); expect(state.submitted).not.toHaveBeenCalled();
    await click(button("Walk-in guest")); expectOneSearch();
    expect(q<HTMLInputElement>('[data-testid="pos-customer-search"]')?.value).toBe("");
    await click(q<HTMLButtonElement>('[data-testid="pos-pay"]')!); expect(q('[data-testid="pos-review-dialog"]')).not.toBeNull();
  });

  it.each(["credit", "partial", "installment"])("requires a saved profile for %s without exposing an alternate search or guest bypass", async saleType => {
    await basket(); await input("#pos-stype", saleType); expectOneSearch();
    expect(q<HTMLInputElement>('[data-testid="pos-customer-search"]')?.getAttribute("aria-required")).toBe("true");
    expect([...host.querySelectorAll("button")].some(node => node.textContent?.trim() === "Walk-in guest")).toBe(false);
    await click(q<HTMLButtonElement>('[data-testid="pos-pay"]')!);
    expect(q('[data-testid="pos-review-dialog"]')).toBeNull(); expect(state.submitted).not.toHaveBeenCalled();
  });

  it("blocks pointer checkout and F9 during the create overlay, including a pending save", async () => {
    const request = deferred<typeof profile>(); state.create.mockReturnValue(request.promise);
    await basket(); await openCreate();
    expect(q<HTMLButtonElement>('[data-testid="pos-pay"]')?.disabled).toBe(true);
    await click(q<HTMLButtonElement>('[data-testid="pos-customer-create-confirm"]')!); await key("F9");
    expect(q('[data-testid="pos-review-dialog"]')).toBeNull(); expect(state.submitted).not.toHaveBeenCalled();
    await act(async () => request.resolve(profile));
    expect(q<HTMLButtonElement>('[data-testid="pos-pay"]')?.disabled).toBe(false);
    expect(q('[data-testid="selected-card"]')?.getAttribute("data-profile-id")).toBe(profile.id);
  });

  it("cannot attach a late profile after explicit guest cancellation", async () => {
    const request = deferred<typeof profile>(); state.create.mockReturnValue(request.promise);
    await basket(); await openCreate(); await click(q<HTMLButtonElement>('[data-testid="pos-customer-create-confirm"]')!);
    await click(button("Walk-in guest")); await act(async () => request.resolve(profile));
    expect(q('[data-testid="selected-card"]')).toBeNull(); expectOneSearch();
    expect(q<HTMLButtonElement>('[data-testid="pos-pay"]')?.disabled).toBe(false);
  });

  it("cannot attach a pending profile when sales permission or the directory is lost", async () => {
    const request = deferred<typeof profile>(); state.create.mockReturnValue(request.promise);
    await renderSales(); await openCreate(); await click(q<HTMLButtonElement>('[data-testid="pos-customer-create-confirm"]')!);
    state.allowed = false; await renderSales(); await act(async () => request.resolve(profile));
    state.allowed = true; state.directory = false; await renderSales();
    expect(q('[data-testid="selected-card"]')).toBeNull(); expect(q('[data-testid="pos-customer-picker"]')).toBeNull();
  });

  it("preserves recipient snapshot entry for unlinked delivery alongside just one identity search", async () => {
    await basket(); await input("#pos-stype", "delivery"); expectOneSearch();
    await input("#pos-recipient", "Delivery recipient"); await input("#pos-recipient-phone", "07701234567"); await input("#pos-dco", "company-a");
    expect(q<HTMLInputElement>('[data-testid="pos-customer-search"]')?.value).toBe("");
    await click(q<HTMLButtonElement>('[data-testid="pos-pay"]')!); await click(button("Confirm and save sale"));
    expect(state.submitted.mock.calls[0][0]).toMatchObject({ guest: true, customerName: "Delivery recipient", customerPhone: "07701234567", customerProfileId: undefined, saleType: "delivery" });
  });

  it("does not expose a dead alternate control when unified is OFF", async () => {
    state.unified = false; await renderSales(); expectOneSearch();
    await selectProfile(); expect(q('[data-testid="selected-card"]')?.getAttribute("data-profile-id")).toBe(profile.id);
    expect(state.unifiedSearch.mock.calls.every(([, options]) => !options.enabled)).toBe(true);
  });

  it("preserves legacy OFF name/phone entry and legacy picker without mounting the workflow UI", async () => {
    state.workflow = false; await renderSales();
    expect(q("#pos-cust")).not.toBeNull(); expect(q("#pos-phone")).not.toBeNull();
    expect(q('[data-testid="pos-customer-search"]')).toBeNull(); expect(q("[data-unified-selector]")).toBeNull();
    expect(q('[data-testid="pos-customer-picker-switch"]')).toBeNull();
    expect(host.querySelectorAll('[data-testid="pos-customer-picker"]')).toHaveLength(1);
  });

  it.each(["en", "ar", "ckb"])("keeps one search and correct direction in %s", async locale => {
    state.locale = locale; await renderSales(); expectOneSearch();
    expect(q('[data-testid="pos-screen"]')?.getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
  });

  it.each(["cash", "credit", "installment"])("keeps unlinked-account confirmation reachable through the only search for %s and blocks F9 until confirmed", async saleType => {
    state.unlinked = true;
    await basket(); await input("#pos-stype", saleType); await openUnlinkedAccount(); expectOneSearch();
    expect(state.useAsCustomer).not.toHaveBeenCalled(); expect(q('[data-testid="selected-card"]')).toBeNull();
    expect(q<HTMLButtonElement>('[data-testid="pos-pay"]')?.disabled).toBe(true);
    await key("F9"); expect(q('[data-testid="pos-review-dialog"]')).toBeNull(); expect(state.submitted).not.toHaveBeenCalled();
    await click(button("Confirm and select customer"));
    expect(state.useAsCustomer.mock.calls[0][0]).toMatchObject({ id: party.id, code: party.code, expectedName: party.name, confirmed: true });
    expect(q('[data-testid="selected-card"]')?.getAttribute("data-profile-id")).toBe(profile.id);
    expect(q<HTMLButtonElement>('[data-testid="pos-pay"]')?.disabled).toBe(false);
  });

  it("retains ambiguity rejection from account confirmation without choosing a guessed profile", async () => {
    state.unlinked = true; state.useAsCustomer.mockRejectedValue(new Error("IDENTITY_REVIEW_REQUIRED"));
    await basket(); await openUnlinkedAccount(); await click(button("Confirm and select customer"));
    expect(q('[role="alert"]')?.textContent).toContain("Similar profile found");
    expect(q('[data-testid="selected-card"]')).toBeNull(); expect(state.submitted).not.toHaveBeenCalled();
    expect(q<HTMLButtonElement>('[data-testid="pos-pay"]')?.disabled).toBe(true);
    await click(button("Close")); expectOneSearch();
    await click(q<HTMLButtonElement>('[data-testid="pos-pay"]')!);
    expect(q('[data-testid="pos-review-dialog"]')).toBeNull();
  });
});
