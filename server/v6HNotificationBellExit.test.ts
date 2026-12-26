/* @vitest-environment jsdom */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Install before Framer Motion is imported: retain or finish an exit explicitly,
// without replacing AnimatePresence, motion, Radix, or the application component.
const frames = vi.hoisted(() => {
  let sequence = 0;
  let now = 0;
  const pending = new Map<number, FrameRequestCallback>();
  const request = (callback: FrameRequestCallback) => {
    pending.set(++sequence, callback);
    return sequence;
  };
  const cancel = (id: number) => { pending.delete(id); };
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  return {
    request, cancel, now: () => now,
    advance() {
      now += 20;
      const callbacks = [...pending.values()];
      pending.clear();
      callbacks.forEach(callback => callback(now));
    },
  };
});

import { v6HNotificationBellHarness as bell } from "./notificationBellHrDialog.browser.test";

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", frames.request);
  vi.stubGlobal("cancelAnimationFrame", frames.cancel);
  vi.spyOn(performance, "now").mockImplementation(frames.now);
});

async function advanceFrames(count = 25) {
  for (let index = 0; index < count; index++) {
    await act(async () => frames.advance());
  }
}

async function openAnimatedPanel() {
  await bell.renderAndOpen({ language: "en" });
  await advanceFrames();
  const panel = bell.panel();
  expect(panel?.isConnected).toBe(true);
  expect(panel?.style.opacity).toBe("1");
  expect(panel?.hasAttribute("inert")).toBe(false);
  expect(panel?.getAttribute("aria-hidden")).toBeNull();
  expect(panel?.getAttribute("data-notification-panel")).toBe("open");
  return panel!;
}

function expectRetainedExit(panel: HTMLElement) {
  // This assertion cannot pass by racing to unmount: frames are paused.
  expect(panel.isConnected).toBe(true);
  expect(bell.panel()).toBe(panel);
  bell.expectPanelClosed();
  expect(panel.hasAttribute("inert")).toBe(true);
  expect(panel.getAttribute("aria-hidden")).toBe("true");
  expect(panel.getAttribute("data-notification-panel")).toBe("closed");
}

async function expectCompletedExit(panel: HTMLElement) {
  await advanceFrames();
  expect(panel.isConnected).toBe(false);
  expect(bell.panel()).toBeNull();
  bell.expectPanelClosed();
}

describe("V6 H retained and completed notification exits", () => {
  it("removes retained Escape controls from interaction and accessibility before frames, then completes removal", async () => {
    const panel = await openAnimatedPanel();
    const filter = bell.buttonWithText("Finance");
    expect(filter).toBeTruthy();
    filter!.focus();
    expect(document.activeElement).toBe(filter);
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => filter!.dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(bell.trigger());
    expectRetainedExit(panel);
    await expectCompletedExit(panel);
    expect(document.activeElement).toBe(bell.trigger());
  });

  it("restores interaction when reopened during an unfinished exit and closes again safely", async () => {
    const panel = await openAnimatedPanel();
    await act(async () => bell.trigger()!.click());
    expectRetainedExit(panel);
    await act(async () => bell.trigger()!.click());
    expect(bell.trigger()?.getAttribute("aria-expanded")).toBe("true");
    expect(bell.panel()?.hasAttribute("inert")).toBe(false);
    expect(bell.panel()?.getAttribute("aria-hidden")).toBeNull();
    expect(bell.panel()?.getAttribute("data-notification-panel")).toBe("open");
    await advanceFrames();
    const reopened = bell.panel()!;
    bell.buttonWithText("Finance")!.focus();
    expect(document.activeElement).toBe(bell.buttonWithText("Finance"));
    await act(async () => bell.trigger()!.click());
    expectRetainedExit(reopened);
    await expectCompletedExit(reopened);
  });

  it("keeps outside-pointer focus while making the retained panel inaccessible", async () => {
    const panel = await openAnimatedPanel();
    const outside = document.createElement("button");
    outside.textContent = "V6 outside destination";
    document.body.appendChild(outside);
    outside.focus();
    await act(async () => outside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expectRetainedExit(panel);
    expect(document.activeElement).toBe(outside);
    await expectCompletedExit(panel);
    expect(document.activeElement).toBe(outside);
    expect(document.activeElement).not.toBe(bell.trigger());
  });

  it.each(["close button", "Escape"] as const)("closes the real HR dialog by %s and returns to the bell without reactivating its exiting panel", async method => {
    bell.mocks.allowed = new Set(["hrEmployees", "hrAdvances"]);
    const panel = await openAnimatedPanel();
    const row = bell.buttonWithText("تمت الموافقة على سلفتك");
    expect(row).toBeTruthy();
    row!.focus();
    await act(async () => row!.click());
    expect(bell.mocks.navigate).not.toHaveBeenCalled();
    expect(bell.mocks.hrMarkRead).toHaveBeenCalledWith({ ids: ["h1"] });
    expect(bell.mocks.advanceGet).toHaveBeenCalledWith({ id: "adv-1" });
    expectRetainedExit(panel);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).toBeTruthy();
    // This Radix version isolates the background via hideOthers rather than
    // emitting aria-modal. Check its actual modal accessibility behavior.
    expect(bell.trigger()?.closest('[aria-hidden="true"]')).toBeTruthy();
    expect(dialog?.closest('[aria-hidden="true"]')).toBeNull();
    expect(document.getElementById(dialog?.getAttribute("aria-labelledby") ?? "")?.textContent).toContain("تمت الموافقة على سلفتك");
    expect(dialog?.contains(document.activeElement)).toBe(true);
    await act(async () => {
      if (method === "Escape") dialog!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      else {
        const close = dialog!.querySelector<HTMLButtonElement>('button[data-slot="dialog-close"]');
        expect(close).toBeTruthy();
        close!.click();
      }
    });
    await bell.expectDialogClosedWithFocus(bell.trigger());
    expectRetainedExit(panel);
    await expectCompletedExit(panel);
    expect(document.activeElement).toBe(bell.trigger());
    expect(bell.mocks.navigate).not.toHaveBeenCalled();
  });
});
