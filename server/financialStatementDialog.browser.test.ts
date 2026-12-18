/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FinancialStatement } from "../shared/financialStatement";

const state = vi.hoisted(() => ({
  query: {
    data: undefined as unknown,
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null as { message?: string } | null,
    refetch: vi.fn(),
  },
  inputs: [] as unknown[],
  pdf: vi.fn(),
  print: vi.fn(),
  toastError: vi.fn(),
  exportOptions: [] as unknown[],
}));

vi.mock("@/hooks/useBusinessSettings", () => ({
  useBusinessSettings: () => ({ settings: { logoUrl: "https://store-logo.invalid/custom.png" }, isLoaded: true }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    debts: { statement: { useQuery: (input: unknown) => { state.inputs.push(input); return state.query; } } },
    installments: { statement: { useQuery: (input: unknown) => { state.inputs.push(input); return state.query; } } },
  },
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? createElement("div", null, children) : null,
  DialogContent: ({ children, showCloseButton: _ignored, ...props }: React.HTMLAttributes<HTMLDivElement> & { showCloseButton?: boolean }) => createElement("div", { role: "dialog", ...props }, children),
  DialogDescription: ({ children, ...props }: React.HTMLAttributes<HTMLParagraphElement>) => createElement("p", props, children),
  DialogHeader: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => createElement("div", props, children),
  DialogTitle: ({ children, ...props }: React.HTMLAttributes<HTMLHeadingElement>) => createElement("h2", props, children),
  useDialogComposition: () => ({
    isComposing: () => false,
    setComposing: () => undefined,
    justEndedComposing: () => false,
    markCompositionEnd: () => undefined,
  }),
}));
vi.mock("sonner", () => ({ toast: { error: (message: string) => state.toastError(message) } }));
vi.mock("@/utils/financialStatementExports", async importOriginal => {
  const actual = await importOriginal<typeof import("../client/src/utils/financialStatementExports")>();
  return {
    ...actual,
    downloadFinancialStatementPdf: (value: unknown, options: unknown) => { state.exportOptions.push(options); return state.pdf(value); },
    printFinancialStatement: (value: unknown, options: unknown) => { state.exportOptions.push(options); return state.print(value); },
  };
});

import { FinancialStatementDialog } from "@/components/FinancialStatementDialog";

function sampleStatement(id = "debt-1"): FinancialStatement {
  return {
    kind: "debt",
    id,
    title: "كشف حساب دين لنا",
    storeName: "متجر اختبار",
    storePhone: null,
    storeAddress: null,
    partyName: "كرار",
    partyPhone: null,
    description: "بيع آجل",
    direction: "receivable",
    currency: "IQD",
    status: "active",
    issuedAt: "2026-10-22T09:00:00.000Z",
    period: { dateFrom: "2026-10-01", dateTo: "2026-10-31" },
    openingBalance: 1000,
    periodIncreases: 2000,
    periodDecreases: 500,
    closingBalance: 2500,
    currentBalance: 2000,
    registeredTotal: 3000,
    registeredPaid: 1000,
    warnings: ["يرجى مراجعة القيد"],
    rows: [{ id: "row-1", date: "2026-10-02", description: "زيادة دين", reference: "INV-1", increase: 2000, decrease: 0, balance: 3000, paymentMethod: null, notes: "ملاحظة طويلة آمنة" }],
    schedule: null,
  };
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render(recordId = "debt-1") {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(FinancialStatementDialog, { kind: "debt", recordId, open: true, onOpenChange: vi.fn() })));
}

function button(label: string) {
  const element = Array.from(container?.querySelectorAll("button") || []).find(candidate => candidate.textContent?.includes(label));
  if (!element) throw new Error(`button not found: ${label}`);
  return element as HTMLButtonElement;
}

async function typeDate(label: string, value: string) {
  const input = container?.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`date input not found: ${label}`);
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.query = { data: sampleStatement(), isLoading: false, isFetching: false, isError: false, error: null, refetch: vi.fn() };
  state.inputs = [];
  state.pdf = vi.fn();
  state.print = vi.fn();
  state.toastError = vi.fn();
  state.exportOptions = [];
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("FinancialStatementDialog", () => {
  it("keeps typed dates local until the explicit apply action, then asks for exactly that period", async () => {
    await render();
    expect(state.inputs.at(-1)).toEqual({ id: "debt-1" });

    await typeDate("من تاريخ", "2026-10-05");
    await typeDate("إلى تاريخ", "2026-10-20");
    expect(state.inputs.at(-1)).toEqual({ id: "debt-1" });

    await act(async () => button("تطبيق الفترة").click());
    expect(state.inputs.at(-1)).toEqual({ id: "debt-1", dateFrom: "2026-10-05", dateTo: "2026-10-20" });

    await act(async () => button("كل الفترة").click());
    expect(state.inputs.at(-1)).toEqual({ id: "debt-1" });
  });

  it("does not expose an old record or enable export while a changed record is loading", async () => {
    state.query.data = sampleStatement("debt-old");
    state.query.isFetching = true;
    await render("debt-new");

    expect(container?.textContent).toContain("لن تُعرض أو تُصدّر بيانات سابقة");
    expect(container?.textContent).not.toContain("كرار");
    expect(button("تنزيل PDF").disabled).toBe(true);
    expect(button("طباعة").disabled).toBe(true);
  });

  it("disables PDF/print through refetch and offers retry on query failure", async () => {
    state.query.isFetching = true;
    await render();
    expect(button("تنزيل PDF").disabled).toBe(true);
    expect(button("طباعة").disabled).toBe(true);
    expect(container?.textContent).toContain("جارٍ تحديث كشف الحساب");

    await act(async () => root?.unmount());
    container?.remove();
    state.query = { data: undefined, isLoading: false, isFetching: false, isError: true, error: { message: "تعذر الاتصال" }, refetch: vi.fn() };
    await render();
    expect(container?.textContent).toContain("تعذر تحميل كشف الحساب");
    await act(async () => button("إعادة المحاولة").click());
    expect(state.query.refetch).toHaveBeenCalledTimes(1);
  });

  it("exports only a ready same-record statement as PDF or print", async () => {
    const ready = sampleStatement();
    state.query.data = ready;
    await render();

    await act(async () => button("تنزيل PDF").click());
    expect(state.pdf).toHaveBeenCalledWith(ready);
    await act(async () => button("طباعة").click());
    expect(state.print).toHaveBeenCalledWith(ready);
    expect(state.exportOptions).toEqual([
      { logoUrl: "https://store-logo.invalid/custom.png" },
      { logoUrl: "https://store-logo.invalid/custom.png" },
    ]);
  });
});
