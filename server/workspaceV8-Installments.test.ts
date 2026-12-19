/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { businessDate } from "@shared/businessDate";

const contract = {
  id: "v8-test-installment", customerName: "عميل اختبار", customerPhone: "07700000000",
  itemDescription: "منتج اختبار", currency: "IQD", status: "active", totalPrice: "120000",
  paidAmount: "20000", remainingAmount: "100000", monthlyPayment: "10000",
  paidMonths: 2, numberOfMonths: 10, startDate: "2026-11-21", nextPaymentDate: "2026-12-21",
};
const queryState: Record<string, any> = {};
const queryInputs: Record<string, any> = {};
const mutationCalls: Record<string, ReturnType<typeof vi.fn>> = {};
const refetchCalls: Record<string, ReturnType<typeof vi.fn>> = {};
let language: "ar" | "en" = "ar";
let manage = true;
let work: ReturnType<typeof deferred>;
function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function trpcNode(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useQuery") return (input: any) => {
        queryInputs[path] = input;
        refetchCalls[path] ||= vi.fn().mockResolvedValue(undefined);
        return { isLoading: false, isError: false, isFetching: false, ...queryState[path], refetch: refetchCalls[path] };
      };
      if (key === "useMutation") return (options: any) => {
        const [isPending, setPending] = React.useState(false);
        mutationCalls[path] ||= vi.fn();
        return { isPending, mutate: (payload: unknown) => {
          mutationCalls[path](payload);
          setPending(true);
          void work.promise.then(result => options.onSuccess?.(result), error => options.onError?.(error)).finally(() => setPending(false));
        } };
      };
      if (key === "useUtils") return () => trpcNode("utils");
      if (key === "invalidate") return vi.fn().mockResolvedValue(undefined);
      return trpcNode(path ? `${path}.${key}` : key);
    },
  });
}
vi.mock("@/lib/trpc", () => ({ trpc: trpcNode() }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => true, canManage: () => manage }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (ar: string, en: string) => language === "ar" ? ar : en, isRtl: language === "ar" }) }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant: _variant, ...props }: any) => createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => createElement("input", props) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? createElement("div", { role: "dialog" }, children) : null,
  DialogContent: ({ children, ...props }: any) => createElement("section", props, children),
  DialogHeader: ({ children, ...props }: any) => createElement("header", props, children),
  DialogTitle: ({ children, ...props }: any) => createElement("h2", props, children),
  DialogDescription: ({ children }: any) => createElement("p", null, children),
  DialogFooter: ({ children, ...props }: any) => createElement("footer", props, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: any) => createElement("select", { value, onChange: (event: any) => onValueChange(event.target.value) }, children),
  SelectContent: ({ children }: any) => children,
  SelectItem: ({ children, value }: any) => createElement("option", { value }, children),
  SelectTrigger: ({ children, ...props }: any) => createElement("optgroup", { ...props, label: "Selected value" }, children),
  SelectValue: () => null,
}));
vi.mock("@/components/FinancialStatementDialog", () => ({ FinancialStatementDialog: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
import { toast } from "sonner";
import Installments from "@/pages/Installments";

let root: Root | undefined;
let container: HTMLDivElement;
async function render(props: any = {}) {
  if (!root) { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); }
  await act(async () => root!.render(createElement(Installments, props)));
}
function button(text: string, scope: ParentNode = container) {
  return Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(node => node.textContent === text)!;
}
async function click(node: HTMLButtonElement) { expect(node).toBeTruthy(); await act(async () => node.click()); }
async function input(id: string, value: string) {
  const node = document.getElementById(id) as HTMLInputElement;
  expect(node).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks(); language = "ar"; manage = true; work = deferred();
  for (const record of [queryState, queryInputs, mutationCalls, refetchCalls]) Object.keys(record).forEach(key => delete record[key]);
  queryState["customerDirectory.workflowAvailability"] = { data: { enabled: false, required: false } };
  queryState["installments.list"] = { data: { items: [contract] } };
  queryState["installments.stats"] = { data: { totalContracts: 1, activeContracts: 1, completedContracts: 0, overdueContracts: 0, collectedByCurrency: { IQD: 20000, USD: 0 }, remainingByCurrency: { IQD: 100000, USD: 0 } } };
  queryState["installments.getById"] = { data: { installment: contract, payments: [] } };
});
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); root = undefined; vi.unstubAllGlobals(); });

