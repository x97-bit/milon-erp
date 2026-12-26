/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  session: { data: null as unknown, isLoading: false, isFetching: false, isError: false, refetch: () => undefined },
  history: { data: [] as unknown, isLoading: false, isFetching: false, isError: false, refetch: () => undefined },
  tillStatus: { data: undefined as unknown, isLoading: false, isFetching: false, isError: false, refetch: () => undefined },
  gate: { data: undefined as unknown, isLoading: false, isError: false, refetch: () => Promise.resolve() },
  perms: { isAdmin: true, permissions: { accountingManage: true } as Record<string, boolean> },
  openMutate: (() => undefined) as (input: unknown) => void,
  closeMutate: (() => undefined) as (input: unknown) => void,
  closeOptions: null as null | { onSuccess?: (result: unknown) => void },
  toastError: (() => undefined) as (message: string) => void,
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ cashRegister: { invalidate: () => undefined } }),
    cashRegister: {
      activeSession: { useQuery: () => state.session },
      transactions: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false, refetch: () => undefined }) },
      history: { useQuery: () => state.history },
      tillStatus: { useQuery: () => state.tillStatus },
      salesGate: { useQuery: () => state.gate },
      openSession: { useMutation: () => ({ mutate: (input: unknown) => state.openMutate(input), isPending: false }) },
      closeSession: {
        useMutation: (options: { onSuccess?: (result: unknown) => void }) => {
          state.closeOptions = options;
          return { mutate: (input: unknown) => state.closeMutate(input), isPending: false };
        },
      },
      deposit: { useMutation: () => ({ mutate: () => undefined, isPending: false }) },
      withdraw: { useMutation: () => ({ mutate: () => undefined, isPending: false }) },
    },
  },
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => state.perms }));
vi.mock("sonner", () => ({ toast: { success: () => undefined, error: (message: string) => state.toastError(message) } }));
vi.mock("wouter", () => ({ Link: ({ href, children, className }: any) => React.createElement("a", { href, className }, children) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => (open ? React.createElement("div", null, children) : null),
  DialogContent: ({ children, showCloseButton: _s, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
  DialogFooter: ({ children }: any) => React.createElement("div", null, children),
  DialogHeader: ({ children }: any) => React.createElement("div", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
}));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => React.createElement("input", props) }));
vi.mock("@/components/ui/textarea", () => ({ Textarea: (props: any) => React.createElement("textarea", props) }));

import CashRegister from "@/pages/CashRegister";
import { CashCountFields } from "@/components/cash/CashCountFields";
import { emptyCashCount, cashCountTotals, type CashCount } from "@/lib/cashCount";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render(element: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(element));
}
const text = () => container?.textContent ?? "";
function button(label: string) {
  const found = Array.from(container?.querySelectorAll("button") ?? []).find((b) => (b.textContent ?? "").includes(label) || b.getAttribute("aria-label") === label);
  expect(found, `button ${label}`).toBeDefined();
  return found as HTMLButtonElement;
}
function field(id: string) {
  const found = container?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`);
  expect(found, `#${id}`).toBeTruthy();
  return found as HTMLInputElement;
}
async function type(id: string, value: string) {
  const element = field(id);
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const click = async (el: HTMLElement) => act(async () => el.click());

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baghdad", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const openSession = (patch: Record<string, unknown> = {}) => ({
  id: "cs-1", status: "open", sessionDate: today, openedBy: "سارة", openedAt: new Date(),
  openingBalanceIQD: 100_000, openingBalanceUSD: "0", expectedIQD: 612_500, expectedUSD: 0, totalInIQD: 512_500, totalOutIQD: 0, ...patch,
});

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.session = { data: null, isLoading: false, isFetching: false, isError: false, refetch: () => undefined };
  state.history = { data: [], isLoading: false, isFetching: false, isError: false, refetch: () => undefined };
  state.tillStatus = { data: undefined, isLoading: false, isFetching: false, isError: false, refetch: () => undefined };
  state.gate = { data: undefined, isLoading: false, isError: false, refetch: () => Promise.resolve() };
  state.perms = { isAdmin: true, permissions: { accountingManage: true } };
  state.openMutate = vi.fn();
  state.closeMutate = vi.fn();
  state.closeOptions = null;
  state.toastError = vi.fn();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

let draft: CashCount;
function Harness({ mode = "total" }: { mode?: CashCount["mode"] }) {
  const [count, setCount] = React.useState(emptyCashCount(mode)); draft = count;
  return React.createElement(CashCountFields, { count, onChange: setCount, idPrefix: "test" });
}
async function paste(id: string, value: string) {
  const element = field(id);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: value }));
  });
}

