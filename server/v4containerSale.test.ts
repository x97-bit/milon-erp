/* @vitest-environment jsdom */
// Offline domain boundary tests; all financial transport calls are synthetic.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useV4containerSaleSubmission } from "@/hooks/v4containerSaleSubmission";
import { posDraftKey, readPosDraft, writePosDraft, recoverablePosDrafts, type PendingSale } from "@/hooks/v4containerPosDraft";
import type { SalesFormData } from "@/types/sales";

const draft = (): PendingSale => ({
  data: { requestId: "original-reference", sellerName: "Cashier", customerName: "", guest: true, item: "Accessory", color: "", imei: "", priceDinar: 1500, priceUSD: 0, saleDate: "2026-12-24", warrantyPeriod: "none", warrantyDays: 0, saleType: "partial", paymentMethod: "electronic", paymentReference: "REF-ORIGINAL", paidNow: 500, items: [{ inventoryId: "stock-original", priceDinar: 750, quantity: 2 }] } as SalesFormData,
  inventoryIds: ["stock-original"],
});
function fixture() {
  const pendingRef = { current: draft() as PendingSale | null };
  const submittingRef = { current: false };
  const receipt = vi.fn().mockResolvedValue({ state: "unknown" });
  const input = {
    onSubmit: vi.fn().mockResolvedValue(false), liveSession: vi.fn(() => true), canAddSale: true,
    pendingRef, submittingRef, setPendingSale: vi.fn(), persistDraft: vi.fn(() => true), setIsSubmitting: vi.fn(),
    recoveryConflict: false, setReconciling: vi.fn(), setRecoveryMessage: vi.fn(), setRecoveryConflict: vi.fn(),
    resetInvoice: vi.fn(() => { pendingRef.current = null; }), setPrompt: vi.fn(),
    utils: { client: { sales: { receiptStatus: { query: receipt } } } } as any,
    stockQuery: { refetch: vi.fn() }, tillGate: { refetch: vi.fn() }, text: (_ar: string, en: string) => en,
  };
  return { input, receipt, ...useV4containerSaleSubmission(input) };
}
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.spyOn(navigator, "onLine", "get").mockReturnValue(true); });

describe("XM-14-03 sale financial submission and durable recovery boundary", () => {
  it.each(["BAD_REQUEST", "CONFLICT", "NOT_FOUND", "FORBIDDEN", "UNAUTHORIZED", "PRECONDITION_FAILED"])("clears only definitive %s refusal while preserving the exact submitted draft", async code => {
    const f = fixture(); const saved = f.input.pendingRef.current!; const before = structuredClone(saved);
    f.input.submittingRef.current = true; f.input.onSubmit.mockRejectedValue({ data: { code } });
    expect(await f.dispatchSale(saved.data, saved.inventoryIds)).toBe(false);
    expect(f.input.pendingRef.current).toBeNull(); expect(f.input.setPendingSale).toHaveBeenCalledWith(null);
    expect(f.input.persistDraft).toHaveBeenCalledWith(null); expect(saved).toEqual(before);
    expect(f.input.submittingRef.current).toBe(false); expect(f.input.setIsSubmitting).toHaveBeenCalledWith(false);
    expect(f.input.resetInvoice).not.toHaveBeenCalled();
  });
  it.each([new Error("connection lost after possible commit"), { data: { code: "INTERNAL_SERVER_ERROR" } }, null])("retains an uncertain original operation for reconciliation, not a second sale (%j)", async error => {
    const f = fixture(); const original = f.input.pendingRef.current!;
    if (error) f.input.onSubmit.mockRejectedValue(error);
    expect(await f.dispatchSale(original.data, original.inventoryIds)).toBe(false);
    expect(f.input.pendingRef.current).toBe(original); expect(f.input.persistDraft).not.toHaveBeenCalled();
    expect(f.input.resetInvoice).not.toHaveBeenCalled();
  });
  it("does not clear the old operation on a definitive response after the principal changed", async () => {
    const f = fixture(); const original = f.input.pendingRef.current;
    f.input.liveSession.mockReturnValue(false); f.input.onSubmit.mockRejectedValue({ data: { code: "FORBIDDEN" } });
    await f.dispatchSale(original!.data, original!.inventoryIds);
    expect(f.input.pendingRef.current).toBe(original); expect(f.input.persistDraft).not.toHaveBeenCalled();
  });
  it("checks a committed receipt before retry and performs no second financial write", async () => {
    const f = fixture(); f.receipt.mockResolvedValue({ state: "committed", result: { id: "committed-sale", invoiceNumber: "SN-ORIGINAL" } });
    await f.reconcilePending(true);
    expect(f.receipt.mock.calls[0][0]).toMatchObject({ requestId: "original-reference", paymentReference: "REF-ORIGINAL", paidNow: 500 });
    expect(f.input.onSubmit).not.toHaveBeenCalled(); expect(f.input.resetInvoice).toHaveBeenCalledTimes(1);
    expect(f.input.stockQuery.refetch).toHaveBeenCalledTimes(1); expect(f.input.tillGate.refetch).toHaveBeenCalledTimes(1);
    expect(f.input.setRecoveryMessage).toHaveBeenCalledWith(expect.stringContaining("No second invoice"));
  });
  it("checks without auto-submit and explicit retry sends only the unchanged original payload and identities", async () => {
    const f = fixture(); const original = f.input.pendingRef.current!; const before = structuredClone(original);
    await f.reconcilePending(false); expect(f.input.onSubmit).not.toHaveBeenCalled();
    await f.reconcilePending(true); expect(f.input.onSubmit).toHaveBeenCalledTimes(1);
    expect(f.input.onSubmit.mock.calls[0][0]).toBe(original.data); expect(f.input.onSubmit.mock.calls[0][1]).toBe(original.inventoryIds);
    expect(original).toEqual(before); expect(f.input.pendingRef.current).toBe(original); expect(f.input.resetInvoice).not.toHaveBeenCalled();
  });
  it("allows only one receipt check while in flight and ignores a late result from another session", async () => {
    const f = fixture(); let resolve!: (value: any) => void;
    f.receipt.mockImplementation(() => new Promise(yes => { resolve = yes; }));
    const first = f.reconcilePending(true); await f.reconcilePending(true);
    expect(f.receipt).toHaveBeenCalledTimes(1); expect(f.input.submittingRef.current).toBe(true);
    f.input.liveSession.mockReturnValue(false); resolve({ state: "committed", result: { id: "late-sale" } }); await first;
    expect(f.input.resetInvoice).not.toHaveBeenCalled(); expect(f.input.onSubmit).not.toHaveBeenCalled();
    expect(f.input.submittingRef.current).toBe(false); expect(f.input.setReconciling).toHaveBeenLastCalledWith(false);
  });
  it.each(["offline", "denied", "conflict", "stale", "busy"])("blocks unsafe %s retry without querying or changing the operation", async reason => {
    const f = fixture(); const original = f.input.pendingRef.current;
    if (reason === "offline") vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    if (reason === "denied") f.input.canAddSale = false;
    if (reason === "conflict") f.input.recoveryConflict = true;
    if (reason === "stale") f.input.liveSession.mockReturnValue(false);
    if (reason === "busy") f.input.submittingRef.current = true;
    await useV4containerSaleSubmission(f.input).reconcilePending(true);
    expect(f.receipt).not.toHaveBeenCalled(); expect(f.input.onSubmit).not.toHaveBeenCalled(); expect(f.input.pendingRef.current).toBe(original);
  });
  it("retains the request ID on receipt conflict and never resets or invents an alternate reference", async () => {
    const f = fixture(); f.receipt.mockRejectedValue({ data: { code: "CONFLICT" } });
    await f.reconcilePending(true);
    expect(f.input.setRecoveryConflict).toHaveBeenCalledWith(true); expect(f.input.pendingRef.current!.data.requestId).toBe("original-reference");
    expect(f.input.resetInvoice).not.toHaveBeenCalled(); expect(f.input.onSubmit).not.toHaveBeenCalled();
  });
});

