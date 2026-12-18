// @vitest-environment jsdom
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger,
  useDialogComposition,
} from "@/components/ui/dialog";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
let opener: HTMLButtonElement;
let originalUrl: string;
const tick = async () => {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
};
const render = async (node: React.ReactNode) => {
  await act(async () => { root.render(node); });
  await tick();
};
const content = (id: string, props: Partial<React.ComponentProps<typeof DialogContent>> = {}, children?: React.ReactNode) =>
  h(DialogContent, { "data-testid": id, ...props } as React.ComponentProps<typeof DialogContent>,
    h(DialogTitle, null, id), h(DialogDescription, null, "Dialog test"),
    h("input", { "aria-label": `${id} input`, defaultValue: "draft" }), children);
const single = (open: boolean, props: Partial<React.ComponentProps<typeof DialogContent>> = {}) =>
  h(Dialog, { open }, content("form", props));
const input = (id = "form") => document.querySelector<HTMLInputElement>(`[aria-label="${id} input"]`)!;

beforeEach(() => {
  originalUrl = location.href;
  container = document.createElement("div");
  opener = document.createElement("button");
  opener.textContent = "exact opener";
  document.body.append(container, opener);
  root = createRoot(container);
  // jsdom has no layout. Supply geometry only; CSS visibility/inert guards remain real.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function () {
    return [new DOMRect(0, 0, 100, 30)] as unknown as DOMRectList;
  });
  opener.focus();
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  await tick();
  vi.restoreAllMocks();
  history.replaceState(null, "", originalUrl);
  document.body.innerHTML = "";
});

