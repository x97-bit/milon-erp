// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import * as schema from "../drizzle/schema";
import { commitSettlement, previewSettlement } from "./platformFinance";
const fake = vi.hoisted(() => ({ preview: vi.fn(), commit: vi.fn(), saved: vi.fn(), calls: [] as any[], previewCount: 0, debitCount: 0, balance: "100.01", lost: true, knownConflict: false }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ isRtl: false, language: "en", text: (_ar: string, en: string) => en }) }));
vi.mock("@/lib/trpc", () => {
  const mutation = (service: (input: any) => Promise<any>, options: any) => {
    const [isPending, setPending] = React.useState(false);
    return { isPending, mutate: (input: any) => { setPending(true); void service(input).then(options.onSuccess, options.onError).finally(() => setPending(false)); } };
  };
  return { trpc: { superAdmin: { finance: {
    settlementReview: { useMutation: (options: any) => mutation(fake.preview, options) },
    settlementCommit: { useMutation: (options: any) => mutation(fake.commit, options) },
  } } } };
});
import AtomicSettlementDialog from "../client/src/components/platformFinance/AtomicSettlementDialog";
let root: Root, container: HTMLDivElement;
const agent = { id: "b6-ui-lost-response", name: "Synthetic UI agent" };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
async function click(text: string) {
  await act(async () => { button(text).click(); });
  for (let attempt = 0; attempt < 300; attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    if (!button("Saving…")) return;
  }
  throw new Error("Synthetic UI service did not settle within 3 seconds");
}
async function render() { await act(async () => { root.render(createElement(AtomicSettlementDialog, { agent, defaultAmount: "40.01", onClose: () => {}, onSaved: fake.saved })); }); }
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; sessionStorage.clear();
  fake.calls = []; fake.previewCount = 0; fake.debitCount = 0; fake.balance = "100.01"; fake.lost = true; fake.knownConflict = false;
  fake.preview.mockImplementation(async input => { fake.previewCount++; return { agentId: agent.id, agentName: agent.name, beneficiary: "Platform owner / administrator", amount: input.amount, currency: "IQD", balanceBefore: "100.01", balanceAfter: "60.00", reviewToken: "a".repeat(64), allocations: [{ commissionId: "synthetic-line", amount: "40.01", remainingAfter: "60.00" }] }; });
  const effects = new Map();
  fake.commit.mockImplementation(async input => {
    fake.calls.push({ ...input });
    if (fake.knownConflict) throw { message: "Synthetic stale conflict", data: { code: "CONFLICT" } };
    if (!effects.has(input.requestKey)) { fake.debitCount++; fake.balance = "60.00"; effects.set(input.requestKey, { receiptId: "synthetic-receipt", balanceAfter: fake.balance }); }
    if (fake.lost) { fake.lost = false; throw new Error("Synthetic response lost after successful commit"); }
    return effects.get(input.requestKey);
  });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); sessionStorage.clear(); vi.unstubAllGlobals(); });
