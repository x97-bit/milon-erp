import type { SalesFormData } from "@/types/sales";

const MAX_LINES = 200;
export type SaleAttempt = { fingerprint: string; requestId: string };
export type PendingSale = { data: SalesFormData; inventoryIds: string[] };
export type PosDraft = {
  version: 1; savedAt: number; fields: Record<string, unknown>;
  attempt: SaleAttempt | null; pending: PendingSale | null;
};
const POS_DRAFT_PREFIX = "xm:pos-draft:v1:";
const MAX_DRAFT_BYTES = 250_000;
export function posDraftKey(scope: string, tabId: string) { return `${POS_DRAFT_PREFIX}${encodeURIComponent(scope)}:${tabId}`; }
export function readPosDraft(key: string): PosDraft | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw || raw.length > MAX_DRAFT_BYTES) return null;
    const draft = JSON.parse(raw) as PosDraft;
    if (draft.version !== 1 || !draft.fields || !Array.isArray(draft.fields.selectedItems) || draft.fields.selectedItems.length > MAX_LINES) return null;
    if (!Number.isFinite(draft.savedAt) || draft.savedAt > Date.now() + 60_000) return null;
    if (draft.fields.selectedItems.some(item => !item || typeof item !== "object" || typeof item.inventoryId !== "string" || !Number.isFinite(item.priceDinar) || !Number.isInteger(item.quantity ?? 1) || (item.quantity ?? 1) < 1)) return null;
    if (!draft.pending && Date.now() - draft.savedAt > 7 * 86_400_000) return null;
    if (draft.pending && (!draft.attempt?.requestId || draft.pending.data.requestId !== draft.attempt.requestId || !Array.isArray(draft.pending.inventoryIds))) return null;
    return draft;
  } catch { return null; }
}
export function writePosDraft(key: string, draft: PosDraft): boolean {
  try {
    const value = JSON.stringify(draft);
    if (value.length > MAX_DRAFT_BYTES) return false;
    localStorage.setItem(key, value);
    return localStorage.getItem(key) === value;
  } catch { return false; }
}
export function recoverablePosDrafts(scope: string, currentKey: string): Array<{ key: string; draft: PosDraft }> {
  try {
    const prefix = `${POS_DRAFT_PREFIX}${encodeURIComponent(scope)}:`;
    return Object.keys(localStorage).filter(key => key.startsWith(prefix) && key !== currentKey).flatMap(key => {
      const draft = readPosDraft(key);
      const lease = Number(localStorage.getItem(`xm:pos-lease:${key}`) || 0);
      // Live tabs retain their own workspace. A crashed application becomes
      // recoverable after its short lease expires; nothing auto-submits.
      if (!draft || Date.now() - lease < 45_000 || (!draft.pending && !(draft.fields.selectedItems as unknown[]).length)) return [];
      return [{ key, draft }];
    }).sort((a, b) => b.draft.savedAt - a.draft.savedAt).slice(0, 10);
  } catch { return []; }
}
export function posTabId(scope: string) {
  try {
    let id = sessionStorage.getItem("xm:pos-tab:v1");
    // Browsers may clone sessionStorage when duplicating a tab. A live lease
    // makes the clone a new workspace instead of sharing an invoice identity.
    if (id && Date.now() - Number(localStorage.getItem(`xm:pos-lease:${posDraftKey(scope, id)}`) || 0) < 45_000) id = null;
    if (!id) { id = crypto.randomUUID(); sessionStorage.setItem("xm:pos-tab:v1", id); }
    return id;
  } catch { return crypto.randomUUID(); }
}
