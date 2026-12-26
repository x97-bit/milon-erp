// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  review: null as any, fetching: false, reviewError: false, remove: vi.fn(), archive: vi.fn(),
  refetch: vi.fn(async () => ({})), done: vi.fn(), cancel: vi.fn(), query: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({ trpc: { partyDirectory: {
  removalReview: { useQuery: (identity: any, options: any) => { h.query(identity, options); return {
    data: h.review, isFetching: h.fetching, isError: h.reviewError, refetch: h.refetch,
  }; } },
  removeEmpty: { useMutation: () => ({ mutateAsync: h.remove, isPending: false }) },
  archive: { useMutation: () => ({ mutateAsync: h.archive, isPending: false }) },
} } }));
import { PartyRemoval } from "../client/src/components/statements/PartyRemoval";
const profile = { id: "party-a", code: "A-EXACTCODE", name: "Synthetic account", version: 1, archived: false };
let host: HTMLDivElement, root: Root;
async function render(props: Partial<React.ComponentProps<typeof PartyRemoval>> = {}) {
  await act(async () => root.render(React.createElement(PartyRemoval, { profile, lang: "en", done: h.done, cancel: h.cancel, ...props })));
}
function button(text: string) { return Array.from(host.querySelectorAll("button")).find(b => b.textContent === text)!; }
async function click(text: string) { expect(button(text)).toBeTruthy(); await act(async () => button(text).click()); }
async function change(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype = element.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : element.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
async function fields(reason = "Created by mistake", code = profile.code) {
  await change(host.querySelector("textarea")!, reason);
  await change(host.querySelector('input:not([type="checkbox"])')!, code);
  await act(async () => (host.querySelector('input[type="checkbox"]') as HTMLInputElement).click());
}
beforeEach(() => {
  vi.stubGlobal("React", React); vi.clearAllMocks(); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  h.fetching = false; h.reviewError = false;
  h.review = { ...profile, removal: { allowed: true, reasons: [], kind: "reversible", removed: false }, archive: { allowed: true, reasons: [] } };
  h.remove.mockResolvedValue({ id: profile.id, kind: "reversible" }); h.archive.mockResolvedValue({ id: profile.id });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("PartyRemoval confirmation and fail-closed UI", () => {
  it("distinguishes archive from reversible removal and does not imply erasure", async () => {
    await render(); expect(host.textContent).toContain("not permanent deletion"); expect(host.textContent).toContain("data and audit history remain");
    expect(host.querySelector("select")?.value).toBe("archive");
    expect(button("Confirm archive").disabled).toBe(true); expect(h.remove).not.toHaveBeenCalled();
    expect(h.query).toHaveBeenCalledWith({ id: profile.id, code: profile.code, version: profile.version }, expect.objectContaining({ retry: false, staleTime: 0 }));
  });
  it("requires complete exact code, audited reason and checkbox before removal", async () => {
    await render(); await change(host.querySelector("select")!, "remove");
    await fields("Valid reason", "a-exactcode"); expect(button("Confirm reversible removal").disabled).toBe(true);
    await change(host.querySelector('input:not([type="checkbox"])')!, profile.code);
    expect(button("Confirm reversible removal").disabled).toBe(true);
    await act(async () => (host.querySelector('input[type="checkbox"]') as HTMLInputElement).click());
    expect(button("Confirm reversible removal").disabled).toBe(false);
    await click("Confirm reversible removal");
    expect(h.remove).toHaveBeenCalledOnce(); expect(h.remove).toHaveBeenCalledWith({ id: profile.id, code: profile.code, version: profile.version, reason: "Valid reason", confirmed: true });
    expect(h.archive).not.toHaveBeenCalled(); expect(h.done).toHaveBeenCalledOnce();
  });
  it("resets confirmation when action or reason changes and rejects short/control reasons", async () => {
    await render(); await fields(); expect(button("Confirm archive").disabled).toBe(false);
    await change(host.querySelector("textarea")!, "ab"); expect(button("Confirm archive").disabled).toBe(true);
    await fields("x\u202ey"); expect(button("Confirm archive").disabled).toBe(true);
    await change(host.querySelector("select")!, "remove");
    expect((host.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(false);
    expect((host.querySelector('input:not([type="checkbox"])') as HTMLInputElement).value).toBe("");
  });
  it("surfaces all blockers before confirmation and disables removal even for settled vouchers", async () => {
    h.review.removal = { allowed: false, reasons: ["VOUCHERS", "HISTORY_USED", "LINKAGE"], kind: "reversible", removed: false };
    await render(); expect(host.textContent).toContain("even if reversed or fully settled"); expect(host.textContent).toContain("later unlinking does not permit removal");
    expect((host.querySelector('option[value="remove"]') as HTMLOptionElement).disabled).toBe(true);
    await change(host.querySelector("select")!, "remove");
    expect(host.querySelector("textarea")).toBeNull(); expect(h.remove).not.toHaveBeenCalled();
  });
  it.each(["fetching", "error", "wrong-id", "wrong-code", "wrong-version", "missing"])("hides confirmation when review is %s", async state => {
    if (state === "fetching") h.fetching = true;
    if (state === "error") h.reviewError = true;
    if (state === "wrong-id") h.review.id = "other";
    if (state === "wrong-code") h.review.code = "other";
    if (state === "wrong-version") h.review.version = 2;
    if (state === "missing") h.review = undefined;
    await render(); expect(host.querySelector("textarea")).toBeNull(); expect(host.querySelector('input[type="checkbox"]')).toBeNull();
    expect(h.remove).not.toHaveBeenCalled(); expect(h.archive).not.toHaveBeenCalled();
  });
  it("blocks archive when existing active-voucher guard refuses it", async () => {
    h.review.archive = { allowed: false, reasons: ["ACTIVE_VOUCHER"] };
    await render(); expect(host.textContent).toContain("An active voucher blocks archiving"); expect(host.querySelector("textarea")).toBeNull();
  });
  it("restores a removed account with reason, keeps it distinct and offers no removal while archived", async () => {
    const archived = { ...profile, version: 2, archived: true };
    h.review.version = 2; h.review.removal = { allowed: false, reasons: ["ALREADY_ARCHIVED"], removed: true };
    await render({ profile: archived }); expect(host.textContent).toContain("This account was reversibly removed"); expect(host.querySelector('option[value="remove"]')).toBeNull();
    await fields("Restore account"); await click("Confirm restore");
    expect(h.archive).toHaveBeenCalledWith({ id: profile.id, code: profile.code, version: 2, archived: false, reason: "Restore account", confirmed: true }); expect(h.remove).not.toHaveBeenCalled();
  });
  it("does not auto-retry uncertain mutation, clears confirmation and refetches evidence", async () => {
    h.remove.mockRejectedValue(new Error("Lost response"));
    await render(); await change(host.querySelector("select")!, "remove"); await fields(); await click("Confirm reversible removal");
    expect(h.remove).toHaveBeenCalledOnce(); expect(h.done).not.toHaveBeenCalled(); expect(h.refetch).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("Reopen the account to verify its state before retrying");
    expect(button("Confirm reversible removal").disabled).toBe(true);
    expect((host.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(false);
  });
  it("prevents duplicate submissions while a response is pending", async () => {
    let release!: () => void; h.remove.mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    await render(); await change(host.querySelector("select")!, "remove"); await fields();
    await click("Confirm reversible removal"); await click("Confirm reversible removal"); expect(h.remove).toHaveBeenCalledOnce();
    await act(async () => release()); expect(h.done).toHaveBeenCalledOnce();
  });
  it.each(["ar", "ckb"] as const)("localizes %s and uses RTL with explanatory warnings", async lang => {
    h.review.removal = { allowed: false, reasons: ["HISTORY_UNPROVEN"], removed: false };
    await render({ lang }); expect(host.querySelector("section")?.dir).toBe("rtl"); expect(host.textContent).not.toContain("Manage account"); expect(host.textContent).not.toContain("Creation or complete-history");
    expect(host.textContent).toContain(lang === "ar" ? "إدارة الحساب" : "بەڕێوەبردنی هەژمار");
  });
  it("allows a no-op back without any mutation", async () => {
    await render(); await click("Back without changes"); expect(h.cancel).toHaveBeenCalledOnce(); expect(h.remove).not.toHaveBeenCalled(); expect(h.archive).not.toHaveBeenCalled();
  });
});
