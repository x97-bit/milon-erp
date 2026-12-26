/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PartyRole, UnifiedHit } from "../shared/unified";

const state = vi.hoisted(() => ({
  locale: "en" as "en" | "ar" | "ckb",
  cap: { enabled: true, write: true, roles: ["customer", "supplier", "delivery", "employee"] as PartyRole[] },
  permission: { accountingView: true, accountingManage: true },
  party: {} as UnifiedHit,
  partyError: false,
  sources: [] as { sourceKey: string; name: string; code: string; owner: string | null }[],
  more: false,
  check: vi.fn(), create: vi.fn(), link: vi.fn(), unlink: vi.fn(), add: vi.fn(),
  invalidate: vi.fn(), refetch: vi.fn(), sourceQuery: vi.fn(), network: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: state.locale }) }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: state.permission, isLoading: false, isError: false }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ invalidate: state.invalidate, partyDirectory: { check: { fetch: state.check } } }),
  unified: {
    capabilities: { useQuery: () => ({ data: state.cap, isLoading: false, isError: false }) },
    byId: { useQuery: () => ({ data: state.party, isError: state.partyError, isFetching: false, refetch: state.refetch }) },
    sources: { useQuery: (input: unknown, options: unknown) => {
      state.sourceQuery(input, options);
      return { data: { items: state.sources, more: state.more }, isError: false, isFetching: false };
    } },
    addRole: { useMutation: () => ({ isPending: false, mutateAsync: state.add }) },
  },
  partyDirectory: {
    create: { useMutation: () => ({ isPending: false, mutateAsync: state.create }) },
    link: { useMutation: () => ({ isPending: false, mutateAsync: state.link }) },
    unlink: { useMutation: () => ({ isPending: false, mutateAsync: state.unlink }) },
  },
} }));
import { UnifiedEditor } from "@/components/statements/UnifiedEditor";
let root: Root;
let container: HTMLDivElement;
const open = vi.fn();
async function render(id?: string) { await act(async () => root.render(h(UnifiedEditor, { id, onOpen: open }))); }
const buttons = () => Array.from(container.querySelectorAll<HTMLButtonElement>("button"));
const button = (text: string) => {
  const found = buttons().find(node => node.textContent === text);
  expect(found, text).toBeTruthy();
  return found!;
};
async function click(text: string) { await act(async () => button(text).click()); }
async function fill(label: string, value: string) {
  const field = Array.from(container.querySelectorAll("label")).find(node => node.textContent === label)?.querySelector("input, textarea, select");
  expect(field, label).toBeTruthy();
  await act(async () => {
    const proto = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
    field!.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
async function submit() { await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); }
async function identity() { await render(); await fill("Name", "Synthetic party"); await fill("Category", "Services"); }

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", state.network);
  state.network.mockImplementation(() => { throw new Error("Network forbidden"); });
  state.locale = "en";
  state.cap = { enabled: true, write: true, roles: ["customer", "supplier", "delivery", "employee"] };
  state.permission = { accountingView: true, accountingManage: true };
  state.party = { id: "party-one", name: "Synthetic party", code: "A-SYNTHETIC", kind: "person", phone: null, version: 4, links: [] };
  state.partyError = false;
  state.sources = [];
  state.more = false;
  state.check.mockReset().mockResolvedValue({ items: [], version: "a".repeat(64) });
  state.create.mockReset().mockResolvedValue({ id: "created-id", code: "A-CREATED" });
  state.link.mockReset().mockResolvedValue({ id: "party-one" });
  state.unlink.mockReset().mockResolvedValue({ id: "party-one" });
  state.add.mockReset().mockResolvedValue({ id: "party-one" });
  state.invalidate.mockReset().mockResolvedValue(undefined);
  state.refetch.mockReset().mockImplementation(async () => ({ data: state.party, isError: false }));
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  expect(state.network).not.toHaveBeenCalled(); vi.unstubAllGlobals();
});