describe("Workspace v8 Installments presentation and preserved financial interaction", () => {
  it("opens the exact contract outside the filtered list and signals only confirmed payments", async () => {
    language = "en";
    queryState["installments.list"] = { data: { items: [] } };
    const onSettled = vi.fn();
    await render({ targetId: contract.id, startPayment: true, onSettled });
    expect(queryInputs["installments.getById"]).toEqual({ id: contract.id });
    expect(container.querySelector("#installment-payment-amount")).not.toBeNull();
    await input("installment-payment-amount", "10000");
    await click(button("Record payment", container.querySelector('[role="dialog"]')!));
    expect(onSettled).not.toHaveBeenCalled();
    await act(async () => work.resolve({ newStatus: "active" }));
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("waits for payment response, retains draft after rejection, and sends the unchanged payload", async () => {
    language = "en"; await render(); await click(button("Record payment"));
    const dialog = container.querySelector('[role="dialog"]')!;
    await input("installment-payment-amount", "15000");
    await input("installment-payment-date", "2026-11-22");
    await input("installment-payment-notes", "Test draft");
    await click(button("Record payment", dialog));
    expect(mutationCalls["installments.addPayment"]).toHaveBeenCalledTimes(1);
    const firstPayment = mutationCalls["installments.addPayment"].mock.calls[0][0];
    expect(firstPayment.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(mutationCalls["installments.addPayment"]).toHaveBeenCalledWith({ installmentId: contract.id, requestId: firstPayment.requestId, amount: 15000, paymentDate: "2026-11-22", paymentMethod: "cash", notes: "Test draft" });
    expect(button("Recording…", dialog).disabled).toBe(true);
    expect(toast.success).not.toHaveBeenCalled();
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => work.reject(new Error("Test payment rejected")));
    expect(container.querySelector('#installment-payment-error')?.textContent).toBe("Test payment rejected");
    expect((document.getElementById("installment-payment-amount") as HTMLInputElement).value).toBe("15000");
    expect((document.getElementById("installment-payment-notes") as HTMLInputElement).value).toBe("Test draft");
    expect(button("Record payment", dialog).disabled).toBe(false);
    expect(toast.success).not.toHaveBeenCalled();
    work = deferred();
    await click(button("Record payment", dialog));
    expect(mutationCalls["installments.addPayment"].mock.calls[1][0]).toEqual(firstPayment);
    await act(async () => work.reject(new Error("Synthetic retry failure")));
    await input("installment-payment-amount", "16000");
    work = deferred();
    await click(button("Record payment", dialog));
    const changedPayment = mutationCalls["installments.addPayment"].mock.calls[2][0];
    expect(changedPayment.amount).toBe(16000);
    expect(changedPayment.requestId).not.toBe(firstPayment.requestId);
    await act(async () => work.reject(new Error("Synthetic changed-term failure")));
    await input("installment-payment-amount", "15000");
    work = deferred();
    await click(button("Record payment", dialog));
    expect(mutationCalls["installments.addPayment"].mock.calls[3][0]).toEqual(firstPayment);
    await act(async () => work.resolve({ newStatus: "active" }));
    await click(button("Record payment"));
    await input("installment-payment-amount", "15000");
    await input("installment-payment-date", "2026-11-22");
    await input("installment-payment-notes", "Test draft");
    work = deferred();
    await click(button("Record payment", container.querySelector('[role="dialog"]')!));
    expect(mutationCalls["installments.addPayment"].mock.calls[4][0].requestId).not.toBe(firstPayment.requestId);
  });
  it("closes the payment dialog and announces success only after the confirmed response", async () => {
    language = "en"; await render(); await click(button("Record payment"));
    const dialog = container.querySelector('[role="dialog"]')!;
    await click(button("Record payment", dialog));
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
    await act(async () => work.resolve({ newStatus: "active" }));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("Payment recorded successfully");
  });
  it("FIN-14 never carries notes, method or date from a canceled payment to another contract or a new opening", async () => {
    language = "en";
    const second = { ...contract, id: "synthetic-second-contract", customerName: "Second synthetic customer", monthlyPayment: "23000" };
    queryState["installments.list"].data = { items: [contract, second] };
    await render();
    const rows = container.querySelectorAll("article");
    await click(button("Record payment", rows[0]));
    await input("installment-payment-date", "2026-01-02");
    await input("installment-payment-notes", "Only contract A may receive these notes");
    const method = container.querySelector<HTMLSelectElement>('[role="dialog"] select')!;
    await act(async () => { method.value = "transfer"; method.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(method.value).toBe("transfer");
    await click(button("Cancel", container.querySelector('[role="dialog"]')!));
    queryState["installments.getById"].data = { installment: second, payments: [] };
    await click(button("Record payment", rows[1]));
    expect((document.getElementById("installment-payment-amount") as HTMLInputElement).value).toBe("23000");
    expect((document.getElementById("installment-payment-notes") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("installment-payment-date") as HTMLInputElement).value).toBe(businessDate());
    expect(container.querySelector<HTMLSelectElement>('[role="dialog"] select')!.value).toBe("cash");
    expect(queryInputs["installments.getById"]).toEqual({ id: second.id });
    await click(button("Cancel", container.querySelector('[role="dialog"]')!));
    await click(button("Record payment", rows[0]));
    expect((document.getElementById("installment-payment-notes") as HTMLInputElement).value).toBe("");
    expect(container.querySelector<HTMLSelectElement>('[role="dialog"] select')!.value).toBe("cash");
    expect(Object.values(mutationCalls).every(call => call.mock.calls.length === 0)).toBe(true);
  });
  it("keeps creation fields and labels with the down payment in the decision footer, sends original contract values, and preserves rejected draft", async () => {
    await render(); await click(button("عقد جديد"));
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(Array.from(dialog.querySelectorAll("input")).map(node => node.id)).toEqual(["installment-customer", "installment-phone", "installment-description", "installment-total", "installment-months", "installment-start", "installment-create-notes", "installment-down"]);
    for (const label of dialog.querySelectorAll<HTMLLabelElement>("label")) expect(document.getElementById(label.htmlFor)).not.toBeNull();
    expect(dialog.querySelectorAll('[aria-required="true"]')).toHaveLength(4);
    await input("installment-customer", "عميل المسودة"); await input("installment-description", "هاتف");
    await input("installment-total", "120000"); await input("installment-down", "20000");
    await input("installment-months", "10"); await input("installment-start", "2026-11-21");
    await click(button("إنشاء العقد", dialog));
    expect(mutationCalls["installments.create"]).toHaveBeenCalledTimes(1);
    expect(mutationCalls["installments.create"]).toHaveBeenCalledWith({ customerName: "عميل المسودة", customerPhone: undefined, itemDescription: "هاتف", currency: "IQD", totalPrice: 120000, downPayment: 20000, numberOfMonths: 10, startDate: "2026-11-21", notes: undefined });
    expect(button("جاري الإنشاء...", dialog).disabled).toBe(true); expect(toast.success).not.toHaveBeenCalled();
    await act(async () => work.reject(new Error("Test contract rejected")));
    expect(container.querySelector('#installment-create-error')?.textContent).toBe("Test contract rejected");
    expect((document.getElementById("installment-customer") as HTMLInputElement).value).toBe("عميل المسودة");
    expect(container.querySelector('[role="dialog"]')).not.toBeNull(); expect(toast.success).not.toHaveBeenCalled();
  });
  it("resets only local filters when filtered results are empty, including for a viewer", async () => {
    manage = false; queryState["installments.list"].data = { items: [] }; await render();
    await click(button("متأخر"));
    expect(queryInputs["installments.list"]).toEqual({ status: "overdue", search: undefined });
    expect(container.textContent).toContain("لا توجد نتائج مطابقة");
    expect(button("إنشاء عقد جديد")).toBeUndefined();
    await click(button("مسح الفلاتر"));
    expect(queryInputs["installments.list"]).toEqual({ status: "all", search: undefined });
    expect(container.textContent).toContain("لا توجد عقود أقساط");
    expect(Object.values(mutationCalls).every(call => call.mock.calls.length === 0)).toBe(true);
  });
  it("shows payment loading and failed context without inventing a current balance or changing submit eligibility", async () => {
    queryState["installments.getById"] = { isLoading: true }; await render(); await click(button("تسجيل دفعة"));
    const context = () => container.querySelector('[aria-label="سياق الدفعة"]')!;
    expect(context().textContent).toContain(contract.id); expect(context().textContent).toContain("جارٍ تحميل العميل");
    queryState["installments.getById"] = { isError: true }; await render();
    expect(context().textContent).toContain("لا يمكن تأكيد العميل والرصيد الحالي");
    await click(button("إعادة المحاولة", context())); expect(refetchCalls["installments.getById"]).toHaveBeenCalledOnce();
    expect(button("تسجيل الدفعة", container.querySelector('[role="dialog"]')!).disabled).toBe(false);
  });
  it("separates server-summary failure from zero, names loading counts, and exposes value-based progress", async () => {
    queryState["installments.stats"] = { isError: true }; queryState["installments.list"] = { isLoading: true };
    await render(); expect(container.textContent).toContain("تعذر تحميل ملخص الأقساط"); expect(container.textContent).toContain("جارٍ تحميل السجل");
    expect(container.querySelectorAll("article")).toHaveLength(0);
    queryState["installments.list"] = { data: { items: [contract] } }; await render();
    const progress = container.querySelector('[role="progressbar"]')!;
    expect(progress.getAttribute("aria-label")).toContain("المسدّد من قيمة العقد");
    expect(Number(progress.getAttribute("aria-valuenow"))).toBeCloseTo(16.6666667);
    expect(container.querySelector("article dl")?.textContent).toContain("100,000 IQD");
    expect(container.querySelector('[data-milon-page="Installments"]')).not.toBeNull();
  });
});
