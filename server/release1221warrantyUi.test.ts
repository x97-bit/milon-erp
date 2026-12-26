/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WarrantyVerify from "@/pages/WarrantyVerify";
import { loadSorani } from "@/lib/sorani";

let root: Root;
let container: HTMLDivElement;
const fetchMock = vi.fn();
const number = "WR-2026-0001";
const key = "synthetic_signed_key_123456789";
function result(status: string) {
  return { success: true, verified: true, warranty: { warrantyNumber: number, status, warrantyType: "screen", startDate: "2026-12-01", endDate: "2027-01-01", durationDays: 31, daysRemaining: 11, isActive: false }, store: { name: "Synthetic store" } };
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
  window.history.replaceState(null, "", `/warranty/verify?wn=${number}&k=${key}`);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  // Clear the provider's shared in-memory Kurdish preference through its real
  // selector before unmount; clearing localStorage alone does not reset it.
  const language = container.querySelector<HTMLSelectElement>("[data-language-choice] select");
  if (language) await act(async () => {
    language.value = "en";
    language.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function mount(locale: string, status = "claimed") {
  localStorage.setItem("milon-public-language", locale);
  if (locale === "ckb") await loadSorani();
  fetchMock.mockResolvedValue({ ok: true, json: async () => result(status) });
  await act(async () => root.render(createElement(WarrantyVerify)));
}

describe("release1221 warranty QR presentation", () => {
  it.each([
    ["ar", "الضمان مستخدم", "rtl"],
    ["en", "Warranty claimed", "ltr"],
    ["ckb", "گەرەنتی بەکارهاتووە", "rtl"],
  ])("labels claimed warranty in %s instead of inventing expiry and preserves signed QR", async (locale, label, direction) => {
    await mount(locale);
    expect(container.querySelector("h2")?.textContent).toBe(label);
    expect(container.querySelector("dl")?.textContent).toContain("2027-01-01");
    expect(container.querySelector('[data-milon-page="WarrantyVerify"]')?.getAttribute("lang")).toBe(locale);
    expect(container.querySelector('[data-milon-page="WarrantyVerify"]')?.getAttribute("dir")).toBe(direction);
    expect(fetchMock.mock.calls).toEqual([[`/api/public/warranty/verify/${number}?k=${key}`]]);
    expect(container.textContent).not.toContain("Warranty expired");
    expect(container.textContent).not.toContain("الضمان منتهٍ");
  });
  it("does not describe an unknown inactive status as expiry", async () => {
    await mount("en", "returned");
    expect(container.querySelector("h2")?.textContent).toBe("Warranty inactive");
    expect(container.textContent).not.toContain("Warranty expired");
  });
  it("never sends the original QR key when the customer edits the warranty number", async () => {
    await mount("en");
    const input = container.querySelector<HTMLInputElement>("#warranty-verify-number")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "WR-2026-0002");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Verify the warranty"]')!;
    await act(async () => button.click());
    expect(fetchMock.mock.calls.at(-1)).toEqual(["/api/public/warranty/verify/WR-2026-0002"]);
  });
});
