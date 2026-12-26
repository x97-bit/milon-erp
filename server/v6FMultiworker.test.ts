import { afterEach, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { spawn, type ChildProcess } from "node:child_process";
import { V6F_FRESHNESS_LUA, V6F_FRESHNESS_KEYS, V6F_FRESHNESS_POLICY as policy } from "./v6FBusinessFreshnessTransport";

const children: ChildProcess[] = [];
afterEach(() => { children.splice(0).forEach(child => { if (child.connected) child.disconnect(); child.kill(); }); });

describe("V6 F independent-process propagation probe (IPC connector, not Redis integration)", () => {
  it("propagates two cashiers' rapid committed hints between distinct workers while isolating another store", async () => {
    const bundled = await build({ entryPoints: ["server/v6FBusinessFreshnessProbe.ts"], bundle: true,
      platform: "node", format: "cjs", packages: "external", write: false, logLevel: "silent" });
    expect(bundled.outputFiles).toHaveLength(1);
    const records = new Map<string, any>(); let generation: string | undefined;
    // Atomic shared connector model; process heaps are genuinely independent.
    const evaluate = (message: any) => {
      expect(message.script).toBe(V6F_FRESHNESS_LUA); expect(message.numberOfKeys).toBe(2);
      expect(message.args.slice(0, 2)).toEqual(V6F_FRESHNESS_KEYS);
      const [, , mode, store, epoch, candidate, paths, reset, gap] = message.args;
      if (!generation || gap === "1") generation = candidate;
      let record = records.get(store);
      if (!record || record.generation !== generation || reset === "1") record = { epoch, revision: 0, changes: [], generation };
      if (mode === "write") for (const path of JSON.parse(paths)) {
        record.changes.push({ revision: ++record.revision, path });
        if (record.changes.length > policy.maxChanges) record.changes.shift();
      }
      records.set(store, record); return JSON.stringify(record);
    };
    const start = () => new Promise<{ pid: number; request: (action: string, store: string, value?: any) => Promise<any> }>((resolve, reject) => {
      const child = spawn(process.execPath, ["--eval", bundled.outputFiles[0].text], { stdio: ["ignore", "ignore", "ignore", "ipc"] });
      children.push(child); let sequence = 0;
      const waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
      child.once("error", reject);
      child.once("exit", code => { const error = Error(`Probe worker exited: ${code}`); reject(error); waiting.forEach(promise => promise.reject(error)); });
      child.on("message", (message: any) => {
        if (message.eval) {
          try { child.send!({ evalResult: message.eval, value: evaluate(message) }); }
          catch (error) { child.send!({ evalResult: message.eval, error: String(error) }); }
        } else if (message.ready) resolve({ pid: message.pid, request: (action, store, value) => new Promise((done, fail) => {
          const id = ++sequence; waiting.set(id, { resolve: done, reject: fail });
          child.send!({ id, action, store, ...(action === "read" ? { cursor: value } : { paths: value }) });
        }) });
        else if (message.response) {
          const promise = waiting.get(message.response); waiting.delete(message.response);
          if (message.error) promise?.reject(Error(message.error)); else promise?.resolve(message.value);
        }
      });
    });
    const [cashierA, cashierB] = await Promise.all([start(), start()]);
    expect(cashierA.pid).not.toBe(cashierB.pid); expect(cashierA.pid).not.toBe(process.pid);
    const [first, foreign] = await Promise.all([cashierB.request("read", "shop-a"), cashierB.request("read", "shop-b")]);
    expect((await cashierA.request("read", "shop-a")).epoch).toBe(first.epoch);
    await Promise.all([
      cashierA.request("commit", "shop-a", Array.from({ length: 50 }, () => "sales.create")),
      cashierB.request("commit", "shop-a", ["debts.recordPayment"]),
    ]);
    const hints = await cashierB.request("read", "shop-a", first);
    expect(hints.reset).toBe(false); expect(new Set(hints.paths)).toEqual(new Set(["sales.create", "debts.recordPayment"]));
    expect(hints.revision).toBe(2);
    expect(await cashierA.request("read", "shop-b", foreign)).toMatchObject({ revision: 0, reset: false, paths: [] });
    expect(await cashierA.request("read", "shop-a", hints)).toMatchObject({ epoch: hints.epoch, revision: hints.revision, reset: false, paths: [] });
  }, 10000);
});
