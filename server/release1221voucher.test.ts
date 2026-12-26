// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  canWrite: true,
  rows: [] as any[],
  create: vi.fn(),
  reverse: vi.fn(),
  status: vi.fn(),
  refetch: vi.fn(async () => ({})),
}));
vi.mock("@shared/businessDate", () => ({ businessDate: () => "2026-12-21" }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ partyVouchers: { status: { fetch: h.status } } }),
  partyVouchers: {
    permissions: { useQuery: () => ({ data: { canWrite: h.canWrite, today: "2026-12-21" }, isLoading: false, refetch: h.refetch }) },
    history: { useQuery: () => ({ data: { rows: h.rows, hasMore: false }, isLoading: false, refetch: h.refetch }) },
    reconciliation: { useQuery: () => ({ refetch: h.refetch }) },
    create: { useMutation: () => ({ mutateAsync: h.create }) },
    reverse: { useMutation: () => ({ mutateAsync: h.reverse }) },
  },
} }));
import { PartyVouchers } from "../client/src/components/statements/PartyVouchers";

type Lang = "ar" | "en" | "ckb";
const partyKey = "customer:synthetic-a";
const storageKey = `xm-party-voucher-v1:${JSON.stringify(["synthetic-store", "synthetic-user", partyKey])}`;
let host: HTMLDivElement, root: Root;
async function render(lang: Lang = "en") {
  await act(async () => root.render(React.createElement(PartyVouchers, { lang, partyKey, name: "Synthetic party" })));
}
async function input(suffix: string, value: string) {
  const element = host.querySelector(`[id$="-${suffix}"]`) as HTMLInputElement | HTMLSelectElement;
  expect(element).toBeTruthy();
  await act(async () => {
    if (element instanceof HTMLSelectElement) {
      element.value = value;
      element.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
}
function preview() { return host.querySelector(".pv-form [role='status']")!; }
function voucher(overrides: Record<string, unknown> = {}) {
  return {
    id: "synthetic-voucher", effectiveDate: "2026-12-21", userId: "synthetic-user", kind: "receipt", direction: "in", amount: "1000", currency: "IQD",
    description: "Independent receipt", sessionId: "synthetic-till", cashTransactionId: "synthetic-cash", journalEntryId: "synthetic-journal", journalSequence: 17,
    reversalOf: null, reversal: null, issues: [], ...overrides,
  };
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks(); h.canWrite = true; h.rows = [];
  h.refetch.mockResolvedValue({});
  localStorage.clear(); sessionStorage.clear();
  sessionStorage.setItem("currentStoreId", "synthetic-store"); sessionStorage.setItem("authOpenId", "synthetic-user");
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("release1221 independent voucher disclosure", () => {
  it.each([
    { lang: "ar", dir: "rtl", scope: "لا يسدد ديناً", ledgers: "دفاتر الزبائن أو الموردين أو التوصيل أو الموظفين", cash: "أثره في القاصة واليومية فقط", old: "مسدد فوراً", row: "لا يسدد ديناً أو يغيّر دفاتر الأطراف" },
    { lang: "en", dir: "ltr", scope: "does not settle debt", ledgers: "customer, supplier, delivery or employee ledger balances", cash: "affects only the till and journal", old: "fully settled", row: "Does not settle debt or change party ledgers" },
    { lang: "ckb", dir: "rtl", scope: "قەرز ناداتەوە", ledgers: "دەفتەری کڕیار، دابینکەر، گەیاندن یان کارمەند", cash: "کاریگەری تەنیا لە قاسە و ڕۆژنامەدایە", old: "دەستبەجێ تسویە", row: "قەرز ناداتەوە و دەفتەری لایەنەکان ناگۆڕێت" },
  ] as const)("explains non-settlement before save and in voucher evidence in $lang", async (copy) => {
    h.rows = [voucher()]; await render(copy.lang);
    expect(host.querySelector("section")?.dir).toBe(copy.dir);
    const notice = host.querySelector("section > .pv-notice")!;
    for (const text of [copy.scope, copy.ledgers, copy.cash]) {
      expect(notice.textContent).toContain(text);
      expect(preview().textContent).toContain(text);
    }
    expect(host.textContent).not.toContain(copy.old);
    const submit = host.querySelector("button[type='submit']")!;
    expect(preview().compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.querySelector("tbody tr")?.textContent).toContain(copy.row);
    expect(h.create).not.toHaveBeenCalled(); expect(h.reverse).not.toHaveBeenCalled();
  });

  it.each([
    { direction: "in", currency: "IQD", amount: "1000", sign: "+", effect: "Increases" },
    { direction: "out", currency: "IQD", amount: "2000", sign: "−", effect: "Decreases" },
    { direction: "in", currency: "USD", amount: "10.25", sign: "+", effect: "Increases" },
    { direction: "out", currency: "USD", amount: "0.30", sign: "−", effect: "Decreases" },
  ])("updates $direction $currency preview without posting or settling debt", async (sample) => {
    await render(); await input("direction", sample.direction); await input("currency", sample.currency); await input("amount", sample.amount);
    expect(preview().textContent).toContain("on successful posting");
    expect(preview().textContent).toContain(`${sample.effect} the till balance`);
    expect(preview().textContent).toContain(`${sample.sign}${sample.amount} ${sample.currency}`);
    expect(preview().textContent).toContain("does not settle debt");
    expect(h.create).not.toHaveBeenCalled(); expect(h.reverse).not.toHaveBeenCalled(); expect(h.status).not.toHaveBeenCalled();
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it("does not show a missing amount as zero and resets the displayed amount on currency change", async () => {
    await render(); expect(preview().textContent).toContain("+— IQD");
    await input("amount", "1000"); await input("currency", "USD");
    expect(preview().textContent).toContain("+— USD"); expect(preview().textContent).not.toContain("1000");
    expect(h.create).not.toHaveBeenCalled();
  });

  it.each([
    { kind: "receipt", direction: "in", amount: "1000", currency: "IQD", sign: "+", effect: "Increases" },
    { kind: "payment", direction: "out", amount: "10.25", currency: "USD", sign: "−", effect: "Decreases" },
    { kind: "reversal", direction: "out", amount: "1000", currency: "IQD", sign: "−", effect: "Decreases", reversalOf: "original-receipt" },
    { kind: "reversal", direction: "in", amount: "10.25", currency: "USD", sign: "+", effect: "Increases", reversalOf: "original-payment" },
  ])("describes recorded $kind $direction cash effect from the row, not the draft", async (sample) => {
    h.rows = [voucher(sample)]; await render();
    const row = host.querySelector("tbody tr")!;
    expect(row.textContent).toContain(`${sample.sign}${sample.amount} ${sample.currency}`);
    expect(row.textContent).toContain(`Recorded till effect: ${sample.effect} the till balance`);
    expect(row.textContent).toContain("Does not settle debt or change party ledgers");
    if (sample.kind === "reversal") expect(row.textContent).toContain(sample.reversalOf);
  });

  it("retains evidence mismatch and reversal status beside the independent cash explanation", async () => {
    h.rows = [voucher({ issues: ["missing_cash"] }), voucher({ id: "reversed-voucher", reversal: { id: "opposite-voucher", effectiveDate: "2026-12-21" } })];
    await render(); const rows = host.querySelectorAll("tbody tr");
    expect(rows[0].textContent).toContain("Evidence mismatch");
    expect(rows[1].textContent).toContain("Reversed"); expect(rows[1].textContent).toContain("opposite-voucher");
    for (const row of rows) {
      expect(row.textContent).toContain("Does not settle debt or change party ledgers");
      expect(row.querySelector("button")).toBeNull();
    }
  });

  it("preserves the exact create payload and pre-send persistence, then shows actual receipt evidence", async () => {
    const committed = voucher({ kind: "payment", direction: "out", currency: "USD", amount: "0.30", description: "Independent payment" });
    h.create.mockImplementation(async (request) => {
      expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual({ version: 1, operation: "create", input: request });
      h.rows = [committed]; return { state: "committed", voucher: committed };
    });
    await render();
    const draft = host.querySelector<HTMLDetailsElement>("details.pv-create")!;
    expect(draft.open).toBe(false);
    await act(async () => host.querySelector(".pv-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(h.create).not.toHaveBeenCalled();
    expect(localStorage.getItem(storageKey)).toBeNull();
    await act(async () => draft.querySelector("summary")!.click());
    expect(draft.open).toBe(true);
    await input("direction", "out"); await input("currency", "USD"); await input("amount", "0.30"); await input("description", "Independent payment");
    await act(async () => host.querySelector(".pv-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(draft.open).toBe(false);
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.create.mock.calls[0][0]).toEqual({ partyKey, idempotencyKey: expect.any(String), requestId: expect.stringMatching(/^[a-f0-9-]{36}$/), direction: "out", currency: "USD", amount: "0.30", effectiveDate: "2026-12-21", description: "Independent payment" });
    expect(h.reverse).not.toHaveBeenCalled(); expect(h.status).not.toHaveBeenCalled();
    expect(localStorage.getItem(storageKey)).toBeNull(); expect(h.refetch).toHaveBeenCalledTimes(3);
    expect(host.textContent).toContain("Voucher recorded");
    const row = host.querySelector("tbody tr")!;
    expect(row.textContent).toContain("−0.30 USD"); expect(row.textContent).toContain("Decreases the till balance");
    expect(row.textContent).toContain("Does not settle debt or change party ledgers");
  });

  it("keeps debt and till explanations visible for read-only evidence without save controls", async () => {
    h.canWrite = false; h.rows = [voucher()]; await render();
    expect(host.querySelector(".pv-form")).toBeNull(); expect(host.textContent).toContain("Read only");
    expect(host.textContent).toContain("does not settle debt");
    expect(host.querySelector("tbody tr")?.textContent).toContain("Increases the till balance");
    expect(h.create).not.toHaveBeenCalled(); expect(h.reverse).not.toHaveBeenCalled();
  });
});
