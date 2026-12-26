/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observable } from "@trpc/server/observable";
import { createTRPCClient } from "@trpc/client";
import type { AppRouter } from "./routers";
import { businessSessionLink } from "../client/src/lib/businessSessionLink";
import { publishSessionChange } from "../client/src/lib/sessionEvents";
import { cancelAndClearSessionQueryCache, clearClientSession, resetSessionQueriesForIdentityHandoff } from "../client/src/lib/sessionQueryCache";
import { BUSINESS_EFFECT_STORAGE_KEY, createBrowserBusinessEffectEnvironment, type BusinessEffectNotice } from "../client/src/lib/businessEffectChannel";
import { installBusinessQueryFreshness } from "../client/src/lib/businessQueryFreshness";

const key = [["inventory", "listAvailable"], { type: "query" }];
const cleanups: (() => void)[] = [], clients: QueryClient[] = [];
beforeEach(() => {
  vi.useFakeTimers(); sessionStorage.clear(); localStorage.clear();
  sessionStorage.setItem("authOpenId", "synthetic-user"); sessionStorage.setItem("currentStoreId", "synthetic-store");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await act(async () => { cleanups.splice(0).reverse().forEach(fn => fn()); });
  clients.splice(0).forEach(c => c.clear()); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); localStorage.clear();
});
function client() {
  const c = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000, retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } }); clients.push(c); return c;
}
function notice(paths = ["sales.create"]): BusinessEffectNotice { return { version: 1, nonce: "synthetic-nonce", store: "synthetic-store", paths }; }

class FakeChannel extends EventTarget {
  static instances: FakeChannel[] = [];
  constructor(readonly name: string) { super(); FakeChannel.instances.push(this); }
  sent: unknown[] = [];
  postMessage(value: unknown) { this.sent.push(value); }
  close = vi.fn();
}

describe("XM-14-01 local same-origin effect transport", () => {
  it("uses bounded validated messages and disposes all channel listeners", () => {
    vi.stubGlobal("BroadcastChannel", FakeChannel); FakeChannel.instances = [];
    const env = createBrowserBusinessEffectEnvironment(() => true)!; const receive = vi.fn(), channel = FakeChannel.instances[0];
    env.subscribe(receive); const data = notice(); env.publish(data); expect(channel.sent).toEqual([data]);
    channel.dispatchEvent(new MessageEvent("message", { data })); expect(receive).toHaveBeenCalledOnce();
    channel.dispatchEvent(new MessageEvent("message", { data: { ...data, paths: ["sales.create", 1] } })); expect(receive).toHaveBeenCalledOnce();
    env.dispose(); channel.dispatchEvent(new MessageEvent("message", { data })); expect(receive).toHaveBeenCalledOnce(); expect(channel.close).toHaveBeenCalledOnce();
  });
  it("falls back to transient storage hints when the channel is absent, without session identity or financial fields", () => {
    vi.stubGlobal("BroadcastChannel", undefined); const set = vi.spyOn(Storage.prototype, "setItem"); const env = createBrowserBusinessEffectEnvironment(() => true)!; cleanups.push(env.dispose);
    const receive = vi.fn(); env.subscribe(receive); env.publish(notice());
    const written = set.mock.calls.find(([k]) => k === BUSINESS_EFFECT_STORAGE_KEY)!; expect(written).toBeDefined(); expect(JSON.parse(written[1])).toEqual(notice()); expect(localStorage.getItem(BUSINESS_EFFECT_STORAGE_KEY)).toBeNull();
    window.dispatchEvent(new StorageEvent("storage", { key: BUSINESS_EFFECT_STORAGE_KEY, newValue: written[1] })); expect(receive).toHaveBeenCalledOnce();
    window.dispatchEvent(new StorageEvent("storage", { key: BUSINESS_EFFECT_STORAGE_KEY, newValue: "invalid-json" }));
    window.dispatchEvent(new StorageEvent("storage", { key: BUSINESS_EFFECT_STORAGE_KEY, newValue: "x".repeat(12001) }));
    window.dispatchEvent(new StorageEvent("storage", { key: "another-key", newValue: written[1] })); expect(receive).toHaveBeenCalledOnce();
  });
  it("falls back after postMessage throws without affecting the caller's committed result", () => {
    class BrokenChannel extends FakeChannel { postMessage() { throw Error("blocked"); } }
    vi.stubGlobal("BroadcastChannel", BrokenChannel); const set = vi.spyOn(Storage.prototype, "setItem"); const env = createBrowserBusinessEffectEnvironment(() => true)!; cleanups.push(env.dispose);
    expect(() => env.publish(notice())).not.toThrow(); expect(set.mock.calls.some(([k]) => k === BUSINESS_EFFECT_STORAGE_KEY)).toBe(true);
  });
  it("denies freshness scope when storage is unavailable and preserves server authority", () => {
    vi.stubGlobal("BroadcastChannel", undefined); const env = createBrowserBusinessEffectEnvironment(() => true)!; cleanups.push(env.dispose);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw Error("blocked storage"); }); expect(env.scope()).toBeNull();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("blocked storage"); }); expect(() => env.publish(notice())).not.toThrow();
  });
});

