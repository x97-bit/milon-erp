/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMocks }));
vi.mock("@/lib/trpc", () => ({ trpc: {} }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: vi.fn() }));

import { ExpenseDialog } from "@/pages/Accounting";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
function deferred() {
  let resolve!: (value?: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function renderDialog(
  props: React.ComponentProps<typeof ExpenseDialog>,
  language: "ar" | "en" = "ar"
) {
  localStorage.setItem("milon-workspace-locale", language);
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () =>
    root!.render(
      createElement(
        WorkspaceLocaleProvider,
        null,
        createElement(ExpenseDialog, props)
      )
    )
  );
}
async function changeInput(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function submitTwice() {
  const form = document.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true })
    );
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true })
    );
  });
}
const value = (id: string) =>
  (document.getElementById(id) as HTMLInputElement).value;

beforeEach(() => {
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Workspace v8 Accounting expense draft", () => {
  it("awaits the existing payload, blocks duplicate submit and dismissal, and preserves all fields on rejection", async () => {
    const pending = deferred();
    const save = vi.fn(() => pending.promise);
    const close = vi.fn();
    await renderDialog(
      { open: true, onClose: close, onSubmit: save, isLoading: false },
      "en"
    );
    await changeInput("expense-description", "Synthetic expense");
    await changeInput("expense-amount", "1500");
    await changeInput("expense-date", "2026-11-20");
    await changeInput("expense-notes", "Synthetic note");
    await submitTwice();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({
      category: "other",
      description: "Synthetic expense",
      amountDinar: 1500,
      expenseDate: "2026-11-20",
      paymentMethod: "cash",
      notes: "Synthetic note",
    });
    expect(document.querySelector("form")!.getAttribute("aria-busy")).toBe(
      "true"
    );
    expect(
      document.querySelector<HTMLFieldSetElement>("fieldset")!.disabled
    ).toBe(true);
    expect(
      document.querySelector<HTMLButtonElement>('button[type="submit"]')!
        .disabled
    ).toBe(true);
    expect(document.querySelector('[data-slot="dialog-close"]')).toBeNull();
    const cancel = [...document.querySelectorAll("button")].find(
      button => button.textContent === "Cancel"
    )!;
    expect(cancel.disabled).toBe(true);
    await act(async () => {
      cancel.click();
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      );
    });
    expect(close).not.toHaveBeenCalled();
    expect(value("expense-description")).toBe("Synthetic expense");
    expect(value("expense-amount")).toBe("1500");
    await act(async () =>
      pending.reject(new Error("Synthetic write rejected"))
    );
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(
      "Synthetic write rejected"
    );
    expect(value("expense-description")).toBe("Synthetic expense");
    expect(value("expense-amount")).toBe("1500");
    expect(value("expense-date")).toBe("2026-11-20");
    expect(value("expense-notes")).toBe("Synthetic note");
    expect(document.querySelector("form")!.getAttribute("aria-busy")).toBe(
      "false"
    );
    expect(
      document.querySelector<HTMLFieldSetElement>("fieldset")!.disabled
    ).toBe(false);
    expect(toastMocks.success).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it("clears only a successfully confirmed add draft and keeps cancellation drafts on reopen", async () => {
    const pending = deferred();
    const save = vi.fn(() => pending.promise);
    const props = {
      open: true,
      onClose: vi.fn(),
      onSubmit: save,
      isLoading: false,
    };
    await renderDialog(props);
    await changeInput("expense-description", "Synthetic draft");
    await changeInput("expense-amount", "2000");
    await renderDialog({ ...props, open: false });
    await renderDialog(props);
    expect(value("expense-description")).toBe("Synthetic draft");
    expect(value("expense-amount")).toBe("2000");
    await submitTwice();
    expect(value("expense-amount")).toBe("2000");
    await act(async () => pending.resolve());
    expect(value("expense-description")).toBe("");
    expect(value("expense-amount")).toBe("");
    expect(value("expense-notes")).toBe("");
    await renderDialog({ ...props, open: false });
    await renderDialog(props);
    expect(value("expense-amount")).toBe("");
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("does not clear an existing edit identity after its confirmed request", async () => {
    const initialData = {
      category: "rent",
      description: "Synthetic rent",
      amountDinar: 3000,
      expenseDate: "2026-11-19",
      paymentMethod: "transfer",
      notes: "Synthetic edit",
    };
    const save = vi.fn().mockResolvedValue(undefined);
    await renderDialog({
      open: true,
      onClose: vi.fn(),
      onSubmit: save,
      isLoading: false,
      initialData,
    });
    await submitTwice();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(initialData);
    expect(value("expense-amount")).toBe("3000");
    expect(value("expense-description")).toBe("Synthetic rent");
  });

  it.each(["ar", "en"] as const)(
    "links amount errors and preserves field order in %s",
    async language => {
      const save = vi.fn().mockResolvedValue(undefined);
      await renderDialog(
        { open: true, onClose: vi.fn(), onSubmit: save, isLoading: false },
        language
      );
      const dialog = document.querySelector('[role="dialog"]')!;
      expect(dialog.getAttribute("dir")).toBe(
        language === "ar" ? "rtl" : "ltr"
      );
      expect(
        [...dialog.querySelectorAll("input, [role=combobox]")].map(
          input => input.id
        )
      ).toEqual([
        "expense-category",
        "expense-description",
        "expense-amount",
        "expense-date",
        "expense-payment-method",
        "expense-notes",
      ]);
      await changeInput("expense-amount", "0");
      await submitTwice();
      expect(save).not.toHaveBeenCalled();
      expect(
        document.getElementById("expense-amount")!.getAttribute("aria-invalid")
      ).toBe("true");
      expect(
        document
          .getElementById("expense-amount")!
          .getAttribute("aria-describedby")
      ).toBe("expense-amount-error");
      expect(document.activeElement?.id).toBe("expense-amount");
      expect(document.getElementById("expense-amount-error")!.textContent).toBe(
        language === "ar"
          ? "الرجاء إدخال مبلغ صحيح"
          : "Enter a valid positive amount"
      );
    }
  );
});