describe("B6 actual settlement UI pending command", () => {
  it("shows beneficiary, amount and projected balance before sending; lost-response Review/Retry cannot debit again", async () => {
    await render(); expect(button("Confirm reviewed settlement").disabled).toBe(true); expect(fake.commit).not.toHaveBeenCalled();
    await click("Review amount, beneficiary and balance"); expect(document.body.textContent).toContain("Platform owner / administrator"); expect(document.body.textContent).toContain("40.01 IQD"); expect(document.body.textContent).toContain("60.00 IQD");
    await click("Confirm reviewed settlement"); expect(fake.debitCount).toBe(1); expect(fake.saved).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLInputElement>("#atomic-amount")!.disabled).toBe(true); expect(sessionStorage.getItem(`xm-settlement-pending-v2:${agent.id}`)).toContain(fake.calls[0].requestKey);
    await click("Retry same command to recover result"); expect(fake.calls).toHaveLength(2); expect(fake.calls[1]).toEqual(fake.calls[0]); expect(fake.previewCount).toBe(1); expect(fake.debitCount).toBe(1); expect(fake.balance).toBe("60.00"); expect(fake.saved).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(`xm-settlement-pending-v2:${agent.id}`)).toBeNull();
  });
  it("keeps command across dialog close/remount and confirms with the identical key", async () => {
    await render(); await click("Review amount, beneficiary and balance"); await click("Confirm reviewed settlement");
    await act(async () => { root.unmount(); }); root = createRoot(container); await render();
    expect(document.querySelector<HTMLInputElement>("#atomic-amount")!.value).toBe("40.01"); expect(document.querySelector<HTMLInputElement>("#atomic-amount")!.disabled).toBe(true);
    await click("Recover settlement with same key"); expect(fake.calls[1]).toEqual(fake.calls[0]); expect(fake.previewCount).toBe(1); expect(fake.debitCount).toBe(1);
  });
  it("known domain conflict allows fresh review while preserving draft and making no debit", async () => {
    fake.knownConflict = true; await render(); await click("Review amount, beneficiary and balance"); await click("Confirm reviewed settlement");
    expect(fake.debitCount).toBe(0); expect(document.querySelector<HTMLInputElement>("#atomic-amount")!.value).toBe("40.01"); expect(document.querySelector<HTMLInputElement>("#atomic-amount")!.disabled).toBe(false); expect(button("Confirm reviewed settlement").disabled).toBe(true);
    expect(sessionStorage.getItem(`xm-settlement-pending-v2:${agent.id}`)).toBeNull();
  });
  it("fails before sending if pending key cannot be retained", async () => {
    await render(); await click("Review amount, beneficiary and balance"); const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Synthetic storage failure"); });
    await click("Confirm reviewed settlement"); expect(fake.commit).not.toHaveBeenCalled(); expect(document.body.textContent).toContain("settlement was not sent"); spy.mockRestore();
  });
});
describe.skipIf(process.env.XM_B6_MYSQL_UI_TEST !== "1")("B6 actual UI to private MySQL lost response", () => {
  it("commits partial settlement then loses response, Review/Retry plus remount replays exactly one receipt/allocation/debit", async () => {
    const R = "/home/ubuntu/xm-renewal-lab-20261209/continuation";
    expect(readFileSync(`${R}/mysql/READY`, "utf8")).toContain("xm_b6_lab");
    const pool = mysql.createPool({ socketPath: `${R}/mysql/m.sock`, user: "root", database: "xm_b6_lab", connectionLimit: 4 });
    const db = drizzle(pool, { schema, mode: "default" }); process.env.XM_ATOMIC_SETTLEMENTS_V2 = "1";
    try {
      const [identity]: any = await pool.query("SELECT DATABASE() db, @@skip_networking private, @@log_bin binlog");
      expect(identity[0]).toEqual({ db: "xm_b6_lab", private: 1, binlog: 0 });
      // Explicit numeric fixture PK; commitSettlement retains the existing openId actor identity.
      await db.insert(schema.users).values({ id: 600002, openId: "synthetic-ui-admin", storeId: "default", role: "admin", username: "synthetic-ui-admin", password: "SYNTHETIC-NOT-A-CREDENTIAL", isActive: true });
      const [fixtureActor]: any = await pool.query("SELECT id,openId FROM users WHERE openId=?", ["synthetic-ui-admin"]);
      expect(fixtureActor).toEqual([{ id: 600002, openId: "synthetic-ui-admin" }]);
      await db.insert(schema.agents).values({ id: agent.id, username: agent.id, name: agent.name, password: "SYNTHETIC-NOT-A-CREDENTIAL", phone: "", pendingBalance: "100.01", totalEarnings: "25.00" });
      await db.insert(schema.agentCommissions).values({ id: `${agent.id}-line`, agentId: agent.id, storeId: "synthetic-ui-store", saleAmount: "125.01", commissionAmount: "25.00", ownerAmount: "100.01", currency: "IQD" });
      fake.preview.mockImplementation(input => previewSettlement(db, input)); let lost = 0;
      fake.commit.mockImplementation(async input => { fake.calls.push({ ...input }); const result = await commitSettlement(db, input, "synthetic-ui-admin"); if (++lost <= 2) throw new Error("Synthetic response lost after MySQL commit"); return result; });
      await render(); await click("Review amount, beneficiary and balance"); await click("Confirm reviewed settlement");
      await click("Retry same command to recover result");
      await act(async () => root.unmount()); root = createRoot(container); await render(); await click("Recover settlement with same key");
      expect(fake.calls).toHaveLength(3); expect(fake.calls[1]).toEqual(fake.calls[0]); expect(fake.calls[2]).toEqual(fake.calls[0]); expect(fake.preview).toHaveBeenCalledTimes(1);
      const [rows]: any = await pool.query("SELECT a.pending_balance balance,a.total_earnings earnings,(SELECT COUNT(*) FROM platform_settlements s WHERE s.agent_id=a.id) receipts,(SELECT COUNT(*) FROM platform_settlement_allocations x JOIN platform_settlements s ON s.id=x.settlement_id WHERE s.agent_id=a.id) allocations,(SELECT COUNT(*) FROM agent_notifications n WHERE n.agent_id=a.id) notifications FROM agents a WHERE a.id=?", [agent.id]);
      expect(rows[0]).toEqual({ balance: "60.00", earnings: "25.00", receipts: 1, allocations: 1, notifications: 1 }); expect(fake.saved).toHaveBeenCalledTimes(1);
      console.log("B6_UI_MYSQL_RECEIPT", JSON.stringify({ before: "100.01", after: rows[0], retainedCommand: fake.calls[0], attempts: fake.calls.length }));
    } finally { delete process.env.XM_ATOMIC_SETTLEMENTS_V2; await pool.end(); }
  });
});
