/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  language: "ar", calls: [] as any[], hold: "", fail: false,
  pending: [] as (() => void)[], error: vi.fn(), retry: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  language: fake.language, isRtl: fake.language === "ar", text: (ar: string, en: string) => fake.language === "ar" ? ar : en,
}) }));
vi.mock("sonner", () => ({ toast: { error: fake.error, success: vi.fn() } }));
vi.mock("@/components/WarrantyCard", () => ({ WarrantyCard: () => null }));
// Only the native presentation of the select is substituted, not the form or inputs.
vi.mock("@/components/maintenance/ServiceNavigation", () => ({
  RequiredServiceSelect: ({ options, value, onValueChange, ...props }: any) => createElement("select", { id: props.id, value, onChange: (e: any) => onValueChange(e.target.value) }, options.map((item: any) => createElement("option", { key: item.value, value: item.value }, item.label))),
  warrantyRepairHref: () => "",
}));
function invoice(index: number) {
  return { id: `sale-${index}`, status: "posted", invoiceNumber: `LAB-${String(index).padStart(4, "0")}`,
    customerName: index === 0 ? "أحمد مختبر" : `GROUP ${index}`, customerPhone: index === 0 ? "07701234567" : "",
    customerProfileId: index === 0 ? "profile-a" : null, saleDate: "2026-12-23", warrantyDays: 30,
    items: [{ productType: "phone", name: `LabPhone ${index}`, imei: `990000${String(index).padStart(4, "0")}` }],
  };
}
vi.mock("@/lib/trpc", () => ({ trpc: { sales: { list: { useQuery: (input: any, options: any) => useQuery({
  queryKey: ["synthetic-warranty-sales", input], enabled: options.enabled,
  // Deliberately retain prior data to prove the production form never offers it.
  placeholderData: (previous: any) => previous,
  queryFn: async () => {
    fake.calls.push({ ...input });
    if (fake.hold === `${input.search}:${input.page}`) await new Promise<void>(resolve => fake.pending.push(resolve));
    if (fake.fail) throw new Error("Synthetic invoice lookup failure");
    const all = Array.from({ length: 101 }, (_, i) => invoice(i));
    const q = input.search.toLowerCase();
    const matches = all.filter(sale => sale.invoiceNumber.toLowerCase().includes(q) || sale.customerName.toLowerCase().includes(q) || sale.items.some(item => item.imei.includes(q)));
    const totalPages = Math.ceil(matches.length / input.limit), page = totalPages ? Math.min(input.page, totalPages) : 1;
    return { items: matches.slice((page - 1) * input.limit, page * input.limit), pagination: { page, totalPages, total: matches.length, limit: input.limit, hasNext: page < totalPages, hasPrev: page > 1 } };
  }, retry: false,
}) } } } }));

import { CreateWarrantyForm } from "@/pages/Warranties";
let host: HTMLDivElement, root: Root, client: QueryClient;
const submit = vi.fn();
beforeEach(() => {
  vi.clearAllMocks(); fake.language = "ar"; fake.calls = []; fake.hold = ""; fake.fail = false; fake.pending = [];
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", () => { throw new Error("Network forbidden"); });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  fake.pending.splice(0).forEach(resolve => resolve());
  await act(async () => root.unmount()); client.clear(); host.remove(); vi.unstubAllGlobals();
});
async function mount(isLoading = false, errorMessage?: string) {
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(CreateWarrantyForm, { onSubmit: submit, isLoading, errorMessage }))));
}
async function wait(ms = 240) { await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); }); }
async function change(id: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function button(label: string) { return [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(label))!; }
async function click(label: string) { const target = button(label); expect(target).toBeDefined(); await act(async () => target.click()); }
function pickerRows() { return [...host.querySelectorAll<HTMLButtonElement>("button")].filter(button => button.textContent?.includes("LAB-")); }
async function search(query: string) { await change("warranty-sale-search", query); await wait(); await wait(20); }
async function send() { await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); }