describe("XM-14-01 post-decode stale-query protection", () => {
  function delayed(path = "users.me") {
    let deliver!: (data: unknown) => void, fail!: (error: Error) => void;
    const calls = vi.fn();
    const c = createTRPCClient<AppRouter>({ links: [businessSessionLink, () => ({ op }) => observable(observer => {
      calls(op.path); deliver = data => { observer.next({ result: { data } }); observer.complete(); }; fail = error => observer.error(error); return () => {};
    })] });
    return { request: () => (c as any)[path.split(".")[0]][path.split(".")[1]].query(), deliver: (data: unknown) => deliver(data), fail: (e: Error) => fail(e), calls };
  }
  it.each(["users.me", "users.checkSubscription", "inventory.listAvailable"])("rejects a decoded old response for %s after local identity switches", async path => {
    const h = delayed(path); const request = h.request(); const rejection = expect(request).rejects.toThrow("Session changed");
    sessionStorage.setItem("authOpenId", "new-user"); h.deliver({ private: "old-user" }); await rejection; expect(h.calls).toHaveBeenCalledOnce();
  });
  it("rejects a decoded prior-store result even without a session-change event", async () => {
    const h = delayed(); const request = h.request(); const rejection = expect(request).rejects.toThrow("Session changed");
    sessionStorage.setItem("currentStoreId", "new-store"); h.deliver({ private: "old-store" }); await rejection;
  });
  it("rejects an old error after a cross-tab cookie revision instead of logging out the new session", async () => {
    const h = delayed(); const request = h.request(); const rejection = expect(request).rejects.toThrow("Session changed");
    publishSessionChange(); h.fail(Error("UNAUTHORIZED old response")); await rejection;
  });
  it("accepts the same-session decoded result exactly once", async () => {
    const h = delayed(); const request = h.request(); h.deliver({ allowed: true }); await expect(request).resolves.toEqual({ allowed: true }); expect(h.calls).toHaveBeenCalledOnce();
  });
});

describe("XM-14-01 cancellation and query-backed draft preservation", () => {
  it("does not clear new-session caches after old-session cancellation finishes", async () => {
    const c = client(); let resolve!: () => void; vi.spyOn(c, "cancelQueries").mockImplementation(() => new Promise(done => { resolve = done; }));
    const pending = cancelAndClearSessionQueryCache(c); publishSessionChange(); c.setQueryData(key, { owner: "new-session" }); resolve(); await pending;
    expect(c.getQueryData(key)).toEqual({ owner: "new-session" });
  });
  it("cancels then clears both caches on stable logout without changing draft storage", async () => {
    const c = client(); c.setQueryData(key, {}); const m = c.getMutationCache().build(c, { mutationFn: async () => true }); await m.execute(undefined);
    localStorage.setItem("sale-draft:synthetic-user:synthetic-store", "original-draft-and-operation");
    await cancelAndClearSessionQueryCache(c); expect(c.getQueryCache().getAll()).toHaveLength(0); expect(c.getMutationCache().getAll()).toHaveLength(0);
    clearClientSession(); expect(localStorage.getItem("sale-draft:synthetic-user:synthetic-store")).toBe("original-draft-and-operation");
  });
  it("retains the executing login observer while cancelling and removing prior queries", async () => {
    const c = client(); c.setQueryData(key, { private: true }); const m = c.getMutationCache().build(c, { mutationFn: async () => true }); await m.execute(undefined);
    resetSessionQueriesForIdentityHandoff(c); expect(c.getQueryCache().getAll()).toHaveLength(0); expect(c.getMutationCache().getAll()).toContain(m);
  });
  it("continues shared auth cleanup when tab storage removal fails", () => {
    localStorage.setItem("authOpenId", "old"); localStorage.setItem("rememberMe", "true"); localStorage.setItem("draft:own-scope", "keep");
    const original = Storage.prototype.removeItem; vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function(this: Storage, name: string) { if (this === sessionStorage) throw Error("tab storage blocked"); return original.call(this, name); });
    expect(() => clearClientSession()).not.toThrow(); expect(localStorage.getItem("authOpenId")).toBeNull(); expect(localStorage.getItem("rememberMe")).toBeNull(); expect(localStorage.getItem("draft:own-scope")).toBe("keep");
  });
  it("retains an actual editable React draft during cross-tab cache refresh including read failure", async () => {
    vi.stubGlobal("BroadcastChannel", undefined); const c = client(); let rejectRead = false;
    const fetch = vi.fn(async () => { if (rejectRead) throw Error("refresh failed"); return { value: "fresh" }; }); c.setQueryData(key, { value: "old" });
    function Editor() {
      const [draft, setDraft] = useState("مسودة أصلية"); const q = useQuery({ queryKey: key, queryFn: fetch });
      return createElement("div", null, createElement("input", { value: draft, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDraft(e.target.value), "data-operation-id": "same-operation" }), createElement("span", null, q.isError ? "read-failed" : q.data?.value));
    }
    const container = document.createElement("div"); document.body.append(container); const root = createRoot(container); cleanups.push(() => { root.unmount(); container.remove(); });
    const env = createBrowserBusinessEffectEnvironment(() => true)!; cleanups.push(env.dispose, installBusinessQueryFreshness(c, env));
    await act(async () => { root.render(createElement(QueryClientProvider, { client: c }, createElement(Editor))); });
    const input = container.querySelector("input")!; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => { setter.call(input, "مسودة معدلة غير محفوظة"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    const send = (nonce: string) => window.dispatchEvent(new StorageEvent("storage", { key: BUSINESS_EFFECT_STORAGE_KEY, newValue: JSON.stringify({ ...notice(), nonce }) }));
    await act(async () => { send("first"); await vi.advanceTimersByTimeAsync(61); }); expect(container.querySelector("span")?.textContent).toBe("fresh");
    expect(input.value).toBe("مسودة معدلة غير محفوظة"); expect(input.dataset.operationId).toBe("same-operation");
    rejectRead = true; await act(async () => { send("second"); await vi.advanceTimersByTimeAsync(61); });
    expect(container.querySelector("span")?.textContent).toBe("read-failed"); expect(input.value).toBe("مسودة معدلة غير محفوظة"); expect(c.getMutationCache().getAll()).toHaveLength(0);
  });
});
