/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WarrantyVerify from "@/pages/WarrantyVerify";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
let pending: Array<{ resolve: (response: Response) => void; reject: (error: Error) => void }>;
const fetchMock = vi.fn();
const syntheticNumber = "WR-2026-1234";
const verified = {
  success: true,
  verified: true,
  warranty: {
    warrantyNumber: syntheticNumber,
    status: "active",
    warrantyType: "comprehensive",
    startDate: "2026-11-01",
    endDate: "2026-12-01",
    durationDays: 30,
    daysRemaining: 10,
    isActive: true,
  },
  store: { name: "متجر صناعي Synthetic Store اسم طويل للاختبار فقط" },
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  pending = [];
  fetchMock.mockReset().mockImplementation(() => new Promise<Response>((resolve, reject) => {
    pending.push({ resolve, reject });
  }));
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
  window.history.replaceState(null, "", "/warranty/verify");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function mount(strict = false) {
  await act(async () => root.render(strict ? createElement(React.StrictMode, null, createElement(WarrantyVerify)) : createElement(WarrantyVerify)));
}
function field() { return container.querySelector<HTMLInputElement>("#warranty-verify-number")!; }
function verifyButton() { return Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(button => button.getAttribute("aria-label")?.includes("الضمان") || button.getAttribute("aria-label")?.includes("warranty"))!; }
async function enter(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function clickVerify() { await act(async () => verifyButton().click()); }
async function finish(data: object, ok = true) {
  await act(async () => pending.at(-1)!.resolve({ ok, json: async () => data } as Response));
}

describe("WarrantyVerify v8 focused read and presentation semantics", () => {
  it("awaits the read, blocks repeated Enter even before pending renders, and retains the draft on transport rejection", async () => {
    await mount();
    expect(container.querySelector('label[for="warranty-verify-number"]')?.textContent).toContain("رقم الضمان");
    expect(field().getAttribute("aria-describedby")).toBe("warranty-verify-help");
    expect(verifyButton().disabled).toBe(true);
    await enter(`  ${syntheticNumber}  `);
    await act(async () => {
      verifyButton().click();
      field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(fetchMock.mock.calls).toEqual([[`/api/public/warranty/verify/${syntheticNumber}`]]);
    expect(field().readOnly).toBe(true);
    expect(verifyButton().disabled).toBe(true);
    expect(container.querySelector('[role="status"]')?.getAttribute("aria-busy")).toBe("true");
    expect(container.textContent).not.toContain("الضمان ساري");
    await act(async () => field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => pending[0].reject(new Error("Synthetic network rejection")));
    expect(field().value).toBe(`  ${syntheticNumber}  `);
    expect(field().readOnly).toBe(false);
    expect(container.textContent).toContain("تعذر التحقق الآن");
    expect(container.textContent).toContain("لم يتم تأكيد حالة الضمان");
    expect(container.textContent).not.toContain("لم يتم العثور");
    expect(container.textContent).not.toContain("الضمان ساري");
    expect(container.querySelector('[role="status"]')?.getAttribute("aria-busy")).toBe("false");
    await clickVerify();
    expect(fetchMock.mock.calls).toEqual([[`/api/public/warranty/verify/${syntheticNumber}`], [`/api/public/warranty/verify/${syntheticNumber}`]]);
  });

  it("labels the previous result after editing, keeps full values, and only shows the new result after its read resolves", async () => {
    await mount();
    await enter(syntheticNumber);
    await clickVerify();
    await finish(verified);
    expect(container.textContent).toContain("الضمان ساري");
    expect(container.querySelector("dl")?.textContent).toContain(verified.store.name);
    expect(container.querySelector("dd")?.textContent?.trim()).toBe(syntheticNumber);
    await enter("WR-2026-5678");
    expect(container.textContent).toContain("هذه نتيجة الرقم السابق");
    expect(container.querySelector("#warranty-verify-result bdi")?.textContent).toBe(syntheticNumber);
    await clickVerify();
    expect(fetchMock.mock.calls.at(-1)).toEqual(["/api/public/warranty/verify/WR-2026-5678"]);
    expect(container.textContent).not.toContain("الضمان ساري");
    expect(container.querySelector("#warranty-verify-result bdi")?.textContent).toBe("WR-2026-5678");
    await finish({ success: false, verified: false, error: "تعذر التحقق من رقم الضمان" });
    expect(container.textContent).toContain("لم يتم تأكيد الضمان");
    expect(container.textContent).not.toContain("تعذر التحقق الآن");
    expect(container.textContent).not.toContain("هذه نتيجة الرقم السابق");
    expect(field().value).toBe("WR-2026-5678");
  });

  it("preserves wn deep-link encoding and starts only one read under StrictMode", async () => {
    const qrNumber = "WR-2026-1234 / صناعي";
    window.history.replaceState(null, "", `/warranty/verify?wn=${encodeURIComponent(qrNumber)}`);
    await mount(true);
    expect(field().value).toBe(qrNumber);
    expect(fetchMock.mock.calls).toEqual([[`/api/public/warranty/verify/${encodeURIComponent(qrNumber)}`]]);
    await finish(verified);
    expect(container.textContent).toContain("الضمان ساري");
    expect(container.querySelector("#warranty-verify-result bdi")?.textContent).toBe(qrNumber);
  });

  it("uses the existing public English preference, keeps server values intact, and distinguishes voided from expired", async () => {
    localStorage.setItem("milon-public-language", "en");
    await mount();
    expect(container.querySelector('[data-milon-page="WarrantyVerify"]')?.getAttribute("dir")).toBe("ltr");
    expect(container.querySelector('[data-milon-page="WarrantyVerify"]')?.getAttribute("lang")).toBe("en");
    expect(container.textContent).toContain("Verify your warranty");
    await enter(syntheticNumber);
    await clickVerify();
    await finish({ ...verified, warranty: { ...verified.warranty, status: "voided", isActive: false } });
    expect(container.textContent).toContain("Warranty voided");
    expect(container.textContent).toContain("Comprehensive");
    expect(container.querySelector("dl")?.textContent).toContain(verified.store.name);
    expect(container.querySelector("dl")?.textContent).toContain(verified.warranty.startDate);
    await clickVerify();
    await finish({ ...verified, warranty: { ...verified.warranty, status: "expired", isActive: false } });
    expect(container.textContent).toContain("Warranty expired");
    expect(localStorage.getItem("milon-public-language")).toBe("en");
  });

  it("treats a failed HTTP response as unavailable rather than a warranty verdict, while preserving the draft", async () => {
    localStorage.setItem("milon-public-language", "en");
    await mount();
    await enter(syntheticNumber);
    await clickVerify();
    await finish({}, false);
    expect(container.textContent).toContain("Unable to verify right now");
    expect(container.textContent).not.toContain("Warranty not confirmed");
    expect(field().value).toBe(syntheticNumber);
    expect(field().readOnly).toBe(false);
    expect(fetchMock.mock.calls).toEqual([[`/api/public/warranty/verify/${syntheticNumber}`]]);
  });
});
