// @vitest-environment jsdom
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { TRPCClientError } from "@trpc/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OwnerRequest } from "../shared/renewalRequests";

vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn(), isPending: false }) }));

type FixtureCall = { path: string; input: any; succeed: (value: unknown) => void; fail: (code?: string) => void };
const accepted: OwnerRequest = {
  id: "request-a", reference: "XM-SYNTHETIC-0001", kind: "renewal", status: "received", version: 0,
  createdAt: "2026-12-09T10:00:00.000Z", updatedAt: "2026-12-09T10:00:00.000Z", publicReason: null, endDate: null,
};
let root: Root;
let host: HTMLDivElement;
let calls: FixtureCall[];
let pending: FixtureCall[];
let queryClient: QueryClient;
let trpc: any;
let client: any;
let Screen: any;
let Locale: any;
let props: any;
let network: ReturnType<typeof vi.fn>;

async function flush() {
  await act(async () => { for (let index = 0; index < 8; index++) await Promise.resolve(); });
  await act(async () => { vi.advanceTimersByTime(0); });
  await act(async () => vi.dynamicImportSettled());
}
async function load(flag = "1") {
  vi.stubEnv("VITE_MILON_RENEWAL_REQUESTS", flag);
  const transport = await import("../client/src/lib/trpc");
  trpc = transport.trpc;
  Screen = (await import("../client/src/pages/SubscriptionBlocked")).default;
  Locale = (await import("../client/src/contexts/WorkspaceLocale")).WorkspaceLocaleProvider;
  client = trpc.createClient({ links: [() => ({ op }: any) => observable(observer => {
    if (!op.path.startsWith("renewals.")) throw new Error(`Unexpected fixture procedure ${op.path}`);
    const call: FixtureCall = { path: op.path, input: op.input, succeed(value) {
      observer.next({ result: { data: value } }); observer.complete();
    }, fail(code = "INTERNAL_SERVER_ERROR") {
      observer.error(TRPCClientError.from({ error: { code: -32603, message: "ADMIN_INTERNAL_SECRET synthetic rejection", data: { code } } }));
    } };
    calls.push(call); pending.push(call); return () => {};
  })] });
}
async function render(provider = true) {
  const tree = h(Locale, null, h(Screen, props));
  await act(async () => root.render(provider ? h(trpc.Provider, { client, queryClient }, h(QueryClientProvider, { client: queryClient }, tree)) : tree));
  await flush();
}
async function answer(path: string, value: unknown) {
  const call = pending.shift(); expect(call?.path).toBe(path);
  await act(async () => call!.succeed(value)); await flush();
}
async function fail(path: string, code?: string) {
  const call = pending.shift(); expect(call?.path).toBe(path);
  await act(async () => call!.fail(code)); await flush();
}
function element(id: string) { return host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null; }
async function click(id: string) {
  const control = element(id); expect(control, id).not.toBeNull();
  await act(async () => control!.click()); await flush();
}
async function ready(request: OwnerRequest | null = null) {
  await load(); await render(); await answer("renewals.enabled", true); await answer("renewals.mine", { request });
}
async function remount() {
  await act(async () => root.unmount()); root = createRoot(host);
  queryClient.clear(); await render(); await answer("renewals.enabled", true);
}
async function typeReply(value: string) {
  const textarea = element("owner-renewal-reply-message") as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => { setter.call(textarea, value); textarea.dispatchEvent(new Event("input", { bubbles: true })); });
}