describe("shared dialog exact-opener fallback (real Radix)", () => {
  it("keeps native triggerless form input autofocus and typed input, then restores the exact opener without scrolling", async () => {
    await render(single(true));
    const field = input();
    expect(document.activeElement).toBe(field);
    field.value = "edited financial draft";
    await render(single(true));
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("edited financial draft");
    const focus = vi.spyOn(opener, "focus");
    await render(single(false));
    expect(document.activeElement).toBe(opener);
    expect(focus).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("preserves semantic trigger priority even when a different element had focus before a programmatic opening", async () => {
    const scene = (open: boolean) => h(Dialog, { open },
      h(DialogTrigger, { id: "semantic-trigger" }, "Native trigger"), content("form"));
    await render(scene(false));
    const trigger = document.getElementById("semantic-trigger")!;
    opener.focus();
    await render(scene(true));
    const fallback = vi.spyOn(opener, "focus");
    await render(scene(false));
    expect(document.activeElement).toBe(trigger);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("lets explicit open and close preventDefault callbacks own heading focus and restoration", async () => {
    const open = vi.fn((event: Event) => {
      event.preventDefault();
      document.getElementById("consumer-heading")!.focus();
    });
    const close = vi.fn((event: Event) => { event.preventDefault(); });
    const scene = (visible: boolean) => h(Dialog, { open: visible }, content("form", {
      onOpenAutoFocus: open, onCloseAutoFocus: close,
    }, h("h3", { id: "consumer-heading", tabIndex: -1 }, "Consumer heading")));
    await render(scene(true));
    expect(document.activeElement?.id).toBe("consumer-heading");
    expect(open).toHaveBeenCalledOnce();
    const focus = vi.spyOn(opener, "focus");
    await render(scene(false));
    expect(close).toHaveBeenCalledOnce();
    expect(focus).not.toHaveBeenCalled();
  });

  it("still calls non-cancelling consumer callbacks once and supplements native restoration", async () => {
    const open = vi.fn();
    const close = vi.fn();
    const props = { onOpenAutoFocus: open, onCloseAutoFocus: close };
    await render(single(true, props));
    expect(document.activeElement).toBe(input());
    await render(single(false, props));
    expect(open).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(opener);
  });

  it("restores a nested dialog to its exact parent input without escaping the parent", async () => {
    const scene = (outer: boolean, inner: boolean) => h(Dialog, { open: outer },
      content("outer", {}, h(Dialog, { open: inner }, content("inner"))));
    await render(scene(true, false));
    const parentInput = input("outer");
    expect(document.activeElement).toBe(parentInput);
    await render(scene(true, true));
    expect(document.activeElement).toBe(input("inner"));
    const outerFallback = vi.spyOn(opener, "focus");
    await render(scene(true, false));
    expect(document.activeElement).toBe(parentInput);
    expect(outerFallback).not.toHaveBeenCalled();
    await render(scene(false, false));
    expect(document.activeElement).toBe(opener);
  });

  it("does not steal focus during a sibling modal handoff", async () => {
    const scene = (first: boolean, second: boolean) => h(React.Fragment, null,
      h(Dialog, { open: first }, content("first")),
      h(Dialog, { open: second }, content("second")));
    await render(scene(true, false));
    const focus = vi.spyOn(opener, "focus");
    await render(scene(false, true));
    expect(document.activeElement).toBe(input("second"));
    expect(focus).not.toHaveBeenCalled();
    await render(scene(false, false));
    // Second's actual opener belonged to the now-removed first modal, not the page.
    expect(focus).not.toHaveBeenCalled();
  });

  it("does not restore into a closing parent when nested dialogs close together", async () => {
    const scene = (outer: boolean, inner: boolean) => h(Dialog, { open: outer },
      content("outer", {}, h(Dialog, { open: inner }, content("inner"))));
    await render(scene(true, false));
    const parent = input("outer");
    await render(scene(true, true));
    const focus = vi.spyOn(parent, "focus");
    await render(scene(false, false));
    expect(focus).not.toHaveBeenCalled();
  });

  it.each(["removed", "hidden", "disabled", "inert", "aria-hidden", "zero-layout"])(
    "does not invent a fallback when the opener is %s", async kind => {
      await render(single(true));
      if (kind === "removed") opener.remove();
      if (kind === "hidden") opener.style.display = "none";
      if (kind === "disabled") opener.disabled = true;
      if (kind === "inert") opener.setAttribute("inert", "");
      if (kind === "aria-hidden") {
        // Radix owns/removes its temporary aria-hidden on the original body children.
        // A new hidden parent models application-owned hiding that survives cleanup.
        const hiddenContext = document.createElement("div");
        hiddenContext.setAttribute("aria-hidden", "true");
        document.body.append(hiddenContext);
        hiddenContext.append(opener);
      }
      if (kind === "zero-layout") vi.spyOn(opener, "getClientRects").mockReturnValue([] as unknown as DOMRectList);
      const focus = vi.spyOn(opener, "focus");
      await render(single(false));
      expect(focus).not.toHaveBeenCalled();
    }
  );

  it("does not restore across route changes even if a navigation opener stays mounted", async () => {
    await render(single(true));
    history.pushState(null, "", "/different-dialog-test-page");
    const focus = vi.spyOn(opener, "focus");
    await render(single(false));
    expect(focus).not.toHaveBeenCalled();
  });

  it("does not create a page fallback when opened without a focused opener", async () => {
    opener.blur();
    await render(single(true));
    const focus = vi.spyOn(opener, "focus");
    await render(single(false));
    expect(focus).not.toHaveBeenCalled();
  });

  it("leaves non-modal outside interaction handling to Radix", async () => {
    const scene = (open: boolean) => h(Dialog, { open, modal: false }, content("form"));
    await render(scene(true));
    const destination = document.createElement("button");
    document.body.append(destination);
    destination.focus();
    const focus = vi.spyOn(opener, "focus");
    await render(scene(false));
    expect(document.activeElement).toBe(destination);
    expect(focus).not.toHaveBeenCalled();
  });

  it("restores after a controlled content unmount, then captures the next opening's actual opener", async () => {
    await render(single(true));
    await render(null);
    expect(document.activeElement).toBe(opener);
    const nextOpener = document.createElement("button");
    document.body.append(nextOpener);
    nextOpener.focus();
    await render(single(true));
    const previousFocus = vi.spyOn(opener, "focus");
    await render(single(false));
    expect(document.activeElement).toBe(nextOpener);
    expect(previousFocus).not.toHaveBeenCalled();
  });

  it("preserves a consumer's explicit close handoff to another target", async () => {
    const destination = document.createElement("button");
    document.body.append(destination);
    const props = { onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      destination.focus();
    } };
    await render(single(true, props));
    const focus = vi.spyOn(opener, "focus");
    await render(single(false, props));
    expect(document.activeElement).toBe(destination);
    expect(focus).not.toHaveBeenCalled();
  });

  it("does not restore to the page when a custom modal handoff has no focused input", async () => {
    await render(single(true));
    const otherModal = document.createElement("section");
    otherModal.setAttribute("role", "dialog");
    otherModal.setAttribute("aria-modal", "true");
    document.body.append(otherModal);
    const focus = vi.spyOn(opener, "focus");
    await render(single(false));
    expect(focus).not.toHaveBeenCalled();
  });

  it("retains composition Escape protection and ordinary native Escape dismissal", async () => {
    let setComposing: (value: boolean) => void = () => {};
    function CompositionProbe() {
      setComposing = useDialogComposition().setComposing;
      return null;
    }
    const changed = vi.fn();
    const escape = vi.fn();
    await render(h(Dialog, { open: true, onOpenChange: changed }, content("form", {
      onEscapeKeyDown: escape,
    }, h(CompositionProbe))));
    setComposing(true);
    await act(async () => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(changed).not.toHaveBeenCalled();
    expect(escape).not.toHaveBeenCalled();
    setComposing(false);
    await act(async () => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(changed).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenCalledWith(false);
    expect(escape).toHaveBeenCalledOnce();
  });
});
