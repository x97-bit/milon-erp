/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  create: vi.fn(), update: vi.fn(), review: vi.fn(), search: vi.fn(),
  selected: vi.fn(), close: vi.fn(), invalidate: vi.fn(),
  exact: { items: [] as any[], total: 0, hasMore: false },
  exactError: false, canEdit: true,
}));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ customerDirectory: {
    invalidate: state.invalidate, identityReview: { fetch: state.review }, search: { fetch: state.search },
  } }),
  customerDirectory: {
    search: { useQuery: () => ({ data: { items: [], exactNameCount: 0, hasMore: false }, isError: false, isLoading: false, isFetching: false }) },
    create: { useMutation: () => ({ mutateAsync: state.create }) },
    update: { useMutation: () => ({ mutateAsync: state.update }) },
    exactPhone: { useQuery: () => ({ data: state.exact, isError: state.exactError, isLoading: false, isFetching: false }) },
    detail: { useQuery: () => ({ data: { id: "editing", name: "Ali", publicCode: "C-EDIT-00001", phone: "", note: "", version: "edit-v1", canEdit: state.canEdit }, isError: false, isLoading: false, isFetching: false }) },
  },
} }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: any) => React.createElement("div", null, children),
  DialogContent: ({ children }: any) => React.createElement("div", { role: "dialog" }, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, isRtl: false }) }));
import { CustomerProfileEditor, PosCustomerPicker } from "../client/src/components/sales/pos/PosCustomerPicker";

