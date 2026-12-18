/* @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from "vitest";
import { clearSupportDraftMemory, verifySupportDraftAccount, writeSupportDraft, selectSupportDraftTicket, clearSentSupportDraft } from "../client/src/lib/supportDraftMemory";
import { notifyAdminSessionFailure, publishSessionChange } from "../client/src/lib/sessionEvents";
const a = { openId: "a", storeId: "platform", role: "admin" };
beforeEach(clearSupportDraftMemory);
describe("B4 memory-only scoped support draft", () => {
  it("requires verified account, scopes ticket, and expires after twenty idle minutes", () => {
    expect(writeSupportDraft("unverified", "t1", "private")).toBeUndefined();
    const verified = verifySupportDraftAccount(a);
    writeSupportDraft(verified.account, "t1", "private"); selectSupportDraftTicket(verified.account, "t1");
    expect(verifySupportDraftAccount(a).drafts.t1.message).toBe("private");
    expect(verifySupportDraftAccount(a, Date.now() + 20 * 60_000 + 1).drafts).toEqual({});
  });
  it("clears all drafts on account, store or role change and logout hint", () => {
    for (const next of [{ ...a, openId: "b" }, { ...a, storeId: "other" }, { ...a, role: "user" }]) {
      const verified = verifySupportDraftAccount(a); writeSupportDraft(verified.account, "t1", "private");
      expect(verifySupportDraftAccount(next).drafts).toEqual({});
    }
    const verified = verifySupportDraftAccount(a); writeSupportDraft(verified.account, "t1", "private");
    publishSessionChange(); expect(verifySupportDraftAccount(a).drafts).toEqual({});
  });
  it("retains during unavailable verification but wipes revoked identity even while page is unmounted", () => {
    const verified = verifySupportDraftAccount(a); writeSupportDraft(verified.account, "t1", "private");
    notifyAdminSessionFailure("unavailable"); expect(verifySupportDraftAccount(a).drafts.t1.message).toBe("private");
    notifyAdminSessionFailure("unauthenticated"); expect(verifySupportDraftAccount(a).drafts).toEqual({});
  });
  it("reuses request key only for same text and never clears a newer or different-ticket draft", () => {
    const verified = verifySupportDraftAccount(a);
    const first = writeSupportDraft(verified.account, "t1", "old")!;
    expect(writeSupportDraft(verified.account, "t1", "old")?.requestId).toBe(first.requestId);
    const newer = writeSupportDraft(verified.account, "t1", "new")!;
    writeSupportDraft(verified.account, "t2", "other"); clearSentSupportDraft(verified.account, "t1", first.requestId);
    expect(verifySupportDraftAccount(a).drafts.t1.message).toBe("new");
    clearSentSupportDraft(verified.account, "t1", newer.requestId);
    expect(verifySupportDraftAccount(a).drafts.t1).toBeUndefined();
    expect(verifySupportDraftAccount(a).drafts.t2.message).toBe("other");
  });
  it("bounds retained drafts to twenty tickets without persistent storage", () => {
    const verified = verifySupportDraftAccount(a);
    for (let i = 0; i < 25; i++) writeSupportDraft(verified.account, `t${i}`, "private");
    expect(Object.keys(verifySupportDraftAccount(a).drafts)).toHaveLength(20);
    expect(localStorage.getItem("private")).toBeNull(); expect(sessionStorage.length).toBe(0);
  });
});
