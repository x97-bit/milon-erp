import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  installRem24FinancialRefresh, isRem24FinancialRead, REM24_REFRESH_POLICY as P,
  type Rem24RefreshEnvironment, type Rem24RefreshScope,
} from "../client/src/lib/rem24RefreshFinancial";

const key = (path: string, input?: unknown) => [path.split("."), { type: "query", ...(input === undefined ? {} : { input }) }];
const stops: (() => void)[] = [];
const clients: QueryClient[] = [];
function harness() {
  const client = new QueryClient({ defaultOptions: {
    queries: { staleTime: 300_000, retry: false, gcTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false },
    mutations: { retry: false, gcTime: Infinity },
  } });
  clients.push(client);
  const win = new EventTarget(), doc = new EventTarget();
  let visible = true, online = true, ready = true;
  let scope: Rem24RefreshScope | null = { user: "u1", store: "s1", revision: "one" };
  const env: Rem24RefreshEnvironment = {
    window: win, document: doc, now: Date.now, visible: () => visible,
    online: () => online, ready: () => ready, scope: () => scope,
  };
  const stop = installRem24FinancialRefresh(client, env); stops.push(stop);
  return {
    client, stop,
    emit: (name: string) => win.dispatchEvent(new Event(name)),
    visibility: (value: boolean) => { visible = value; doc.dispatchEvent(new Event("visibilitychange")); },
    setOnline: (value: boolean) => { online = value; win.dispatchEvent(new Event(value ? "online" : "offline")); },
    setReady: (value: boolean) => { ready = value; },
    setScope: (value: Rem24RefreshScope | null) => { scope = value; },
    read(path: string, options: { active?: boolean; enabled?: boolean; age?: number; input?: unknown; fn?: () => Promise<unknown>; static?: boolean } = {}) {
      const queryKey = key(path, options.input);
      client.setQueryData(queryKey, { version: "old" }, { updatedAt: Date.now() - (options.age ?? P.minAgeMs) });
      const fetch = vi.fn(options.fn ?? (async () => ({ version: "fresh" })));
      const observer = new QueryObserver(client, { queryKey, queryFn: fetch,
        enabled: options.enabled ?? true, staleTime: options.static ? "static" : 300_000 });
      if (options.active !== false) stops.push(observer.subscribe(() => {}));
      return { fetch, observer, queryKey };
    },
  };
}
const tick = (ms = P.debounceMs + 10) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-24T00:00:00Z")); });
afterEach(() => { stops.splice(0).reverse().forEach(stop => stop()); clients.splice(0).forEach(c => c.clear()); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("XM-16-07 scoped financial lifecycle reads", () => {
  it("uses an exact financial query allowlist, not business routers or mutations", () => {
    for (const path of ["cashRegister.activeSession", "accounting.overview", "debts.stats", "unified.financeBalances", "reports.sales", "directStatements.report", "partyVouchers.history"]) expect(isRem24FinancialRead(key(path)), path).toBe(true);
    for (const path of ["users.me", "permissions.get", "settings.get", "inventory.listAvailable", "reports.stock", "partyBrowse.list", "partyVouchers.permissions", "accounting.futureRead", "accounting.export", "debts.recordPayment", "hr.notifications.list"]) expect(isRem24FinancialRead(key(path)), path).toBe(false);
    expect(isRem24FinancialRead([["accounting", "overview"]])).toBe(false);
    expect(isRem24FinancialRead([["accounting", "overview"], { type: "infinite" }])).toBe(false);
    expect(isRem24FinancialRead(["accounting.overview", { type: "query" }])).toBe(false);
  });
  it("does not fetch on installation, ordinary focus, short absence or elapsed time alone", async () => {
    const h = harness(), read = h.read("accounting.overview");
    h.emit("focus"); await tick(); h.emit("blur"); await tick(1_000); h.emit("focus"); await tick();
    await tick(P.inactivityMs * 3);
    expect(read.fetch).not.toHaveBeenCalled();
  });
  it("focus after inactivity refreshes only active enabled financial reads without invalidating anything", async () => {
    const h = harness();
    const active = h.read("accounting.overview"), inactive = h.read("debts.stats", { active: false });
    const disabled = h.read("installments.stats", { enabled: false });
    const auth = h.read("users.me"), settings = h.read("settings.get"), stock = h.read("reports.stock");
    const invalidate = vi.spyOn(h.client, "invalidateQueries");
    h.emit("blur"); await tick(P.inactivityMs); h.emit("focus"); await tick();
    expect(active.fetch).toHaveBeenCalledOnce();
    for (const r of [inactive, disabled, auth, settings, stock]) {
      expect(r.fetch).not.toHaveBeenCalled();
      expect(h.client.getQueryState(r.queryKey)?.isInvalidated).toBe(false);
    }
    expect(invalidate).not.toHaveBeenCalled();
  });
  it("coalesces visibility, focus, pageshow and reconnect events", async () => {
    const h = harness(), read = h.read("cashRegister.activeSession");
    h.visibility(false); await tick(P.inactivityMs); h.visibility(true); h.emit("focus"); h.emit("pageshow"); h.emit("online");
    await tick();
    expect(read.fetch).toHaveBeenCalledOnce();
    expect(read.observer.getCurrentResult().data).toEqual({ version: "fresh" });
  });
  it("reconnect is read-only and requires visible online state", async () => {
    const h = harness(), read = h.read("debts.stats");
    h.visibility(false); h.setOnline(false); h.setOnline(true); await tick(); expect(read.fetch).not.toHaveBeenCalled();
    h.visibility(true); await tick(); expect(read.fetch).toHaveBeenCalledOnce();
  });
  it("short reconnect forces an aged read even without 30 seconds away", async () => {
    const h = harness(), read = h.read("debts.stats"); h.setOnline(false); h.setOnline(true); await tick();
    expect(read.fetch).toHaveBeenCalledOnce();
  });
  it("skips fresh reads, explicit other-store keys, and static observers", async () => {
    const h = harness();
    const fresh = h.read("accounting.overview", { age: 0 });
    const other = h.read("debts.stats", { input: { storeId: "s2" } });
    const fixed = h.read("reports.sales", { static: true });
    h.emit("online"); await tick();
    for (const r of [fresh, other, fixed]) expect(r.fetch).not.toHaveBeenCalled();
  });
  it("waits for the existing live access gate before starting any reads", async () => {
    const h = harness(), read = h.read("accounting.overview");
    h.setReady(false); h.emit("online"); await tick(1_000); expect(read.fetch).not.toHaveBeenCalled();
    h.setReady(true); await tick(P.gatePollMs + 10); expect(read.fetch).toHaveBeenCalledOnce();
  });
  it("bounds waiting for a denied/locked access gate and never loops forever", async () => {
    const h = harness(), read = h.read("accounting.overview");
    h.setReady(false); h.emit("online"); await tick(P.gateWaitMs + P.gatePollMs * 2);
    h.setReady(true); await tick(P.gateWaitMs);
    expect(read.fetch).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it("drops a queued refresh after a user, store or session-revision switch", async () => {
    for (const scope of [
      { user: "u2", store: "s1", revision: "one" },
      { user: "u1", store: "s2", revision: "one" },
      { user: "u1", store: "s1", revision: "two" }, null,
    ]) {
      const h = harness(), read = h.read("accounting.overview");
      h.emit("online"); h.setScope(scope); await tick(); expect(read.fetch).not.toHaveBeenCalled(); h.stop();
    }
  });
  it("does not schedule without an authenticated user/store scope", async () => {
    const h = harness(), read = h.read("debts.stats"); h.setScope(null); h.emit("online"); await tick();
    expect(read.fetch).not.toHaveBeenCalled();
  });
  it("cancels queued work on session-change, storage, offline, and disposal", async () => {
    for (const event of ["milon:session-change", "storage", "offline", "dispose"]) {
      const h = harness(), read = h.read("debts.stats"); h.emit("online");
      if (event === "dispose") h.stop(); else h.emit(event);
      await tick(); expect(read.fetch).not.toHaveBeenCalled(); h.stop();
    }
  });
  it("rechecks observer activity after debounce rather than refreshing a departed screen", async () => {
    const h = harness(), read = h.read("accounting.overview"); h.emit("online"); read.observer.destroy(); await tick();
    expect(read.fetch).not.toHaveBeenCalled();
  });
  it("does not cancel, duplicate or restart an already fetching read", async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise(resolveValue => { resolve = resolveValue; });
    const h = harness(), read = h.read("debts.stats", { fn: () => pending });
    const inFlight = read.observer.refetch(); await tick(0); h.emit("online"); await tick();
    expect(read.fetch).toHaveBeenCalledOnce(); resolve({ version: "latest" }); await inFlight;
    expect(read.observer.getCurrentResult().data).toEqual({ version: "latest" });
  });
  it("bounds the batch to 12 queries and two concurrent reads", async () => {
    const pending: (() => void)[] = [];
    const h = harness(); let concurrent = 0, peak = 0;
    const reads = Array.from({ length: 20 }, (_, page) => h.read("debts.list", { input: { page }, fn: async () => {
      concurrent++; peak = Math.max(peak, concurrent);
      await new Promise<void>(resolve => { pending.push(resolve); }); concurrent--; return { page };
    } }));
    h.emit("online"); await tick(); expect(concurrent).toBe(2);
    for (let round = 0; round < P.maxQueries; round++) { pending.splice(0).forEach(resolve => resolve()); await tick(0); }
    expect(peak).toBe(2); expect(reads.reduce((n, r) => n + r.fetch.mock.calls.length, 0)).toBe(P.maxQueries);
  });
  it("stops queued reads when identity changes during a batch and never adopts a recreated key", async () => {
    const pending: (() => void)[] = [];
    const h = harness();
    const reads = Array.from({ length: 5 }, (_, page) => h.read("debts.list", { input: { page }, fn: async () => {
      await new Promise<void>(resolve => pending.push(resolve)); return { page };
    } }));
    h.emit("online"); await tick();
    h.setScope({ user: "u2", store: "s2", revision: "two" });
    // Existing handoff cancels/removes reads before mounting the new identity.
    await h.client.cancelQueries(); h.client.removeQueries();
    const replacement = h.read("debts.list", { input: { page: 2 } });
    h.client.setQueryData(replacement.queryKey, { owner: "u2", store: "s2" });
    pending.splice(0).forEach(resolve => resolve()); await tick(0);
    expect(reads.reduce((n, r) => n + r.fetch.mock.calls.length, 0)).toBe(2);
    expect(replacement.fetch).not.toHaveBeenCalled();
    expect(replacement.observer.getCurrentResult().data).toEqual({ owner: "u2", store: "s2" });
  });
  it("never refreshes a removed/recreated query instance from the old batch even within one scope", async () => {
    const pending: (() => void)[] = [];
    const h = harness();
    const reads = Array.from({ length: 3 }, (_, page) => h.read("debts.list", { input: { page }, fn: async () => {
      await new Promise<void>(resolve => pending.push(resolve)); return { page };
    } }));
    h.emit("online"); await tick();
    h.client.removeQueries({ queryKey: reads[2].queryKey, exact: true });
    const replacement = h.read("debts.list", { input: { page: 2 } });
    pending.splice(0).forEach(resolve => resolve()); await tick(0);
    expect(replacement.fetch).not.toHaveBeenCalled();
    expect(reads[2].fetch).not.toHaveBeenCalled();
  });
  it("honors cooldown even when reads fail and never changes or repeats a committed mutation", async () => {
    const h = harness(), fn = vi.fn(async () => ({ committed: true }));
    const mutation = h.client.getMutationCache().build(h.client, { mutationKey: [["debts", "recordPayment"]], mutationFn: fn });
    await mutation.execute(undefined);
    const read = h.read("debts.stats", { fn: async () => { throw new Error("read offline"); } });
    h.emit("online"); await tick(); h.emit("online"); await tick();
    expect(read.fetch).toHaveBeenCalledOnce(); expect(read.observer.getCurrentResult().isError).toBe(true);
    expect(fn).toHaveBeenCalledOnce(); expect(mutation.state.status).toBe("success");
    await tick(P.cooldownMs); h.emit("online"); await tick(); expect(read.fetch).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenCalledOnce();
  });
  it("uninstall removes all listeners and pending timers", async () => {
    const h = harness(), read = h.read("accounting.overview"); h.setReady(false); h.emit("online"); await tick();
    h.stop(); h.setReady(true); await tick(P.gateWaitMs); h.emit("online"); await tick();
    expect(read.fetch).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it("integrates without changing pinned defaults or the identity/late-response boundary", () => {
    const main = readFileSync("client/src/main.tsx", "utf8");
    for (const text of ["installRem24FinancialRefresh(queryClient)", "installBusinessQueryFreshness(queryClient)",
      "refetchOnWindowFocus: false", "refetchOnReconnect: false", "refetchOnMount: true", "staleTime: 300_000",
      "networkMode: 'online'", "mutations: {", "retry: 0", "queryClient.clear()",
      "stampAtRequest !== sessionChangeStamp()", "storeAccessLink", "assertStoreAccess()",
      "dispose(disposeRem24Refresh)"]) expect(main).toContain(text);
    const boundary = readFileSync("client/src/components/ProtectedRoute.tsx", "utf8");
    expect(boundary).toContain("confirmedIdentity !== identity");
    expect(boundary).toContain("await queryClient.cancelQueries()");
    expect(boundary).toContain("queryClient.clear()");
    expect(boundary).toContain("state.subscription.actorId}:${state.subscription.storeId}");
    const source = readFileSync("client/src/lib/rem24RefreshFinancial.ts", "utf8");
    expect(source).not.toMatch(/\.invalidateQueries\(|\.getMutationCache\(|\.resumePausedMutations\(|\.mutate\(|setInterval\(/);
  });
});