const row = { id: "existing", name: "Ali", publicCode: "C-12345-ABCDE", last4: "4567" };
const profile = { id: row.id, name: row.name, publicCode: row.publicCode, phone: "07701234567", note: "PRIVATE" };
const fetchOptions = { staleTime: 0, gcTime: 0, retry: false };
const guard = () => Object.assign(new Error("IDENTITY_REVIEW_REQUIRED"), { data: { code: "PRECONDITION_FAILED" } });
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
const q = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const confirm = () => q<HTMLButtonElement>("[data-testid=pos-customer-create-confirm]");
const reviewPanel = () => q("[data-testid=pos-customer-identity-review]");
const reviewCheck = () => q<HTMLInputElement>("[data-testid=pos-customer-identity-review] input[type=checkbox]");
const choose = () => q<HTMLButtonElement>("[data-testid=pos-customer-identity-review] li button");
const button = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(element => element.textContent === label)!;
async function click(element: HTMLElement) { await act(async () => element.click()); }
async function render(patch: Record<string, unknown> = {}) {
  await act(async () => root.render(React.createElement(PosCustomerPicker, { name: "Ali", phone: "", selected: null, onSelect: state.selected, onClear: vi.fn(), ...patch })));
}
async function open(patch: Record<string, unknown> = {}) { await render(patch); await click(q("[data-testid=pos-customer-create]")); }
async function edit() {
  await act(async () => root.render(React.createElement(CustomerProfileEditor, { profile: { ...profile, id: "editing" }, onSaved: state.selected, onClose: state.close })));
}
async function change(field: "name" | "phone" | "note", value: string) {
  const element = field === "note" ? q<HTMLTextAreaElement>("[role=dialog] textarea") : host.querySelectorAll<HTMLInputElement>("[role=dialog] input")[field === "name" ? 0 : 1];
  await act(async () => {
    const prototype = field === "note" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  for (const mock of [state.create, state.update, state.review, state.search, state.selected, state.close, state.invalidate]) mock.mockReset();
  state.exact = { items: [], total: 0, hasMore: false }; state.exactError = false; state.canEdit = true;
  state.review.mockResolvedValue({ version: "review-v1", items: [row] });
  state.search.mockResolvedValue({ items: [profile], exactNameCount: 1, hasMore: false });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

describe("identity review synthetic customer panel", () => {
  it("keeps the normal happy path free of review and explicit profile reads", async () => {
    state.create.mockResolvedValue(profile);
    await open(); await click(confirm());
    expect(state.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Ali", scope: "sale", requestId: expect.any(String) }));
    expect(state.create.mock.calls[0][0]).not.toHaveProperty("identityReviewVersion");
    expect(state.review).not.toHaveBeenCalled(); expect(state.search).not.toHaveBeenCalled();
    expect(state.selected).toHaveBeenCalledWith(profile); expect(state.invalidate).toHaveBeenCalledTimes(1);
  });

  it.each([
    { data: { code: "FORBIDDEN" }, message: "IDENTITY_REVIEW_REQUIRED" },
    { data: { code: "PRECONDITION_FAILED" }, message: "OTHER_PRECONDITION" },
    { data: { code: "CONFLICT" }, message: "IDENTITY_REVIEW_REQUIRED" },
    new Error("Network unavailable"),
  ])("does not review other save errors and retains the draft and retry request ID (%#)", async failure => {
    state.create.mockRejectedValue(failure);
    await open(); await change("note", "Keep this note"); await click(confirm());
    const request = state.create.mock.calls[0][0];
    expect(q<HTMLTextAreaElement>("textarea").value).toBe("Keep this note");
    await click(confirm());
    expect(state.create.mock.calls[1][0]).toEqual(request);
    expect(state.review).not.toHaveBeenCalled(); expect(state.search).not.toHaveBeenCalled(); expect(state.selected).not.toHaveBeenCalled();
  });

  it("loads a masked review only after the guard, never selects automatically, and preserves scope", async () => {
    state.create.mockRejectedValue(guard());
    state.review.mockResolvedValue({ version: "review-v1", items: [row, { id: "no-phone", name: "Ali", publicCode: "C-NONE-00001", last4: null }] });
    await open({ scope: "debt", phone: "+9647701234567" }); await click(confirm());
    expect(state.review.mock.calls).toEqual([[{ name: "Ali", phone: "07701234567", scope: "debt" }, fetchOptions]]);
    expect(reviewPanel().textContent).toContain(row.publicCode); expect(reviewPanel().textContent).toContain("•••• 4567");
    expect(reviewPanel().textContent).toContain("No phone"); expect(reviewPanel().textContent).not.toContain(profile.phone);
    expect(reviewPanel().textContent).not.toContain("PRIVATE"); expect(confirm().disabled).toBe(true);
    expect(reviewCheck().checked).toBe(false); expect(state.selected).not.toHaveBeenCalled(); expect(state.search).not.toHaveBeenCalled();
    expect(state.create).toHaveBeenCalledTimes(1);
  });

  it("acknowledges only explicitly, refreshes review on repeat guard, and reuses the original create request ID", async () => {
    state.create.mockRejectedValueOnce(guard()).mockRejectedValueOnce(guard()).mockResolvedValue(profile);
    state.review.mockResolvedValueOnce({ version: "review-v1", items: [row] }).mockResolvedValueOnce({ version: "review-v2", items: [row] });
    await open(); await click(confirm()); const requestId = state.create.mock.calls[0][0].requestId;
    await click(reviewCheck()); await click(confirm());
    expect(state.create.mock.calls[1][0]).toMatchObject({ identityReviewVersion: "review-v1", requestId });
    expect(state.review).toHaveBeenCalledTimes(2); expect(reviewCheck().checked).toBe(false); expect(confirm().disabled).toBe(true);
    expect(state.create).toHaveBeenCalledTimes(2); expect(state.selected).not.toHaveBeenCalled();
    await click(reviewCheck()); await click(confirm());
    expect(state.create.mock.calls[2][0]).toMatchObject({ identityReviewVersion: "review-v2", requestId });
    expect(state.selected).toHaveBeenCalledWith(profile);
  });

  it("reads a chosen code afresh and selects only the same id/code/name/last4 profile", async () => {
    state.create.mockRejectedValue(guard());
    await open({ scope: "installment" }); await click(confirm()); await click(choose());
    expect(state.search.mock.calls).toEqual([[{ query: row.publicCode, scope: "installment" }, fetchOptions]]);
    expect(state.selected.mock.calls).toEqual([[profile]]); expect(state.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    { id: "another-id" }, { publicCode: "C-CHANGED-0001" }, { name: "Changed name" }, { phone: "07701111111" }, { phone: null },
  ])("rejects a changed chosen profile (%j), clears confirmation and requires a fresh review", async mismatch => {
    state.create.mockRejectedValue(guard()); state.search.mockResolvedValue({ items: [{ ...profile, ...mismatch }], hasMore: false });
    await open(); await click(confirm()); await click(reviewCheck()); await click(choose());
    expect(state.selected).not.toHaveBeenCalled(); expect(choose()).toBeNull(); expect(reviewCheck()).toBeNull();
    expect(confirm().disabled).toBe(true); expect(q("[role=alert]").textContent).toContain("Nothing was selected");
    expect(host.querySelectorAll<HTMLInputElement>("[role=dialog] input")[0].value).toBe("Ali");
    await click(button("Retry identity review"));
    expect(state.review).toHaveBeenCalledTimes(2); expect(reviewCheck().checked).toBe(false);
    expect(state.create).toHaveBeenCalledTimes(1);
  });

  it.each(["failed", "missing"])("does not select on a %s chosen-profile read", async mode => {
    state.create.mockRejectedValue(guard());
    if (mode === "failed") state.search.mockRejectedValue(new Error("Denied"));
    else state.search.mockResolvedValue({ items: [], hasMore: false });
    await open(); await click(confirm()); await click(choose());
    expect(state.selected).not.toHaveBeenCalled(); expect(confirm().disabled).toBe(true); expect(choose()).toBeNull();
  });

  it("verifies an explicitly chosen profile without a phone", async () => {
    state.create.mockRejectedValue(guard()); state.review.mockResolvedValue({ version: "review-v1", items: [{ ...row, last4: null }] });
    state.search.mockResolvedValue({ items: [{ ...profile, phone: null }], hasMore: false });
    await open(); await click(confirm()); await click(choose());
    expect(state.selected).toHaveBeenCalledWith({ ...profile, phone: null });
  });

  it("retains the draft on review read failure and offers only an explicit review retry", async () => {
    state.create.mockRejectedValue(guard()); state.review.mockRejectedValueOnce(new Error("Denied"));
    await open(); await change("note", "Do not lose me"); await click(confirm());
    expect(q("[role=alert]").textContent).toContain("Could not load matching profiles");
    expect(q<HTMLTextAreaElement>("textarea").value).toBe("Do not lose me"); expect(confirm().disabled).toBe(true);
    expect(state.create).toHaveBeenCalledTimes(1); expect(state.review).toHaveBeenCalledTimes(1);
    await click(button("Retry identity review"));
    expect(state.review).toHaveBeenCalledTimes(2); expect(reviewCheck().checked).toBe(false); expect(state.create).toHaveBeenCalledTimes(1);
  });

  it.each(["name", "phone", "note"] as const)("clears stale review when the draft %s changes and changes request ID only for the changed payload", async field => {
    state.create.mockRejectedValue(guard());
    await open(); await click(confirm()); await click(reviewCheck()); const requestId = state.create.mock.calls[0][0].requestId;
    await change(field, field === "phone" ? "07701234567" : "Changed");
    await act(async () => vi.advanceTimersByTime(200));
    expect(reviewPanel()).toBeNull(); expect(state.review).toHaveBeenCalledTimes(1);
    await click(confirm());
    expect(state.create.mock.calls[1][0]).not.toHaveProperty("identityReviewVersion");
    expect(state.create.mock.calls[1][0].requestId).not.toBe(requestId);
    expect(state.review).toHaveBeenCalledTimes(2); expect(reviewCheck().checked).toBe(false);
  });

  it("keeps the same request ID for a draft change that normalizes to the same payload", async () => {
    state.create.mockRejectedValue(guard());
    await open(); await click(confirm()); const requestId = state.create.mock.calls[0][0].requestId;
    await change("name", " Ali "); await click(confirm());
    expect(state.create.mock.calls[1][0].requestId).toBe(requestId);
  });

  it("accepts one explicit decision for the complete, unchanged shared-phone list, but not after a refusal", async () => {
    state.exact = { items: [profile], total: 1, hasMore: false }; state.create.mockRejectedValue(guard());
    await open({ phone: profile.phone });
    expect(confirm().disabled).toBe(true);
    await click(q<HTMLInputElement>(".xm-customer-shared input[type=checkbox]"));
    expect(state.create).not.toHaveBeenCalled(); expect(reviewCheck().checked).toBe(true);
    expect(confirm().disabled).toBe(false); await click(confirm());
    expect(state.create.mock.calls[0][0].identityReviewVersion).toBe("review-v1");
    expect(reviewCheck().checked).toBe(false); expect(confirm().disabled).toBe(true);
    expect(host.querySelectorAll(".xm-customer-shared input[type=checkbox]")).toHaveLength(1);
    expect(Array.from(host.querySelectorAll("button")).filter(element => element.textContent?.includes("Select existing profile"))).toHaveLength(1);
    await click(reviewCheck()); expect(confirm().disabled).toBe(false);
  });

  it("does not carry consent to a newly discovered name match",async()=>{
    state.exact = { items: [profile], total: 1, hasMore: false };
    state.review.mockResolvedValue({version:"fresh",items:[row,{...row,id:"another",publicCode:"C-ANOTHER"}]});
    await open({phone:profile.phone}); await click(q(".xm-customer-shared input[type=checkbox]"));
    expect(reviewCheck().checked).toBe(false); expect(confirm().disabled).toBe(true);
    expect(state.create).not.toHaveBeenCalled();
  });

  it("does not submit a stale version if all candidates disappeared",async()=>{
    state.create.mockRejectedValueOnce(guard()).mockResolvedValueOnce(profile);
    state.review.mockResolvedValue({version:"empty",items:[]});
    await open(); await click(confirm()); expect(reviewCheck()).toBeNull(); expect(confirm().disabled).toBe(false);
    await click(confirm()); expect(state.create.mock.calls[1][0]).not.toHaveProperty("identityReviewVersion");
    expect(state.selected).toHaveBeenCalledWith(profile);
  });

  it("preserves the existing exactPhone choice outside the guard", async () => {
    state.exact = { items: [profile], total: 1, hasMore: false };
    await open({ phone: profile.phone });
    const existing = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(element => element.textContent?.includes("Select existing profile"))!;
    await click(existing);
    expect(state.selected).toHaveBeenCalledWith(profile); expect(state.search).not.toHaveBeenCalled(); expect(state.review).not.toHaveBeenCalled();
  });

  it("preserves unknown-phone and disabled safeguards", async () => {
    state.exactError = true; await open({ phone: profile.phone });
    expect(confirm().disabled).toBe(true); await click(confirm()); expect(state.create).not.toHaveBeenCalled();
    await render({ phone: profile.phone, disabled: true });
    expect(confirm().disabled).toBe(true); expect(state.review).not.toHaveBeenCalled();
  });

  it("disables controls and prevents double submissions while a conflict review is loading", async () => {
    const pending = deferred<{ version: string; items: typeof row[] }>();
    state.create.mockRejectedValue(guard()); state.review.mockReturnValue(pending.promise);
    await open(); await click(confirm());
    expect(confirm().disabled).toBe(true); expect(host.querySelectorAll<HTMLInputElement>("[role=dialog] input")[0].disabled).toBe(true);
    await click(confirm()); expect(state.create).toHaveBeenCalledTimes(1); expect(state.review).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve({ version: "review-v1", items: [row] }));
    expect(reviewCheck().checked).toBe(false); expect(state.selected).not.toHaveBeenCalled();
  });

  it("ignores an in-flight existing-profile choice if permission becomes disabled", async () => {
    const pending = deferred<any>(); state.create.mockRejectedValue(guard()); state.search.mockReturnValue(pending.promise);
    await open(); await click(confirm()); await click(choose());
    expect(choose().disabled).toBe(true); await click(choose()); expect(state.search).toHaveBeenCalledTimes(1);
    await render({ disabled: true }); await act(async () => pending.resolve({ items: [profile] }));
    expect(state.selected).not.toHaveBeenCalled();
  });

  it("ignores in-flight choices after a draft change or closing the panel", async () => {
    const pending = deferred<any>(); state.create.mockRejectedValue(guard()); state.search.mockReturnValue(pending.promise);
    await open(); await click(confirm()); await click(choose());
    // Synthetic dispatch also verifies the generation guard independently of disabled inputs.
    await change("name", "New draft"); await act(async () => pending.resolve({ items: [profile] }));
    expect(state.selected).not.toHaveBeenCalled(); expect(reviewPanel()).toBeNull();
  });

  it("does not apply an in-flight review to a changed draft", async () => {
    const pending = deferred<any>(); state.create.mockRejectedValue(guard()); state.review.mockReturnValue(pending.promise);
    await open(); await click(confirm()); await change("phone", "07701234567");
    await act(async () => pending.resolve({ version: "stale", items: [row] }));
    expect(reviewPanel()).toBeNull(); expect(state.selected).not.toHaveBeenCalled();
  });

  it("limits the matching-profile list to 50 masked rows", async () => {
    state.create.mockRejectedValue(guard()); state.review.mockResolvedValue({ version: "review-v1", items: Array.from({ length: 51 }, (_, i) => ({ ...row, id: `row-${i}` })) });
    await open(); await click(confirm()); expect(reviewPanel().querySelectorAll("li")).toHaveLength(50);
  });

  it("reviews updates with the editing id and never offers existing-profile selection", async () => {
    state.update.mockRejectedValueOnce(guard()).mockResolvedValue(profile);
    await edit(); await change("name", "Ali changed"); await click(confirm());
    expect(state.review.mock.calls).toEqual([[{ name: "Ali changed", phone: "", scope: "sale", id: "editing" }, fetchOptions]]);
    expect(choose()).toBeNull(); expect(confirm().disabled).toBe(true);
    await click(reviewCheck()); await click(confirm());
    expect(state.update.mock.calls[1][0]).toEqual({ name: "Ali changed", phone: "", note: undefined, id: "editing", version: "edit-v1", identityReviewVersion: "review-v1" });
    expect(state.search).not.toHaveBeenCalled(); expect(state.create).not.toHaveBeenCalled(); expect(state.selected).toHaveBeenCalledWith(profile);
  });

  it("does not expose update controls when detail denies editing", async () => {
    state.canEdit = false; await edit();
    expect(host.textContent).toContain("Only the store owner"); expect(confirm()).toBeNull();
    expect(state.update).not.toHaveBeenCalled(); expect(state.review).not.toHaveBeenCalled();
  });
});