describe("unified identity editor: synthetic, isolated UI contracts", () => {
  it("fails closed on the feature flag or write permissions", async () => {
    state.cap.enabled = false; await render();
    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    state.cap.enabled = true; state.cap.write = false; await render();
    expect(container.querySelector("form")).toBeNull();
    state.cap.write = true; state.permission.accountingManage = false; await render();
    expect(container.querySelector("form")).toBeNull();
  });
  it("creates a central identity with optional contacts and opens its ID, not its code", async () => {
    await identity();
    await fill("Phone · optional", "07701234567");
    await fill("Secondary phone · optional", "07801234567");
    await fill("Email · optional", "synthetic@example.test");
    await submit();
    expect(state.check).toHaveBeenCalledWith({ name: "Synthetic party", phone: "07701234567", secondaryPhone: "07801234567" }, expect.objectContaining({ retry: false }));
    expect(state.create).toHaveBeenCalledWith(expect.objectContaining({ kind: "person", secondaryPhone: "07801234567", email: "synthetic@example.test", requestId: expect.any(String) }));
    expect(open).toHaveBeenCalledWith("created-id");
    expect(state.invalidate).toHaveBeenCalled();
    expect(state.add).not.toHaveBeenCalled();
  });
  it("requires explicit duplicate review and lets the user open an existing identity", async () => {
    state.check.mockResolvedValue({ version: "a".repeat(64), items: [{ id: "existing-id", name: "Similar", code: "A-EXISTING", archived: false }] });
    await identity(); await submit();
    expect(state.create).not.toHaveBeenCalled();
    expect(button("Confirm and create distinct party").disabled).toBe(true);
    await act(async () => buttons().find(node => node.textContent?.includes("Open existing"))!.click());
    expect(open).toHaveBeenCalledWith("existing-id");
    await act(async () => container.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    await submit();
    expect(state.create).toHaveBeenCalledWith(expect.objectContaining({ review: "a".repeat(64) }));
  });
  it("resets duplicate consent after editing identity data", async () => {
    state.check.mockResolvedValue({ version: "a".repeat(64), items: [{ id: "existing-id", name: "Similar", code: "A-X", archived: false }] });
    await identity(); await submit();
    await act(async () => container.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    await fill("Name", "Changed party");
    expect(container.querySelector('[type="checkbox"]')).toBeNull();
    await submit(); expect(state.create).not.toHaveBeenCalled();
  });
  it("rechecks the review token before honoring duplicate consent", async () => {
    state.check.mockResolvedValue({ version: "a".repeat(64), items: [{ id: "existing-id", name: "Similar", code: "A-X", archived: false }] });
    await identity(); await submit();
    await act(async () => container.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    state.check.mockResolvedValue({ version: "b".repeat(64), items: [{ id: "existing-id", name: "Similar", code: "A-X", archived: false }] });
    await submit(); expect(state.create).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLInputElement>('[type="checkbox"]')!.checked).toBe(false);
  });
  it("rejects invalid optional phone values before any RPC", async () => {
    await identity(); await fill("Secondary phone · optional", "123"); await submit();
    expect(state.check).not.toHaveBeenCalled(); expect(state.create).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
  });
  it("protects creation against double submission while keeping fields locked", async () => {
    let resolve!: (value: { id: string; code: string }) => void;
    state.create.mockImplementation(() => new Promise<{ id: string; code: string }>(done => { resolve = done; }));
    await identity(); await submit(); await submit();
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(container.querySelector("fieldset")!.disabled).toBe(true);
    await act(async () => resolve({ id: "created-id", code: "A-NEW" }));
    expect(open).toHaveBeenCalledWith("created-id");
  });
  it("reuses a create request ID after an unconfirmed response", async () => {
    state.create.mockRejectedValueOnce(new Error("Synthetic timeout"));
    await identity(); await submit(); await submit();
    expect(state.create.mock.calls[0][0].requestId).toBe(state.create.mock.calls[1][0].requestId);
  });
  it("links only after explicit confirmation with expected name and version", async () => {
    state.sources = [{ sourceKey: "customer:synthetic", name: "Synthetic source", code: "C-SYNTH", owner: null }];
    await render("party-one"); await click("Select to link");
    expect(state.link).not.toHaveBeenCalled();
    await click("Confirm");
    expect(state.link).toHaveBeenCalledWith({ id: "party-one", version: 4, sourceKey: "customer:synthetic", expectedName: "Synthetic source", confirmed: true });
    expect(state.invalidate).toHaveBeenCalled(); expect(state.refetch).toHaveBeenCalled();
  });
  it("offers OPEN instead of reassignment for another account's profile", async () => {
    state.sources = [{ sourceKey: "customer:synthetic", name: "Synthetic source", code: "C-SYNTH", owner: "other-party" }];
    await render("party-one");
    expect(buttons().some(node => node.textContent === "Select to link")).toBe(false);
    await click("Open account"); expect(open).toHaveBeenCalledWith("other-party"); expect(state.link).not.toHaveBeenCalled();
  });
  it("unlinks only after confirmation and preserves the source key", async () => {
    state.party.links = [{ role: "customer", sourceKey: "customer:synthetic", name: "Synthetic source" }];
    await render("party-one"); await click("Unlink role"); expect(state.unlink).not.toHaveBeenCalled();
    await click("Confirm");
    expect(state.unlink).toHaveBeenCalledWith({ id: "party-one", version: 4, sourceKey: "customer:synthetic", confirmed: true });
  });
  it("disallows delivery for people and never offers new employee creation", async () => {
    state.cap.roles = ["delivery", "employee"];
    await render("party-one");
    const select = container.querySelector("select")!;
    expect(select.value).toBe("employee");
    expect(Array.from(select.options).map(item => item.value)).toEqual(["employee"]);
    expect(buttons().some(node => node.textContent === "Create a new profile for this role")).toBe(false);
    expect(state.add).not.toHaveBeenCalled();
  });
  it("allows delivery creation for a company and no other unwritable role", async () => {
    state.party.kind = "company"; state.cap.roles = ["delivery"];
    await render("party-one"); await click("Create a new profile for this role");
    expect(state.add).not.toHaveBeenCalled(); await click("Confirm");
    expect(state.add).toHaveBeenCalledWith(expect.objectContaining({ id: "party-one", version: 4, role: "delivery", confirmed: true, requestId: expect.any(String) }));
  });
  it("offers existing source search after new-role rejection instead of bypassing it", async () => {
    state.add.mockRejectedValueOnce(new Error("SIMILAR_SOURCE"));
    await render("party-one"); await click("Create a new profile for this role"); await click("Confirm");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("search below and link");
    expect(container.querySelector('input[type="search"]')).toBeTruthy();
    expect(state.add).toHaveBeenCalledTimes(1); expect(state.link).not.toHaveBeenCalled();
  });
  it("uses 10-result server pages and resets the page for a new search", async () => {
    state.more = true; await render("party-one"); await click("Next");
    expect(state.sourceQuery).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 10 }), expect.objectContaining({ enabled: true }));
    await fill("Search existing profiles", "Changed");
    expect(state.sourceQuery).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }), expect.anything());
  });
  it("renders Arabic and Kurdish direction and local copy", async () => {
    state.locale = "ar"; await render();
    expect(container.querySelector("section")!.dir).toBe("rtl"); expect(container.textContent).toContain("إنشاء حساب مركزي");
    state.locale = "ckb"; await render(); expect(container.querySelector("section")!.lang).toBe("ckb");
    expect(container.textContent).toContain("هەژماری ناوەندی نوێ");
  });
  it("clears a pending confirmation when the account version changes", async () => {
    await render("party-one"); await click("Create a new profile for this role");
    expect(button("Confirm")).toBeTruthy();
    state.party = { ...state.party, version: 5 }; await render("party-one");
    expect(buttons().some(node => node.textContent === "Confirm")).toBe(false);
    expect(state.add).not.toHaveBeenCalled();
  });
  it("unlocks the refresh control but blocks further writes after a refetch failure", async () => {
    state.refetch.mockRejectedValueOnce(new Error("Synthetic reload failure"));
    await render("party-one"); await click("Create a new profile for this role"); await click("Confirm");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Refresh the account");
    expect(button("Refresh account").disabled).toBe(false);
    expect(container.querySelector("fieldset")!.disabled).toBe(true);
    await click("Refresh account");
    expect(container.querySelector("fieldset")!.disabled).toBe(false);
  });
  it("prevents writes when byId returns a different identity", async () => {
    state.party.id = "unexpected-id"; await render("party-one");
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(container.querySelector("fieldset")).toBeNull();
  });
});