beforeEach(() => {
  vi.resetModules(); vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date("2026-12-09T12:00:00.000Z"));
  sessionStorage.clear(); localStorage.clear(); localStorage.setItem("milon-workspace-locale", "en");
  network = vi.fn(() => { throw new Error("Network forbidden in owner fixtures"); }); vi.stubGlobal("fetch", network);
  calls = []; pending = [];
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  props = { status: "expired", audience: "owner", expiryOrigin: "paid", actorId: "owner-a", storeId: "store-a", storeName: "Synthetic store", endDate: "2026-12-01T12:00:00.000Z", onVerify: vi.fn().mockResolvedValue("inactive") };
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); queryClient.clear();
  expect(network).not.toHaveBeenCalled(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("Batch 2 owner request UI (synthetic jsdom, no network or DB)", () => {
  it("OFF renders Batch1 without request hooks/providers and keeps contact, verify and logout", async () => {
    await load("0"); await render(false);
    expect(calls).toEqual([]); expect(element("owner-renewal-panel")).toBeNull();
    expect(element("owner-whatsapp")?.getAttribute("data-secondary")).toBe("false");
    expect(element("subscription-logout")).not.toBeNull(); await click("subscription-verify");
    expect(props.onVerify).toHaveBeenCalledTimes(1); expect(host.textContent).toContain("Not activated yet");
  });
  it.each([
    { audience: "employee" }, { status: "suspended" }, { status: "cancelled" }, { actorId: undefined }, { storeId: undefined },
  ])("ON does not mount feature without eligible trusted scope: %j", async change => {
    props = { ...props, ...change }; await load(); await render(false);
    expect(calls).toEqual([]); expect(element("owner-renewal-panel")).toBeNull();
    expect(element("subscription-verify")).not.toBeNull();
    if (change.audience === "employee") expect(element("owner-whatsapp")).toBeNull();
    else expect(element("owner-whatsapp")?.getAttribute("data-secondary")).toBe("false");
  });
  it.each([false, "error"])("server capability %s leaves Batch1 independent", async mode => {
    await load(); await render();
    if (mode === "error") await fail("renewals.enabled"); else await answer("renewals.enabled", false);
    expect(calls.map(call => call.path)).toEqual(["renewals.enabled"]);
    expect(element("owner-renewal-panel")).toBeNull(); expect(element("owner-whatsapp")?.getAttribute("data-secondary")).toBe("false");
    await click("subscription-verify"); expect(props.onVerify).toHaveBeenCalledTimes(1);
  });
  it.each(["paid", "trial", "unknown"])("submits a real %s owner request once with no trusted identifiers in payload", async origin => {
    props.expiryOrigin = origin; await ready();
    expect(element("owner-whatsapp")?.getAttribute("data-secondary")).toBe("true");
    if (origin === "unknown") expect(element("owner-renewal-submit")?.textContent).toBe("Request access review");
    await act(async () => { element("owner-renewal-submit")!.click(); element("owner-renewal-submit")!.click(); }); await flush();
    const command = pending[0]; expect(command.path).toBe("renewals.submit");
    expect(Object.keys(command.input)).toEqual(["key"]); expect(command.input.key).toMatch(/^[a-f0-9-]{36}$/);
    expect(calls.filter(call => call.path === "renewals.submit")).toHaveLength(1);
    expect(element("owner-renewal-reference")).toBeNull();
    await answer("renewals.submit", { ...accepted, kind: origin === "trial" ? "activation" : origin === "unknown" ? "access" : "renewal" });
    expect(element("owner-renewal-reference")?.textContent).toBe(accepted.reference);
    expect(element("owner-renewal-status")?.getAttribute("data-status")).toBe("received");
    expect(element("owner-renewal-updated")?.getAttribute("datetime")).toBe(accepted.updatedAt);
    expect(element("owner-renewal-updated")?.textContent).toContain("13:00");
    expect(element("owner-renewal-submit")).toBeNull(); expect(element("owner-renewal-track")?.textContent).toBe("Track my request");
    await click("owner-renewal-track"); await answer("renewals.mine", { request: { ...accepted, status: "review", version: 1 } });
    expect(element("owner-renewal-status")?.getAttribute("data-status")).toBe("review");
    expect(calls.filter(call => call.path === "renewals.submit")).toHaveLength(1);
  });
  it("lost reply never auto-retries; exact submit key survives tracking, reload and explicit retry", async () => {
    await ready(); await click("owner-renewal-submit"); const key = pending[0].input.key;
    await fail("renewals.submit");
    expect(element("owner-renewal-feedback")?.textContent).toContain("Confirmation for this attempt did not arrive");
    expect(host.textContent).not.toContain("ADMIN_INTERNAL_SECRET"); expect(element("owner-renewal-reference")).toBeNull();
    expect(element("owner-renewal-submit")).toBeNull(); expect(element("owner-whatsapp")).not.toBeNull();
    await act(async () => vi.advanceTimersByTime(60_000)); expect(calls.filter(call => call.path === "renewals.submit")).toHaveLength(1);
    await remount(); await answer("renewals.mine", { request: accepted });
    expect(calls.filter(call => call.path === "renewals.submit")).toHaveLength(1);
    expect(element("owner-renewal-retry")).not.toBeNull();
    await click("owner-renewal-retry"); expect(pending[0].input).toEqual({ key });
    await answer("renewals.submit", accepted); expect(element("owner-renewal-retry")).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });
  it("a mutation timeout preserves the key, rejects late success and does not hide WhatsApp", async () => {
    await ready(); await click("owner-renewal-submit"); const late = pending.shift()!;
    await act(async () => vi.advanceTimersByTime(15_000)); await flush();
    expect(element("owner-renewal-retry")).not.toBeNull(); expect(element("owner-whatsapp")).not.toBeNull();
    await act(async () => late.succeed(accepted)); await flush();
    expect(element("owner-renewal-reference")).toBeNull();
    await click("owner-renewal-retry"); expect(pending[0].input.key).toBe(late.input.key); await answer("renewals.submit", accepted);
  });
  it("read failure shows no false success, offers manual tracking and preserves verify", async () => {
    await load(); await render(); await answer("renewals.enabled", true); await fail("renewals.mine");
    expect(element("owner-renewal-submit")).toBeNull(); expect(element("owner-renewal-feedback")?.textContent).toContain("Couldn't read");
    expect(element("owner-renewal-reference")).toBeNull(); await click("subscription-verify");
    await click("owner-renewal-track"); await answer("renewals.mine", { request: null }); expect(element("owner-renewal-submit")).not.toBeNull();
  });
  it("activated status requires fresh existing verify and does not mutate access", async () => {
    props.onVerify.mockResolvedValue("active");
    await ready({ ...accepted, status: "activated", endDate: "2027-01-09T12:00:00.000Z" });
    expect(props.onVerify).not.toHaveBeenCalled(); expect(element("owner-renewal-submit")).toBeNull();
    expect(element("owner-renewal-activated-end")?.getAttribute("datetime")).toBe("2027-01-09T12:00:00.000Z");
    expect(element("owner-renewal-activated-end")?.textContent).toContain("15:00");
    expect(host.textContent).toContain("Subscription expiry after activation — Baghdad time");
    expect([...host.querySelectorAll("button")].filter(button => button.textContent?.trim() === "Verify activation")).toHaveLength(1);
    await click("subscription-verify"); expect(props.onVerify).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Activated. Returning to your workspace");
    expect(calls.map(call => call.path)).toEqual(["renewals.enabled", "renewals.mine"]);
  });
  it("a later confirmed expiry permits deliberate new request instead of trapping historical activation", async () => {
    await ready({ ...accepted, status: "activated", endDate: "2026-11-01T12:00:00.000Z" });
    expect(element("owner-renewal-submit")?.textContent).toBe("Send a new request");
    expect(calls).toHaveLength(2); await click("owner-renewal-submit"); await answer("renewals.submit", { ...accepted, id: "next", reference: "XM-SYNTHETIC-0002" });
    expect(element("owner-renewal-reference")?.textContent).toBe("XM-SYNTHETIC-0002");
  });
  it("closed request shows its public reason, never auto-creates, and next request has a fresh key", async () => {
    await ready(); await click("owner-renewal-submit"); const key = pending[0].input.key;
    await answer("renewals.submit", accepted); await click("owner-renewal-track");
    await answer("renewals.mine", { request: { ...accepted, status: "closed", publicReason: "Synthetic closure reason" } });
    expect(element("owner-renewal-reason")?.textContent).toBe("Synthetic closure reason");
    expect(element("owner-renewal-reply")).toBeNull(); expect(calls.filter(call => call.path === "renewals.submit")).toHaveLength(1);
    await click("owner-renewal-submit"); expect(pending[0].input.key).not.toBe(key); await answer("renewals.submit", { ...accepted, id: "next" });
  });
  it("needs_owner reply is labelled, preserves exact payload across lost response/reload and returns to review", async () => {
    const needs = { ...accepted, status: "needs_owner" as const, version: 3, publicReason: "Synthetic information needed" };
    await ready(needs); expect(element("owner-renewal-submit")).toBeNull();
    expect(host.querySelector('label[for="owner-renewal-reply-message"]')?.textContent).toBe("Your reply");
    await typeReply("Synthetic owner reply"); await click("owner-renewal-reply"); const input = pending[0].input;
    expect(input).toMatchObject({ id: needs.id, version: 3, message: "Synthetic owner reply" }); expect(Object.keys(input).sort()).toEqual(["id", "key", "message", "version"]);
    await fail("renewals.reply"); await remount(); await answer("renewals.mine", { request: needs });
    expect((element("owner-renewal-reply-message") as HTMLTextAreaElement).value).toBe(input.message);
    expect((element("owner-renewal-reply-message") as HTMLTextAreaElement).disabled).toBe(true);
    await click("owner-renewal-retry"); expect(pending[0].input).toEqual(input);
    await answer("renewals.reply", { ...needs, status: "review", version: 4 }); expect(element("owner-renewal-reply")).toBeNull();
  });
  it("never displays operator/internal notes from extra fields or raw errors", async () => {
    await ready({ ...accepted, publicReason: "Public synthetic reason", adminNotes: "ADMIN_INTERNAL_SECRET", ownerMessage: "UNREQUESTED_OWNER_MESSAGE", assigneeName: "PRIVATE_OPERATOR" } as any);
    expect(host.textContent).toContain("Public synthetic reason");
    expect(host.textContent).not.toMatch(/ADMIN_INTERNAL_SECRET|UNREQUESTED_OWNER_MESSAGE|PRIVATE_OPERATOR/);
    await click("owner-renewal-track"); await fail("renewals.mine"); expect(host.textContent).not.toContain("ADMIN_INTERNAL_SECRET");
  });
  it("account scope change drops reference/reason and refuses old mutation callback", async () => {
    await ready(); await click("owner-renewal-submit"); const old = pending.shift()!;
    props = { ...props, actorId: "owner-b", storeId: "store-b", storeName: "Synthetic store B" }; await render();
    await answer("renewals.mine", { request: null });
    await act(async () => old.succeed({ ...accepted, publicReason: "OLD_ACCOUNT_PRIVATE" })); await flush();
    expect(host.textContent).not.toContain(accepted.reference); expect(host.textContent).not.toContain("OLD_ACCOUNT_PRIVATE");
    // The public capability hook may refresh its account-independent cache on remount.
    if (pending[0]?.path === "renewals.enabled") await answer("renewals.enabled", true);
    await click("owner-renewal-submit"); expect(pending[0].input.key).not.toBe(old.input.key); await answer("renewals.submit", { ...accepted, reference: "XM-SYNTHETIC-B" });
    expect(host.textContent).toContain("XM-SYNTHETIC-B");
  });
  it("session event conceals existing private DOM synchronously and rejects callbacks", async () => {
    await ready(accepted); const privateNode = element("owner-renewal-reference")!;
    await click("owner-renewal-track"); const old = pending.shift()!;
    const { publishSessionChange } = await import("../client/src/lib/sessionEvents");
    await act(async () => { publishSessionChange(); expect(privateNode.closest('[hidden]')).not.toBeNull(); }); await flush();
    expect(element("owner-renewal-reference")).toBeNull();
    await act(async () => old.succeed({ request: { ...accepted, reference: "OLD_SESSION_PRIVATE" } })); await flush();
    expect(host.textContent).not.toContain("OLD_SESSION_PRIVATE"); expect(element("owner-whatsapp")).not.toBeNull();
  });
  it("paused identity removes owner subtree and its stale reply before any next scope", async () => {
    await ready({ ...accepted, status: "needs_owner", publicReason: "PRIVATE_OLD_REASON" }); await typeReply("PRIVATE_OLD_DRAFT");
    props = { ...props, actorId: undefined, storeId: undefined }; await render();
    expect(element("owner-renewal-panel")).toBeNull(); expect(host.textContent).not.toContain("PRIVATE_OLD_REASON");
    expect(host.querySelector("textarea")).toBeNull(); expect(element("owner-whatsapp")).not.toBeNull();
  });
  it("unsafe storage prevents sending a new key and keeps contact/verify", async () => {
    await ready(); vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("synthetic storage blocked"); });
    await click("owner-renewal-submit"); expect(calls.filter(call => call.path === "renewals.submit")).toHaveLength(0);
    expect(element("owner-renewal-feedback")?.textContent).toContain("Couldn't safely store"); expect(element("owner-whatsapp")).not.toBeNull();
    await click("subscription-verify"); expect(props.onVerify).toHaveBeenCalledTimes(1);
  });
  it("Arabic RTL renders public reason in auto bidi and labels the owner flow", async () => {
    localStorage.setItem("milon-workspace-locale", "ar"); await ready({ ...accepted, status: "closed", publicReason: "سبب اختباري عربي English" });
    expect(element("subscription-blocked")?.getAttribute("dir")).toBe("rtl"); expect(element("owner-renewal-panel")?.getAttribute("dir")).toBe("rtl");
    expect(element("owner-renewal-track")?.textContent).toBe("متابعة طلبي"); expect(element("owner-renewal-reason")?.querySelector("bdi")?.getAttribute("dir")).toBe("auto");
  });
  it("explicit server refusal is failed rather than accepted, with fresh read before any new command", async () => {
    await ready(); await click("owner-renewal-submit"); await fail("renewals.submit", "PRECONDITION_FAILED");
    expect(element("owner-renewal-feedback")?.textContent).toContain("The server did not accept");
    expect(element("owner-renewal-reference")).toBeNull(); expect(element("owner-renewal-retry")).toBeNull();
    expect(element("owner-renewal-submit")).toBeNull(); expect(host.textContent).not.toContain("ADMIN_INTERNAL_SECRET");
    await click("owner-renewal-track"); await answer("renewals.mine", { request: null });
    expect(element("owner-renewal-submit")).not.toBeNull(); expect(element("owner-whatsapp")).not.toBeNull();
  });
  it("session switch clears private pending reply even after owner panel is paused/unmounted", async () => {
    await ready({ ...accepted, status: "needs_owner", version: 2 });
    await typeReply("PRIVATE_PENDING_REPLY"); await click("owner-renewal-reply"); await fail("renewals.reply");
    expect(sessionStorage.getItem(sessionStorage.key(0)!)).toContain("PRIVATE_PENDING_REPLY");
    props = { ...props, actorId: undefined, storeId: undefined }; await render();
    const { publishSessionChange } = await import("../client/src/lib/sessionEvents");
    await act(async () => publishSessionChange()); await flush();
    expect(sessionStorage.length).toBe(0); expect(host.textContent).not.toContain("PRIVATE_PENDING_REPLY");
  });
  it("reload refuses a pending reply saved before another login's durable session nonce", async () => {
    await ready({ ...accepted, status: "needs_owner", version: 2 });
    await typeReply("PRIVATE_PREVIOUS_LOGIN_REPLY"); await click("owner-renewal-reply"); await fail("renewals.reply");
    localStorage.setItem("milon:session-change", "synthetic-new-login-nonce");
    await remount(); await answer("renewals.mine", { request: accepted });
    expect(element("owner-renewal-retry")).toBeNull(); expect(sessionStorage.length).toBe(0);
    expect(host.textContent).not.toContain("PRIVATE_PREVIOUS_LOGIN_REPLY");
  });
  it("same database-second expired period allows deliberate next request despite milliseconds", async () => {
    props.endDate = "2026-12-01T12:00:00.000Z";
    await ready({ ...accepted, status: "activated", endDate: "2026-12-01T12:00:00.999Z" });
    expect(element("owner-renewal-submit")?.textContent).toBe("Send a new request");
    expect(calls.filter(call => call.path === "renewals.submit")).toHaveLength(0);
  });
  it("denied retry cannot erase an original unconfirmed attempt or replace its key", async () => {
    await ready(); await click("owner-renewal-submit"); const key = pending[0].input.key; await fail("renewals.submit");
    await click("owner-renewal-retry"); expect(pending[0].input.key).toBe(key); await fail("renewals.submit", "PRECONDITION_FAILED");
    expect(element("owner-renewal-retry")).not.toBeNull(); expect(element("owner-renewal-submit")).toBeNull();
    await click("owner-renewal-retry"); expect(pending[0].input.key).toBe(key); await answer("renewals.submit", accepted);
    expect(element("owner-renewal-reference")?.textContent).toBe(accepted.reference);
  });
  it("an authorization-denied tracking read removes previous private reason and reference", async () => {
    await ready({ ...accepted, publicReason: "PRIVATE_PREVIOUS_REASON" });
    await click("owner-renewal-track"); await fail("renewals.mine", "NOT_FOUND");
    expect(element("owner-renewal-reference")).toBeNull(); expect(element("owner-renewal-reason")).toBeNull();
    expect(host.textContent).not.toContain("PRIVATE_PREVIOUS_REASON"); expect(element("owner-whatsapp")).not.toBeNull();
  });
});