describe("XM-14-03 independently extracted POS draft validation", () => {
  const key = posDraftKey("store-a:user-a", "tab-a");
  const snapshot = () => ({ version: 1 as const, savedAt: Date.now(), fields: { selectedItems: draft().data.items }, attempt: null, pending: null });
  it("round-trips unsent items and refuses corrupt, future-dated and oversized snapshots", () => {
    const saved = snapshot(); expect(writePosDraft(key, saved)).toBe(true); expect(readPosDraft(key)).toEqual(saved);
    for (const raw of ["{broken", JSON.stringify({ ...saved, version: 2 }), JSON.stringify({ ...saved, savedAt: Date.now() + 120000 }), JSON.stringify({ ...saved, fields: { selectedItems: [{ inventoryId: "a", priceDinar: 750, quantity: 0 }] } }), " ".repeat(250001)]) {
      localStorage.setItem(key, raw); expect(readPosDraft(key)).toBeNull();
    }
  });
  it("retains old pending attempts but expires unsent drafts and rejects mismatched request IDs", () => {
    const saved = { ...snapshot(), savedAt: Date.now() - 8 * 86400000 };
    writePosDraft(key, saved); expect(readPosDraft(key)).toBeNull();
    const pending = { ...saved, pending: draft(), attempt: { requestId: "original-reference", fingerprint: "unchanged" } };
    writePosDraft(key, pending); expect(readPosDraft(key)).toEqual(pending);
    writePosDraft(key, { ...pending, attempt: { requestId: "other-reference", fingerprint: "unchanged" } }); expect(readPosDraft(key)).toBeNull();
  });
  it("isolates store/user scope and live tabs and surfaces quota failure instead of claiming persistence", () => {
    writePosDraft(key, snapshot()); localStorage.setItem(`xm:pos-lease:${key}`, String(Date.now()));
    expect(recoverablePosDrafts("store-a:user-a", "current")).toEqual([]);
    localStorage.setItem(`xm:pos-lease:${key}`, "0"); expect(recoverablePosDrafts("store-a:user-a", "current")).toHaveLength(1);
    expect(recoverablePosDrafts("store-b:user-a", "current")).toEqual([]); expect(recoverablePosDrafts("store-a:user-b", "current")).toEqual([]);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); }); expect(writePosDraft(key, snapshot())).toBe(false);
  });
});
