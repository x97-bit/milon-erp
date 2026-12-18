/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { observable } from "@trpc/server/observable";
import { TRPCClientError } from "@trpc/client";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trpc } from "@/lib/trpc";
import { StoreAccessBoundary, ProtectedRoute } from "@/components/ProtectedRoute";
import { publishSessionChange } from "@/lib/sessionEvents";
import { safeStoreReturnPath, takeStoreReturn } from "@/lib/sessionReturn";
import { isStoreAccessInterrupted, storeAccessLink, storeAccessTicket, installStoreAccessFetchGuard } from "@/lib/storeAccessGate";

vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn(), isPending: false }) }));
// The dedicated UI has its own tests. This marker exercises exactly its contract.
let blockedProps: any;
vi.mock("@/pages/SubscriptionBlocked", () => ({ default: (props: any) => {
  blockedProps = props;
  return h("section", { "data-blocked": props.status, "data-audience": props.audience, "data-origin": props.expiryOrigin }, "Confirmed blocked screen");
} }));

type Answer = {
  status: "active" | "expired" | "suspended" | "cancelled";
  reason: null; endDate: string | null; storeName: string;
  actorId: string; storeId: string; audience: "owner" | "employee" | "platform";
  expiryOrigin: "trial" | "paid" | "unknown";
};
const owner: Answer = { status: "active", reason: null, endDate: null, storeName: "Synthetic store", actorId: "owner-a", storeId: "store-a", audience: "owner", expiryOrigin: "unknown" };
const employee: Answer = { ...owner, actorId: "employee-a", audience: "employee" };
type Request = { path: string; succeed: (data: any) => void; fail: (code?: string, message?: string) => void };
let requests: Request[];
let calls: string[];
let root: Root;
let host: HTMLDivElement;
let queryClient: QueryClient;
let client: ReturnType<typeof trpc.createClient>;
let route: ReturnType<typeof memoryLocation>;
let mounts: number;
let network: ReturnType<typeof vi.fn>;
let draftInstances: number;
let draftEffects: number;
let portalFixture: boolean;
let visibility: "visible" | "hidden";
const subscriptionKey = getQueryKey(trpc.users.checkSubscription, undefined, "query");
const permissionsKey = getQueryKey(trpc.permissions.get, undefined, "query");
function Drafts() {
  const [instance] = useState(() => ++draftInstances);
  const [cart, setCart] = useState(0);
  const [hr, setHR] = useState("");
  useEffect(() => { draftEffects += 1; return () => { draftEffects -= 1; }; }, []);
  return h("section", { "data-draft-instance": instance },
    h("button", { "data-add-cart": true, onClick: () => setCart(value => value + 1) }, "Add cart item"),
    h("button", { "data-edit-hr": true, onClick: () => setHR("Unsaved HR draft") }, "Edit HR draft"),
    h("output", { "data-cart": true }, String(cart)), h("output", { "data-hr-draft": true }, hr),
    portalFixture ? createPortal(h("div", { "data-private-portal": true, role: "dialog" }, "Private dialog"), document.body) : null);
}
function Chrome() {
  useEffect(() => { mounts += 1; }, []);
  return h("div", { "data-chrome": true }, h("div", { "data-notifications": true }), h(ProtectedRoute, { requiredPermission: "sales" }, h("div", { "data-protected-data": true }, "sales", h(Drafts))));
}
async function flush() {
  await act(async () => { for (let index = 0; index < 8; index += 1) await Promise.resolve(); });
  await act(async () => { await vi.dynamicImportSettled(); });
}
async function mount() {
  await act(async () => root.render(h(trpc.Provider, { client, queryClient }, h(QueryClientProvider, { client: queryClient },
    h(Router, { hook: route.hook, searchHook: route.searchHook }, h(StoreAccessBoundary, null, h(Chrome)))))));
  await flush();
}
function next(path = "users.checkSubscription") {
  const request = requests.shift();
  expect(request?.path).toBe(path);
  return request!;
}
async function answer(data: any, path = "users.checkSubscription") { await act(async () => next(path).succeed(data)); await flush(); }
async function failure(code = "INTERNAL_SERVER_ERROR", message?: string) { await act(async () => next().fail(code, message)); await flush(); }
function closed() { expect(host.querySelector("[data-chrome], [data-notifications], [data-protected-data]")).toBeNull(); }
async function switchSession() { await act(async () => publishSessionChange()); await flush(); }
async function focus() { await act(async () => { vi.advanceTimersByTime(1_001); window.dispatchEvent(new Event("focus")); }); await flush(); }
async function editDrafts() {
  await act(async () => { (host.querySelector("[data-add-cart]") as HTMLButtonElement).click(); (host.querySelector("[data-edit-hr]") as HTMLButtonElement).click(); });
}
function intactDrafts(instance: Element | null) {
  expect(host.querySelector("[data-draft-instance]")).toBe(instance);
  expect(host.querySelector("[data-cart]")?.textContent).toBe("1");
  expect(host.querySelector("[data-hr-draft]")?.textContent).toBe("Unsaved HR draft");
}

beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
  sessionStorage.clear(); localStorage.clear(); blockedProps = undefined;
  history.replaceState(null, "", "/sales?range=today#receipt");
  route = memoryLocation({ path: "/sales?range=today#receipt", record: true });
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  network = vi.fn(() => { throw new Error("Network forbidden in guard fixtures"); }); vi.stubGlobal("fetch", network);
  requests = []; calls = []; mounts = 0; draftInstances = 0; draftEffects = 0; portalFixture = false;
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  client = trpc.createClient({ links: [storeAccessLink, () => ({ op }) => observable(observer => {
    calls.push(op.path);
    if (!["users.checkSubscription", "permissions.get", "synthetic.read", "synthetic.write"].includes(op.path)) throw new Error(`Unexpected mock procedure ${op.path}`);
    requests.push({ path: op.path, succeed(data) { observer.next({ result: { data } }); observer.complete(); }, fail(code = "INTERNAL_SERVER_ERROR", message?: string) {
      observer.error(TRPCClientError.from({ error: { code: code === "UNAUTHORIZED" ? -32001 : code === "NOT_FOUND" ? -32004 : -32603,
        message: message ?? (code === "NOT_FOUND" ? "يجب تسجيل الدخول أولاً" : "Synthetic failure"), data: { code } } }));
    } });
    return () => {};
  })] });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); queryClient.clear(); expect(network).not.toHaveBeenCalled(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Batch 1 live store guard", () => {
  it("hides private data offline, drops business cache and retains drafts only after live confirmation", async () => {
    await mount(); await answer(owner); await editDrafts();
    const instance = host.querySelector("[data-draft-instance]");
    queryClient.setQueryData(["balance"], 12345);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event("offline")); });
    closed(); expect(host.querySelector("[data-connection-lost]")).not.toBeNull();
    expect(queryClient.getQueryData(["balance"])).toBeUndefined();
    expect(() => storeAccessTicket("sales.create")).toThrow();
    await focus(); closed(); expect(calls).toHaveLength(1);
    online.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event("online")); window.dispatchEvent(new Event("focus")); });
    closed(); expect(host.querySelector("[data-connection-lost]")).toBeNull();
    await answer(owner); intactDrafts(instance);
    expect(calls).toEqual(["users.checkSubscription", "users.checkSubscription"]);
  });
  it("ignores pre-outage answers and rechecks employee rights before showing any sales data", async () => {
    await mount(); await answer(employee); await answer({ salesView: true }, "permissions.get"); await editDrafts();
    await focus(); const old = next();
    await act(async () => { window.dispatchEvent(new Event("offline")); }); closed();
    await act(async () => { window.dispatchEvent(new Event("online")); old.succeed(owner); }); closed();
    await answer(employee); closed();
    await answer({ salesView: false }, "permissions.get");
    expect(host.querySelector("[data-protected-data], [data-cart]")).toBeNull();
    expect(calls).not.toContain("synthetic.write");
  });
  it("closes on same-origin read transport failure, not application errors or a cancelled fetch", async () => {
    await mount(); await answer(owner);
    const stub = vi.fn().mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockRejectedValueOnce(new DOMException("cancel", "AbortError"))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", stub);
    const restore = installStoreAccessFetchGuard();
    try {
      await fetch("/api/trpc/sales.list");
      await expect(fetch("/api/trpc/sales.list")).rejects.toThrow("cancel");
      expect(host.querySelector("[data-chrome]")).not.toBeNull();
      await act(async () => { await expect(fetch("/api/trpc/sales.list")).rejects.toSatisfy(isStoreAccessInterrupted); });
      closed(); expect(host.querySelector("[data-connection-lost]")).not.toBeNull();
      await act(async () => { (host.querySelector("[data-connection-lost] button") as HTMLButtonElement).click(); });
      closed(); await answer(owner); expect(host.querySelector("[data-chrome]")).not.toBeNull();
      expect(stub).toHaveBeenCalledTimes(3);
    } finally { restore(); }
  });
  it("hides external private modal portals through Activity rather than leaving them above the pending screen", async () => {
    portalFixture = true; await mount(); await answer(owner); await editDrafts();
    const modal = document.querySelector("[data-private-portal]") as HTMLDivElement;
    expect(modal.style.display).not.toBe("none"); await focus(); closed();
    expect(modal.style.display).toBe("none"); expect(modal.hidden).toBe(true); expect(modal.inert).toBe(true);
    expect(modal.getAttribute("aria-hidden")).toBe("true"); expect(draftEffects).toBe(0);
    await answer(owner); expect(modal.style.display).not.toBe("none"); expect(host.querySelector("[data-cart]")?.textContent).toBe("1");
    expect(modal.hidden).toBe(false); expect(modal.inert).not.toBe(true);
    await focus(); await failure(); closed(); expect(document.querySelector("[data-private-portal]")).toBeNull();
  });
  it("keeps synthetic sales cart and HR draft state on same-account focus checks, with no attached private DOM or effects while uncertain", async () => {
    await mount(); await answer(owner); await editDrafts();
    const instance = host.querySelector("[data-draft-instance]");
    expect(draftInstances).toBe(1); expect(draftEffects).toBe(1);
    await focus(); closed();
    expect(document.querySelector("[data-chrome], [data-protected-data], [data-draft-instance]")).toBeNull();
    expect(instance?.isConnected).toBe(false); expect(draftEffects).toBe(0);
    await answer(owner); intactDrafts(instance); expect(draftInstances).toBe(1); expect(draftEffects).toBe(1);
    expect(sessionStorage.getItem("draft")).toBeNull(); expect(calls).toEqual(["users.checkSubscription", "users.checkSubscription"]);
  });
  it("keeps same-account drafts through hidden/visible checks but leaves private effects and DOM paused while hidden", async () => {
    await mount(); await answer(owner); await editDrafts(); const instance = host.querySelector("[data-draft-instance]");
    await act(async () => { visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")); });
    closed(); expect(instance?.isConnected).toBe(false); expect(draftEffects).toBe(0);
    await act(async () => vi.advanceTimersByTime(2_000)); expect(calls).toHaveLength(1);
    await act(async () => { visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("focus")); }); await flush();
    closed(); expect(calls).toHaveLength(2); await answer(owner); intactDrafts(instance); expect(draftInstances).toBe(1);
  });
  it("keeps a same-employee draft only after fresh permission verification also succeeds", async () => {
    await mount(); await answer(employee); await answer({ salesView: true }, "permissions.get"); await editDrafts();
    const instance = host.querySelector("[data-draft-instance]"); await focus(); await answer(employee); closed();
    expect(instance?.isConnected).toBe(false); expect(draftEffects).toBe(0);
    await answer({ salesView: true }, "permissions.get"); intactDrafts(instance); expect(draftInstances).toBe(1);
  });
  it.each([
    { actorId: "owner-b" }, { storeId: "store-b" }, { actorId: "platform-a", audience: "platform" },
  ])("discards obsolete draft forms on a silent server identity change: %j", async change => {
    await mount(); await answer(owner); await editDrafts(); const old = host.querySelector("[data-draft-instance]");
    await focus(); closed(); await answer({ ...owner, ...change });
    expect(host.querySelector("[data-draft-instance]")).not.toBe(old); expect(old?.isConnected).toBe(false);
    if (change.audience === "platform") { closed(); expect(route.history?.at(-1)).toBe("/super-admin"); }
    else { expect(host.querySelector("[data-cart]")?.textContent).toBe("0"); expect(host.querySelector("[data-hr-draft]")?.textContent).toBe(""); }
  });
  it("discards an owner draft when the server switches to employee, even in the same store", async () => {
    await mount(); await answer(owner); await editDrafts(); const old = host.querySelector("[data-draft-instance]");
    await focus(); await answer({ ...owner, audience: "employee" }); closed();
    await answer({ salesView: true }, "permissions.get");
    expect(host.querySelector("[data-draft-instance]")).not.toBe(old); expect(host.querySelector("[data-cart]")?.textContent).toBe("0");
  });
  it("an explicit session change hard-discards drafts even if the next verified account is the same", async () => {
    await mount(); await answer(owner); await editDrafts(); const old = host.querySelector("[data-draft-instance]");
    await switchSession(); closed(); expect(draftEffects).toBe(0); await answer(owner);
    expect(host.querySelector("[data-draft-instance]")).not.toBe(old); expect(host.querySelector("[data-cart]")?.textContent).toBe("0");
  });
  it.each(["network", "expiry", "timeout"])("a confirmed %s failure discards the retained tree instead of reviving drafts", async kind => {
    await mount(); await answer(owner); await editDrafts(); const old = host.querySelector("[data-draft-instance]"); await focus(); closed();
    if (kind === "network") await failure();
    else if (kind === "expiry") await answer({ ...owner, status: "expired" });
    else { await act(async () => vi.advanceTimersByTime(15_000)); await flush(); next(); }
    closed(); expect(draftEffects).toBe(0);
    if (kind === "expiry") { await act(async () => { void blockedProps.onVerify(); }); await flush(); }
    else { await act(async () => host.querySelector("button")!.click()); await flush(); }
    await answer(owner); expect(host.querySelector("[data-draft-instance]")).not.toBe(old); expect(host.querySelector("[data-cart]")?.textContent).toBe("0");
  });
  it("keeps the active deadline armed through an unresolved routine check and rejects its late success", async () => {
    await mount(); await answer({ ...owner, endDate: new Date(Date.now() + 5_000).toISOString() }); await editDrafts();
    const old = host.querySelector("[data-draft-instance]"); await focus(); const overdue = next(); closed();
    await act(async () => vi.advanceTimersByTime(3_999)); await flush(); closed(); expect(calls).toHaveLength(3);
    await act(async () => overdue.succeed({ ...owner, endDate: new Date(Date.now() + 60_000).toISOString() })); await flush(); closed();
    await answer({ ...owner, endDate: new Date(Date.now() + 60_000).toISOString() });
    expect(host.querySelector("[data-draft-instance]")).not.toBe(old); expect(host.querySelector("[data-cart]")?.textContent).toBe("0");
  });
  it("the old active deadline cannot be extended while new employee permissions are unresolved", async () => {
    const expiring = { ...employee, endDate: new Date(Date.now() + 5_000).toISOString() };
    await mount(); await answer(expiring); await answer({ salesView: true }, "permissions.get"); await editDrafts();
    const old = host.querySelector("[data-draft-instance]"); await focus(); await answer({ ...employee, endDate: new Date(Date.now() + 60_000).toISOString() });
    const pendingPermission = next("permissions.get"); closed(); await act(async () => vi.advanceTimersByTime(3_999)); await flush(); closed();
    await act(async () => pendingPermission.succeed({ salesView: true })); await flush(); closed();
    await answer(employee); await answer({ salesView: true }, "permissions.get");
    expect(host.querySelector("[data-draft-instance]")).not.toBe(old); expect(host.querySelector("[data-cart]")?.textContent).toBe("0");
  });
  it("blocks reads and writes during uncertainty and rejects already-in-flight results across the check without replay", async () => {
    await mount(); await answer(owner);
    const rpc = client as any;
    const success = vi.fn(); const errors = vi.fn();
    const read = queryClient.fetchQuery({ queryKey: [["synthetic", "read"]], queryFn: () => rpc.synthetic.read.query() }).then(success, errors);
    const write = rpc.synthetic.write.mutate({}).then(success, errors);
    const lateRead = next("synthetic.read"); const lateWrite = next("synthetic.write");
    await focus(); closed();
    await expect(rpc.synthetic.read.query()).rejects.toSatisfy(isStoreAccessInterrupted);
    await expect(rpc.synthetic.write.mutate({})).rejects.toSatisfy(isStoreAccessInterrupted);
    expect(calls.filter(path => path.startsWith("synthetic"))).toHaveLength(2);
    await answer(owner);
    await act(async () => { lateRead.succeed({ secret: "old" }); lateWrite.succeed({ saved: true }); await Promise.all([read, write]); }); await flush();
    expect(success).not.toHaveBeenCalled(); expect(errors).toHaveBeenCalledTimes(2);
    expect(queryClient.getQueryData([["synthetic", "read"]])).toBeUndefined();
    expect(calls.filter(path => path.startsWith("synthetic"))).toHaveLength(2);
  });
  it("interlocks native API writes and late decoded responses, not just React query effects", async () => {
    await mount(); await answer(owner);
    const response = new Response(JSON.stringify({ saved: true }), { headers: { "content-type": "application/json" } });
    const native = vi.fn().mockResolvedValue(response); vi.stubGlobal("fetch", native);
    const restore = installStoreAccessFetchGuard();
    try {
      const result = await fetch("/api/upload-image", { method: "POST" });
      const ticket = storeAccessTicket("synthetic.write");
      await focus(); await expect(fetch("/api/upload-image", { method: "POST" })).rejects.toSatisfy(isStoreAccessInterrupted);
      expect(native).toHaveBeenCalledTimes(1); await answer(owner);
      expect(ticket).toThrow("Store access verification interrupted"); await expect(result.json()).rejects.toSatisfy(isStoreAccessInterrupted);
    } finally { restore(); }
  });
  it("never replays a native 419 write attempt across an intervening successful recheck", async () => {
    await mount(); await answer(owner);
    const native = vi.fn().mockResolvedValue(new Response("", { status: 419 })); vi.stubGlobal("fetch", native);
    const restore = installStoreAccessFetchGuard();
    try {
      const options = { method: "POST", body: "synthetic-upload" };
      expect((await fetch("/api/upload-image", options)).status).toBe(419);
      await focus(); await answer(owner);
      await expect(fetch("/api/upload-image", options)).rejects.toSatisfy(isStoreAccessInterrupted);
      expect(native).toHaveBeenCalledTimes(1);
    } finally { restore(); }
  });
  it("an initially hidden tab does not mount or read until a visible live check", async () => {
    visibility = "hidden"; await mount(); closed(); expect(calls).toEqual([]); expect(draftInstances).toBe(0);
    await act(async () => { visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")); }); await flush();
    closed(); await answer(owner); expect(host.querySelector("[data-draft-instance]")).not.toBeNull();
  });
  it("cold-start FORBIDDEN + STORE_DISABLED renders neutral denied guidance with locale and no grants or expiry inference", async () => {
    localStorage.setItem("milon-workspace-locale", "en"); await mount(); await failure("FORBIDDEN", "STORE_DISABLED"); closed();
    const disabled = host.querySelector('[data-testid="store-access-disabled"]');
    expect(disabled?.getAttribute("lang")).toBe("en"); expect(host.textContent).toContain("Store access is disabled");
    expect(host.textContent).not.toMatch(/expir|renew|trial/i); expect(blockedProps).toBeUndefined(); expect(draftInstances).toBe(0);
    expect(calls).toEqual(["users.checkSubscription"]); expect(queryClient.getQueryData(subscriptionKey)).toBeUndefined();
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("another account"))!.click());
    expect(route.history?.at(-1)).toBe("/login?switchAccount=1");
  });
  it("previously blocked -> disabled removes old renewal support, without permissions or business reads", async () => {
    await mount(); await answer({ ...owner, status: "expired", expiryOrigin: "paid" });
    const verify = blockedProps.onVerify; let result!: Promise<string>; await act(async () => { result = verify(); }); await flush();
    await failure("FORBIDDEN", "STORE_DISABLED"); expect(await result).toBe("error"); closed();
    expect(host.querySelector("[data-blocked]")).toBeNull(); expect(host.querySelector('[data-testid="store-access-disabled"]')).not.toBeNull();
    expect(host.textContent).not.toContain("Confirmed blocked screen"); expect(calls).toEqual(["users.checkSubscription", "users.checkSubscription"]);
  });
  it("active -> disabled discards drafts and retry requires a new authoritative answer", async () => {
    await mount(); await answer(owner); await editDrafts(); const old = host.querySelector("[data-draft-instance]"); await focus(); await failure("FORBIDDEN", "STORE_DISABLED");
    closed(); expect(host.querySelector('[data-testid="store-access-disabled"]')).not.toBeNull();
    await act(async () => host.querySelector('[data-testid="store-access-disabled"] button')!.dispatchEvent(new MouseEvent("click", { bubbles: true }))); await flush(); closed();
    await answer(owner); expect(host.querySelector("[data-draft-instance]")).not.toBe(old); expect(host.querySelector("[data-cart]")?.textContent).toBe("0");
  });
  it.each([["FORBIDDEN", "Synthetic failure"], ["INTERNAL_SERVER_ERROR", "STORE_DISABLED"]])("only exact authoritative disabled denials match: %s / %s", async (code, message) => {
    await mount(); await failure(code, message); closed(); expect(host.querySelector('[data-testid="store-access-disabled"]')).toBeNull();
    expect(host.textContent).toContain("تعذر التحقق من الاشتراك");
  });
  it("a strict disabled denial during employee permission verification has no expired support or private mounts", async () => {
    await mount(); await answer(employee); await act(async () => next("permissions.get").fail("FORBIDDEN", "STORE_DISABLED")); await flush();
    closed(); expect(host.querySelector('[data-testid="store-access-disabled"]')).not.toBeNull(); expect(draftInstances).toBe(0);
  });
  it("ignores forged storage and old active cache; no chrome mounts until a live active response", async () => {
    sessionStorage.setItem("authRole", "admin"); sessionStorage.setItem("authOpenId", "fake-admin"); sessionStorage.setItem("isAuthenticated", "true");
    queryClient.setQueryData(subscriptionKey, owner); queryClient.setQueryData(["old-private-data"], { secret: true });
    await mount(); closed(); expect(mounts).toBe(0); expect(calls).toEqual(["users.checkSubscription"]);
    await answer(owner); expect(host.querySelector("[data-protected-data]")).not.toBeNull();
    expect(sessionStorage.getItem("authRole")).toBe("store_admin"); expect(queryClient.getQueryData(["old-private-data"])).toBeUndefined();
  });
  it.each(["trial", "paid", "unknown"] as const)("new device receives confirmed %s expiry without protected mounts", async expiryOrigin => {
    await mount(); await answer({ ...owner, status: "expired", expiryOrigin }); closed();
    expect(host.querySelector("[data-blocked]")?.getAttribute("data-origin")).toBe(expiryOrigin);
    expect(route.history).toEqual(["/sales?range=today#receipt"]); expect(calls).toEqual(["users.checkSubscription"]);
  });
  it.each(["suspended", "cancelled"] as const)("employee %s state does not request closed-store permissions", async status => {
    await mount(); await answer({ ...employee, status }); closed(); expect(blockedProps.audience).toBe("employee"); expect(calls).toEqual(["users.checkSubscription"]);
  });
  it("network error is independent of expiry, never opens old active cache and retries once", async () => {
    queryClient.setQueryData(subscriptionKey, owner); await mount(); await failure(); closed(); expect(blockedProps).toBeUndefined();
    expect(host.textContent).toContain("تعذر التحقق من الاشتراك"); expect(calls).toHaveLength(1);
    await act(async () => host.querySelector("button")!.click()); await flush(); expect(calls).toHaveLength(2); closed();
    await answer(owner); expect(host.querySelector("[data-protected-data]")).not.toBeNull();
  });
  it("manual renewal check bypasses cache, dedupes calls and retains confirmed support on error", async () => {
    await mount(); await answer({ ...owner, status: "expired" }); const verify = blockedProps.onVerify;
    queryClient.setQueryData(subscriptionKey, owner);
    let first!: Promise<string>; let second!: Promise<string>;
    await act(async () => { first = verify(); second = verify(); }); await flush();
    expect(first).toBe(second); expect(calls).toHaveLength(2); closed();
    await failure(); expect(await first).toBe("error"); expect(host.querySelector("[data-blocked]")).not.toBeNull();
    let renewed!: Promise<string>; await act(async () => { renewed = blockedProps.onVerify(); }); await flush();
    await answer(owner); expect(await renewed).toBe("active"); expect(host.querySelector("[data-protected-data]")).not.toBeNull();
    expect(queryClient.getQueryData(subscriptionKey)).toMatchObject({ actorId: "owner-a", status: "active" }); expect(route.history).toEqual(["/sales?range=today#receipt"]);
  });
  it("employee activation requires new permissions and routes a now-forbidden destination to home", async () => {
    await mount(); await answer({ ...employee, status: "expired" }); queryClient.setQueryData(permissionsKey, { salesView: true });
    await act(async () => { void blockedProps.onVerify(); }); await flush(); await answer(employee); closed();
    expect(requests[0]?.path).toBe("permissions.get"); await answer({ salesView: false }, "permissions.get");
    expect(host.querySelector("[data-protected-data]")).toBeNull(); expect(route.history?.at(-1)).toBe("/dashboard");
    expect(queryClient.getQueryData(permissionsKey)).toEqual({ salesView: false });
  });
  it("does not mount employee chrome before fresh permissions complete or on permission failure", async () => {
    await mount(); await answer(employee); closed(); expect(mounts).toBe(0);
    await act(async () => next("permissions.get").fail()); await flush(); closed(); expect(host.textContent).toContain("تعذر التحقق من صلاحياتك");
  });
  it("session expiry asks login and retains a safe requested route, not arbitrary external next", async () => {
    await mount(); await failure("NOT_FOUND"); closed(); expect(route.history?.at(-1)).toBe("/login");
    expect(takeStoreReturn()).toBe("/sales?range=today#receipt");
    for (const path of ["https://evil.example", "//evil.example", "/\\evil.example", "/super-admin", "/login", "/attendance/enroll/token", "/sales/../login"]) expect(safeStoreReturnPath(path)).toBeNull();
  });
  it("session switch locks immediately and rejects an old late response without cache pollution", async () => {
    await mount(); const old = next(); await switchSession(); const current = next();
    await act(async () => old.succeed(owner)); await flush(); closed(); expect(queryClient.getQueryData(subscriptionKey)).toBeUndefined();
    await act(async () => current.succeed({ ...owner, actorId: "owner-b", storeId: "store-b", status: "expired" })); await flush(); closed();
    expect(queryClient.getQueryData(subscriptionKey)).toMatchObject({ actorId: "owner-b", storeId: "store-b" });
  });
  it("an active open app locks at its deadline without navigation or polling", async () => {
    await mount(); await answer({ ...owner, endDate: new Date(Date.now() + 60_000).toISOString() });
    expect(host.querySelector("[data-chrome]")).not.toBeNull(); await act(async () => vi.advanceTimersByTime(60_000)); await flush(); closed();
    expect(calls).toHaveLength(2); await answer({ ...owner, status: "expired" }); closed();
    await act(async () => vi.advanceTimersByTime(600_000)); expect(calls).toHaveLength(2); expect(route.history).toEqual(["/sales?range=today#receipt"]);
  });
  it("clock skew cannot create a zero-delay recheck loop or pretend confirmed expiry", async () => {
    await mount(); await answer({ ...owner, endDate: new Date(Date.now() - 1).toISOString() }); closed();
    expect(blockedProps).toBeUndefined(); await act(async () => vi.advanceTimersByTime(600_000)); expect(calls).toHaveLength(1);
  });
  it("hidden tabs lock and stop reads; returning visible performs one fresh check", async () => {
    await mount(); await answer({ ...owner, endDate: new Date(Date.now() + 60_000).toISOString() });
    await act(async () => { visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")); }); closed();
    await act(async () => vi.advanceTimersByTime(120_000)); expect(calls).toHaveLength(1);
    await act(async () => { visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("focus")); }); await flush();
    expect(calls).toHaveLength(2); await answer({ ...owner, status: "expired" }); closed();
  });
  it("cache refetch failure after active closes access even when React Query retains active data", async () => {
    await mount(); await answer(owner); expect(host.querySelector("[data-chrome]")).not.toBeNull();
    await act(async () => { await queryClient.fetchQuery({ queryKey: subscriptionKey, staleTime: 0, retry: false, queryFn: async () => { throw new Error("Offline"); } }).catch(() => {}); }); await flush();
    expect(queryClient.getQueryData(subscriptionKey)).toMatchObject({ status: "active" }); closed(); expect(blockedProps).toBeUndefined();
  });
  it("deadline recheck network failure closes work without mislabeling it as expired", async () => {
    await mount(); await answer({ ...owner, endDate: new Date(Date.now() + 60_000).toISOString() });
    await act(async () => vi.advanceTimersByTime(60_000)); await flush(); await failure();
    closed(); expect(host.textContent).toContain("تعذر التحقق من الاشتراك"); expect(blockedProps).toBeUndefined();
  });
  it("manual verification timeout settles as error and retains the confirmed support screen", async () => {
    await mount(); await answer({ ...owner, status: "expired" });
    let result!: Promise<string>; await act(async () => { result = blockedProps.onVerify(); }); await flush();
    const late = next(); await act(async () => vi.advanceTimersByTime(15_000)); await flush();
    expect(await result).toBe("error"); closed(); expect(host.querySelector("[data-blocked]")).not.toBeNull();
    await act(async () => late.succeed(owner)); await flush(); closed();
  });
  it("silent cookie identity change clears prior-store data before mounting the next account", async () => {
    await mount(); await answer(owner); queryClient.setQueryData(["private-store-a"], { value: "old" });
    await act(async () => { vi.advanceTimersByTime(1_001); window.dispatchEvent(new Event("focus")); }); await flush(); closed();
    await answer({ ...owner, actorId: "owner-b", storeId: "store-b" });
    expect(queryClient.getQueryData(["private-store-a"])).toBeUndefined();
    expect(queryClient.getQueryData(subscriptionKey)).toMatchObject({ actorId: "owner-b", storeId: "store-b" });
  });
  it("a switched blocked owner cannot keep old owner support when the new employee verification fails", async () => {
    await mount(); await answer({ ...owner, status: "expired" });
    await act(async () => { vi.advanceTimersByTime(1_001); window.dispatchEvent(new Event("focus")); }); await flush();
    await answer(employee); await act(async () => next("permissions.get").fail()); await flush();
    closed(); expect(host.querySelector("[data-blocked]")).toBeNull(); expect(host.textContent).toContain("تعذر التحقق من صلاحياتك");
  });
  it("platform access remains separate regardless of login name or storage role", async () => {
    await mount(); await answer({ ...owner, audience: "platform", actorId: "platform-a" }); closed(); expect(route.history?.at(-1)).toBe("/super-admin");
  });
  it("a timed-out check remains closed and a later response cannot open it", async () => {
    await mount(); const stale = next(); await act(async () => vi.advanceTimersByTime(15_000)); await flush(); closed();
    await act(async () => stale.succeed(owner)); await flush(); closed(); expect(queryClient.getQueryData(subscriptionKey)).toBeUndefined();
  });
});