describe("B4 warranty invoice picker and B1 issuance UX", () => {
  it.each(["LAB-0000", "9900000000"])("finds and selects the 101st/oldest invoice by server search %s and locks linked snapshot identity", async query => {
    await mount(); expect(fake.calls).toEqual([]); expect(button("إنشاء الضمان").disabled).toBe(true);
    await search(query);
    expect(fake.calls.at(-1)).toMatchObject({ search: query, page: 1, limit: 10, status: "posted" });
    expect(pickerRows()).toHaveLength(1); await click("LAB-0000");
    expect(host.textContent).toContain("مرجع البيع المختار: LAB-0000");
    expect(host.querySelector<HTMLInputElement>("#warranty-customer-name")!.readOnly).toBe(true);
    expect(host.querySelector<HTMLInputElement>("#warranty-customer-phone")!.readOnly).toBe(true);
    await change("warranty-customer-name", "باسم مختبر"); await change("warranty-customer-phone", "07709999999");
    await send();
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ saleId: "sale-0", customerName: "أحمد مختبر", customerPhone: "07701234567", deviceImei: "9900000000" }));
    expect(host.querySelector("#warranty-customer-phone")!.getAttribute("dir")).toBe("ltr");
  });
  it("reaches every one of 101 matches, including after ten, without duplicates and with backward navigation", async () => {
    await mount(); await search("LAB-");
    const ids: string[] = [];
    for (let page = 1; page <= 11; page++) {
      ids.push(...pickerRows().map(button => button.textContent!.match(/LAB-\d{4}/)![0]));
      expect(host.textContent).toContain(`الصفحة ${page} / 11`);
      if (page < 11) { await click("التالي"); await wait(20); }
    }
    expect(new Set(ids).size).toBe(101); expect(ids).toHaveLength(101);
    expect(button("التالي").disabled).toBe(true); await click("السابق"); await wait(20);
    expect(host.textContent).toContain("الصفحة 10 / 11");
    await click("LAB-0099"); await send(); expect(submit.mock.calls[0][0].saleId).toBe("sale-99");
  });
  it("hides prior-page placeholder results while the next page is pending", async () => {
    await mount(); await search("LAB-"); fake.hold = "LAB-:2";
    await click("التالي"); await wait(20);
    expect(fake.pending).toHaveLength(1); expect(pickerRows()).toHaveLength(0);
    expect(host.textContent).toContain("جاري البحث"); expect(button("إنشاء الضمان").disabled).toBe(true);
    await act(async () => fake.pending.splice(0).forEach(resolve => resolve())); await wait(20);
    expect(pickerRows()[0].textContent).toContain("LAB-0010");
  });
  it("a changed query immediately clears selection and hides old results until the current server answer arrives", async () => {
    await mount(); await search("LAB-0000"); await click("LAB-0000");
    fake.hold = "LAB-0011:1"; await change("warranty-sale-search", "LAB-0011");
    expect(host.textContent).not.toContain("مرجع البيع المختار"); expect(pickerRows()).toHaveLength(0);
    expect(button("إنشاء الضمان").disabled).toBe(true); await send(); expect(submit).not.toHaveBeenCalled();
    await wait(); expect(fake.pending).toHaveLength(1); expect(pickerRows()).toHaveLength(0);
    await act(async () => fake.pending.splice(0).forEach(resolve => resolve())); await wait(20);
    expect(pickerRows()).toHaveLength(1); await click("LAB-0011");
    await send(); expect(submit.mock.calls[0][0].saleId).toBe("sale-11");
  });
  it("an old response arriving after the query changes cannot replace current options or selection", async () => {
    await mount(); fake.hold = "LAB-0000:1"; await search("LAB-0000");
    expect(fake.pending).toHaveLength(1);
    await search("LAB-0011"); expect(pickerRows()[0].textContent).toContain("LAB-0011");
    await act(async () => fake.pending.splice(0).forEach(resolve => resolve())); await wait(20);
    expect(pickerRows()).toHaveLength(1); expect(pickerRows()[0].textContent).toContain("LAB-0011");
    await click("LAB-0011"); await send(); expect(submit.mock.calls[0][0].saleId).toBe("sale-11");
  });
  it("resetting a broad query on a later page searches the new query from page one", async () => {
    await mount(); await search("LAB-"); await click("التالي"); await wait(20);
    await search("LAB-0000"); expect(fake.calls.at(-1)).toMatchObject({ page: 1, search: "LAB-0000" });
    expect(pickerRows()).toHaveLength(1);
  });
  it("preserves guest editing and prevents manual issuance without a posted invoice", async () => {
    await mount(); await send(); expect(submit).not.toHaveBeenCalled(); expect(fake.error).toHaveBeenCalled();
    await search("LAB-0011"); await click("LAB-0011");
    expect(host.querySelector<HTMLInputElement>("#warranty-customer-name")!.readOnly).toBe(false);
    await change("warranty-customer-name", "ضيف مختبر"); await change("warranty-customer-phone", "07700000000");
    await send(); expect(submit).toHaveBeenCalledWith(expect.objectContaining({ saleId: "sale-11", customerName: "ضيف مختبر", customerPhone: "07700000000" }));
    await change("warranty-sale-search", "another"); await change("warranty-sale-search", "");
    await send(); expect(submit).toHaveBeenCalledTimes(1);
  });
  it("shows empty/error/retry states without exposing prior data and localizes English picker controls", async () => {
    fake.language = "en"; await mount(); await search("missing-invoice");
    expect(host.textContent).toContain("No matching posted invoices"); expect(pickerRows()).toEqual([]);
    fake.fail = true; await search("LAB-0000"); expect(host.textContent).toContain("Invoice search failed");
    expect(pickerRows()).toEqual([]); fake.fail = false; await click("Retry"); await wait(20);
    expect(pickerRows()).toHaveLength(1); await click("LAB-0000");
    expect(host.textContent).toContain("cannot be changed here");
    await mount(true, "Synthetic create refusal"); expect(button("Creating...").disabled).toBe(true);
    expect(host.textContent).toContain("Synthetic create refusal"); await send(); expect(submit).not.toHaveBeenCalled();
  });
});