describe("rem24 cash DOM input safety", () => {
  it.each(["-500", "−500", "100.50", "1,00", "12x3"])("retains rejected IQD %s on typing and paste, never transforms the amount", async raw => {
    await render(createElement(Harness));
    await type("test-total-iqd", raw);
    expect(field("test-total-iqd").value).toBe(raw);
    expect(cashCountTotals(draft!)).toMatchObject({ iqd: 0, error: expect.any(String), touched: true });
    expect(field("test-total-iqd").getAttribute("aria-invalid")).toBe("true");
    await paste("test-total-iqd", raw);
    expect(field("test-total-iqd").value).toBe(raw);
    expect(container?.querySelector('[role="alert"]')).toBeTruthy();
  });
  it.each([["١٠٠٠", "1000", 1000], ["۱۰۰۰", "1000", 1000], ["١2٣", "123", 123], ["١٬٠٠٠", "1,000", 1000], ["0", "0", 0]] as const)("accepts localized IQD %s with the equivalent total", async (raw, normalized, total) => {
    await render(createElement(Harness)); await paste("test-total-iqd", raw);
    expect(field("test-total-iqd").value).toBe(normalized);
    expect(cashCountTotals(draft!)).toMatchObject({ iqd: total, error: null, touched: true });
  });
  it.each(["-5.50", "−5.50", "1.005", "1.2.3"])("preserves invalid USD %s with an accessible error", async raw => {
    await render(createElement(Harness)); await paste("test-usd", raw);
    expect(field("test-usd").value).toBe(raw); expect(field("test-usd").getAttribute("aria-invalid")).toBe("true");
    expect(cashCountTotals(draft!).error).not.toBeNull();
  });
  it("accepts normalized USD and database-capacity-valid large amounts", async () => {
    await render(createElement(Harness)); await type("test-total-iqd", "0"); await paste("test-usd", "١٢٣٤٥٦٧٫٨٩");
    expect(cashCountTotals(draft!)).toMatchObject({ iqd: 0, usd: 1234567.89, error: null });
  });
  it("never turns -2 notes into two notes and accepts Arabic note counts", async () => {
    await render(createElement(Harness, { mode: "notes" }));
    await paste("test-note-50000", "-2"); expect(field("test-note-50000").value).toBe("-2");
    expect(cashCountTotals(draft!).error).not.toBeNull(); expect(text()).not.toContain("100,000 IQD");
    await paste("test-note-50000", "٢"); expect(field("test-note-50000").value).toBe("2");
    expect(cashCountTotals(draft!)).toMatchObject({ iqd: 100000, error: null }); expect(text()).toContain("100,000 IQD");
  });
  it("blocks invalid open callback and sends the equivalent normalized totals only", async () => {
    await render(createElement(CashRegister)); await click(button("فتح القاصة")); await click(button("إدخال المجموع"));
    await paste("open-total-iqd", "100.50"); await click(button("فتح القاصة بـ")); expect(state.openMutate).not.toHaveBeenCalled();
    expect(field("open-total-iqd").value).toBe("100.50");
    await paste("open-total-iqd", "١٠٠٠"); await paste("open-usd", "١٢٫٣٤"); await click(button("فتح القاصة بـ"));
    expect(state.openMutate).toHaveBeenCalledTimes(1); expect(state.openMutate).toHaveBeenCalledWith(expect.objectContaining({ openingBalanceIQD: 1000, openingBalanceUSD: 12.34 }));
  });
  it("blocks invalid close callback then sends the normalized banknote count after confirmation", async () => {
    state.session.data = openSession(); await render(createElement(CashRegister)); await click(button("إغلاق القاصة"));
    await paste("close-note-50000", "-2"); await click(button("تأكيد العدّ وإغلاق القاصة")); expect(state.closeMutate).not.toHaveBeenCalled();
    await paste("close-note-50000", "٢"); await paste("close-usd", "٠٫٣٠");
    const checkbox = container!.querySelector<HTMLElement>('[role="checkbox"], input[type="checkbox"]'); expect(checkbox).toBeTruthy(); await click(checkbox!);
    await click(button("تأكيد العدّ وإغلاق القاصة"));
    expect(state.closeMutate).toHaveBeenCalledTimes(1); expect(state.closeMutate).toHaveBeenCalledWith(expect.objectContaining({ closingBalanceIQD: 100000, closingBalanceUSD: 0.30 }));
  });
});
