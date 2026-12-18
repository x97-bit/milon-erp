import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import {
  approveNextWorkspacePop,
  clearWorkspaceLeaveGuards,
  confirmWorkspaceLeave,
  installWorkspaceLeaveGuard,
  registerWorkspaceLeaveGuard,
} from "../client/src/lib/navigationLeaveGuard";

function setup() {
  const dom = new JSDOM('<a href="/dashboard"><span>home</span></a>', {
    url: "https://example.invalid/new-sale",
  });
  const w = dom.window;
  vi.stubGlobal("window", w);
  const confirm = vi.spyOn(w, "confirm").mockReturnValue(false);
  const dispose = installWorkspaceLeaveGuard(
    w as unknown as Window & typeof globalThis,
  );
  const click = (extra: Record<string, unknown> = {}) => {
    const e = new w.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ...extra,
    });
    // Keep jsdom from following a permitted link after checking capture.
    let passed = false;
    const el = w.document.querySelector("span")!;
    const visit = (e: Event) => {
      passed = true;
      e.preventDefault();
    };
    el.addEventListener("click", visit);
    el.dispatchEvent(e);
    el.removeEventListener("click", visit);
    return passed;
  };
  return { w, confirm, dispose, click };
}
afterEach(() => {
  clearWorkspaceLeaveGuards();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("workspace draft exit policy", () => {
  it("guards the deepest mounted draft and unregisters independently; no values held by history", () => {
    const r = setup();
    expect(r.click()).toBe(true);
    const stop = registerWorkspaceLeaveGuard("cart");
    const nested = registerWorkspaceLeaveGuard("supplier");
    expect(r.click()).toBe(false);
    expect(r.confirm).toHaveBeenLastCalledWith("supplier");
    nested();
    expect(r.click()).toBe(false);
    expect(r.confirm).toHaveBeenLastCalledWith("cart");
    r.confirm.mockReturnValueOnce(true);
    expect(r.click()).toBe(true);
    stop();
    expect(r.click()).toBe(true);
    expect(JSON.stringify(r.w.history.state)).not.toMatch(/cart|supplier/);
    r.dispose();
    r.w.close();
  });
  it("keeps download/new-tab/modified clicks and hash links native; login transitions never trap an account", () => {
    const r = setup();
    registerWorkspaceLeaveGuard("cart");
    const a = r.w.document.querySelector("a")!;
    expect(r.click({ ctrlKey: true })).toBe(true);
    a.target = "_blank";
    expect(r.click()).toBe(true);
    a.target = "";
    a.setAttribute("download", "");
    expect(r.click()).toBe(true);
    a.removeAttribute("download");
    a.href = "#receipt";
    expect(r.click()).toBe(true);
    expect(confirmWorkspaceLeave("/hr?tab=people", "/hr?tab=shifts")).toBe(
      true,
    );
    expect(confirmWorkspaceLeave("/new-sale", "/login?switchAccount=1")).toBe(
      true,
    );
    expect(confirmWorkspaceLeave("/new-sale", "/agent/login")).toBe(true);
    expect(r.confirm).not.toHaveBeenCalled();
    expect(confirmWorkspaceLeave("/new-sale", "/new-sale?other=1")).toBe(false);
    r.dispose();
    r.w.close();
  });
  it("protects reload only while dirty; forced session cleanup drops stale prompts before redirect", () => {
    const r = setup();
    const unload = () => {
      const e = new r.w.Event("beforeunload", { cancelable: true });
      r.w.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(unload()).toBe(false);
    registerWorkspaceLeaveGuard("cart");
    expect(unload()).toBe(true);
    clearWorkspaceLeaveGuards();
    expect(unload()).toBe(false);
    r.dispose();
    r.w.close();
  });
  it.each([false, true])(
    "native pop before observers: cancel preserves the original index; a confirmed shell back is consumed once (%s)",
    async (shell) => {
      const r = setup();
      r.w.history.pushState({ app: "kept" }, "", "/suppliers");
      r.w.dispatchEvent(new r.w.Event("pushState"));
      const stop = registerWorkspaceLeaveGuard("draft");
      if (shell) approveNextWorkspacePop("/suppliers", "/new-sale");
      let observed = 0;
      r.w.addEventListener("popstate", () => {
        observed++;
      });
      const len = r.w.history.length;
      r.w.history.back();
      await vi.waitFor(() => expect(observed).toBe(1));
      expect(r.w.location.pathname).toBe(shell ? "/new-sale" : "/suppliers");
      expect(r.confirm).toHaveBeenCalledTimes(shell ? 0 : 1);
      expect(r.w.history.length).toBe(len);
      if (!shell) expect(r.w.history.state.app).toBe("kept");
      stop();
      r.dispose();
      r.w.close();
    },
  );
});
