import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearWorkspaceLeaveGuards,
  confirmWorkspaceLeave,
  installWorkspaceLeaveGuard,
  registerWorkspaceHistoryVeto,
  registerWorkspaceLeaveGuard,
} from "../client/src/lib/navigationLeaveGuard";
afterEach(() => {
  clearWorkspaceLeaveGuards();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function rig() {
  const w = new JSDOM("", { url: "https://example.invalid/suppliers" }).window;
  vi.stubGlobal("window", w);
  const confirm = vi.spyOn(w, "confirm").mockReturnValue(false);
  return {
    w,
    confirm,
    install: () =>
      installWorkspaceLeaveGuard(w as unknown as Window & typeof globalThis),
  };
}
describe("combined history and scoped drafts", () => {
  it("can also restore a draft after a rejected Forward into an unmarked pre-bootstrap successor", async () => {
    const { w, confirm, install } = rig();
    w.history.pushState(null, "", "/future");
    w.history.back();
    await vi.waitFor(() => expect(w.location.pathname).toBe("/suppliers"));
    const off = install();
    registerWorkspaceLeaveGuard("draft");
    let seen = 0;
    w.addEventListener("popstate", () => seen++);
    w.history.forward();
    await vi.waitFor(
      () => {
        expect(seen).toBe(1);
        expect(w.location.pathname).toBe("/suppliers");
      },
      { timeout: 1800 },
    );
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(w.history.length).toBe(2);
    off();
    w.close();
  });
  it("rejects even an untagged native predecessor without overwriting, then traverses after discard", async () => {
    const { w, confirm, install } = rig();
    w.history.pushState(null, "", "/settings");
    const off = install();
    registerWorkspaceLeaveGuard("invoice");
    let published = 0;
    w.addEventListener("popstate", () => published++);
    const length = w.history.length;
    w.history.back();
    await vi.waitFor(() => {
      expect(published).toBe(1);
      expect(w.location.pathname).toBe("/settings");
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(w.history.length).toBe(length);
    confirm.mockReturnValue(true);
    w.history.back();
    await vi.waitFor(() => expect(w.location.pathname).toBe("/suppliers"));
    expect(confirm).toHaveBeenCalledTimes(2);
    off();
    w.close();
  });
  it("blocks pending edits without even asking, on anchors and programmatic/native Back; auth is never gated", async () => {
    const { w, install, confirm } = rig();
    const off = install();
    w.history.pushState(null, "", "/hr");
    w.dispatchEvent(new w.Event("pushState"));
    registerWorkspaceLeaveGuard("pending", true);
    expect(confirmWorkspaceLeave("/hr", "/inventory")).toBe(false);
    expect(confirmWorkspaceLeave("/hr", "/login")).toBe(true);
    const a = w.document.createElement("a");
    a.href = "/inventory";
    w.document.body.append(a);
    expect(
      a.dispatchEvent(
        new w.MouseEvent("click", { bubbles: true, cancelable: true }),
      ),
    ).toBe(false);
    let seen = 0;
    w.addEventListener("popstate", () => seen++);
    w.history.back();
    await vi.waitFor(() => {
      expect(seen).toBe(1);
      expect(w.location.pathname).toBe("/hr");
    });
    expect(confirm).not.toHaveBeenCalled();
    off();
    w.close();
  });
  it("lets the HR veto run before pathname subscribers and restores the true previous entry only on approval", async () => {
    const { w, install } = rig();
    w.history.replaceState(null, "", "/hr?tab=attendance");
    const off = install();
    w.history.pushState(null, "", "/hr?tab=people");
    w.dispatchEvent(new w.Event("pushState"));
    const veto = vi.fn(() => false);
    const unregister = registerWorkspaceHistoryVeto(veto);
    let seen = 0;
    w.addEventListener("popstate", () => seen++);
    w.history.back();
    await vi.waitFor(() => {
      expect(seen).toBe(1);
      expect(w.location.search).toBe("?tab=people");
    });
    expect(veto).toHaveBeenCalledTimes(1);
    expect(w.history.length).toBe(2);
    unregister();
    w.history.back();
    await vi.waitFor(() => expect(w.location.search).toBe("?tab=attendance"));
    w.history.forward();
    await vi.waitFor(() => expect(w.location.search).toBe("?tab=people"));
    off();
    w.close();
  });
  it("permits only the retained section/ticket query keys by scope, never arbitrary cross-workspace departures", () => {
    const { w, confirm } = rig();
    registerWorkspaceLeaveGuard("draft");
    expect(
      confirmWorkspaceLeave(
        "/agent/dashboard?section=create",
        "/agent/dashboard?section=clients",
      ),
    ).toBe(true);
    expect(
      confirmWorkspaceLeave(
        "/super-admin/support?ticket=a",
        "/super-admin/support?status=open",
      ),
    ).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(
      confirmWorkspaceLeave(
        "/agent/dashboard?section=create",
        "/agent/dashboard?store=b",
      ),
    ).toBe(false);
    expect(
      confirmWorkspaceLeave("/super-admin/support?ticket=a", "/super-admin"),
    ).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(2);
    w.close();
  });
});
