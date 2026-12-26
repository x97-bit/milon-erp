/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchStockWindow, findByExactCode, type PosStockRow } from "@/components/sales/pos/posLogic";

vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((all, part, i) => all + part + (values[i] ?? ""), "") }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, language: "en", locale: "en" }) }));
vi.mock("@/components/sales/pos/PosPresentation", () => ({ usePosPresentation: () => ({ productTypeLabel: (type: string) => type,
  searchWindow: (rows: PosStockRow[], query: string, offset: number, limit: number, type: string) => searchStockWindow(rows, query, {}, offset, limit, type) }) }));
// Preserve PosDialog's own autofocus handlers; emulate only the Radix boundary.
vi.mock("@/components/ui/dialog", () => {
  const Close = React.createContext<(open: boolean) => void>(() => {});
  return {
    Dialog: ({ open, onOpenChange, children }: any) => open ? React.createElement(Close.Provider, { value: onOpenChange }, children) : null,
    DialogContent: ({ children, onOpenAutoFocus, onCloseAutoFocus, showCloseButton: _x, ...props }: any) => {
      const close = React.useContext(Close);
      const latest = React.useRef(onCloseAutoFocus); latest.current = onCloseAutoFocus;
      React.useEffect(() => { onOpenAutoFocus?.({ preventDefault() {} }); return () => latest.current?.({ preventDefault() {} }); }, []);
      return React.createElement("div", { ...props, role: "dialog", onKeyDown: (event: React.KeyboardEvent) => {
        if (!event.defaultPrevented && !event.nativeEvent.isComposing && event.key === "Escape") { event.preventDefault(); close(false); }
      } }, children);
    },
    DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
    DialogClose: ({ children, ...props }: any) => { const close = React.useContext(Close); return React.createElement("button", { ...props, onClick: () => close(false) }, children); },
  };
});
vi.mock("@/components/sales/pos/PosThumb", () => ({ PosThumb: () => null }));
vi.mock("@/components/sales/pos/posIcons", () => ({ PosIcon: () => null }));
import { PosProductPicker } from "@/components/sales/pos/PosProductPicker";

const stock = (id: string, extra = {}): PosStockRow => ({ id, name: `شاحن أصلي ${id}`, productType: "accessory", quantity: 4, reservedQuantity: 1, barcode: `BAR-${id}`, salePriceDinar: 25000, ...extra });
let root: Root, host: HTMLDivElement, props: any;
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  props = { open: true, onOpenChange: vi.fn(), rows: [stock("0"), stock("1"), stock("2")], selectedQuantities: new Map(), onAdd: vi.fn(() => true), renderStock: () => null };
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function render(extra = {}) { props = { ...props, ...extra }; await act(async () => root.render(React.createElement(PosProductPicker, props))); }
const search = () => host.querySelector<HTMLInputElement>("#pos-pick-q")!;
const results = () => host.querySelector<HTMLElement>(".pick-scroll")!;
const selected = () => host.querySelector('[data-picker-row][aria-selected="true"]')?.getAttribute("data-picker-row");
async function key(name: string, target: HTMLElement = search(), options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options });
  await act(async () => target.dispatchEvent(event)); return event;
}
async function type(value: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search(), value); search().dispatchEvent(new Event("input", { bubbles: true })); });
}

describe("XM-15-01 V3 product selector", () => {
  it("navigates by arrows/Home/End, preserves input caret commands, and adds the exact selected identity", async () => {
    await render(); expect(document.activeElement).toBe(search());
    await key("ArrowDown"); expect(selected()).toBe("1");
    expect((await key("Home")).defaultPrevented).toBe(false); expect(selected()).toBe("1");
    await key("End", results()); expect(selected()).toBe("2");
    await key("ArrowDown"); expect(selected()).toBe("2");
    await key("Home", results()); expect(selected()).toBe("0");
    await key("ArrowUp"); expect(selected()).toBe("0");
    await key("ArrowDown"); await key("Enter");
    expect(props.onAdd).toHaveBeenCalledTimes(1); expect(props.onAdd).toHaveBeenCalledWith(props.rows[1]);
    expect(props.onOpenChange).toHaveBeenCalledTimes(1); expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });
  it("does not turn IME composition, modifier commands or held Enter into additions; Shift+Enter adds and stays", async () => {
    await render();
    for (const option of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) await key("Enter", search(), option);
    await key("ArrowDown", search(), { isComposing: true });
    expect(selected()).toBe("0"); expect(props.onAdd).not.toHaveBeenCalled();
    await key("Enter", search(), { shiftKey: true }); expect(props.onAdd).toHaveBeenCalledTimes(1); expect(props.onOpenChange).not.toHaveBeenCalled();
    props.onAdd.mockReturnValue(false); await key("Enter"); expect(props.onOpenChange).not.toHaveBeenCalled();
    await key("ArrowDown", host.querySelector('input[type="radio"]') as HTMLElement); expect(selected()).toBe("0");
  });
  it("retains selected product across reordered refresh, resets on query/page, and restores search focus on reopen", async () => {
    const opener = document.createElement("button"); document.body.append(opener);
    try {
      await render({ returnFocusRef: { current: opener } }); await key("ArrowDown");
      const [a, b, c] = props.rows; await render({ rows: [b, c, a] }); expect(selected()).toBe("1");
      await key("Enter", search(), { shiftKey: true }); expect(props.onAdd.mock.calls[0][0].id).toBe("1");
      await render({ rows: [c, a] }); expect(selected()).toBe("2");
      await key("Escape"); expect(props.onOpenChange).toHaveBeenCalledWith(false);
      await render({ open: false }); expect(document.activeElement).toBe(opener);
      await render({ open: true }); expect(document.activeElement).toBe(search());
      await type("BAR-0"); expect(selected()).toBe("0"); await key("Enter"); expect(props.onAdd.mock.calls.at(-1)[0].id).toBe("0");
    } finally { opener.remove(); }
  });
  it.each(["isLoading", "isRefreshing", "isError"])("blocks additions and stale accessibility selection during %s", async flag => {
    await render({ [flag]: true });
    expect(search().hasAttribute("aria-activedescendant")).toBe(false);
    await key("Enter"); await act(async () => host.querySelector('[data-picker-row]')?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(props.onAdd).not.toHaveBeenCalled();
    await render({ [flag]: false }); await key("Enter"); expect(props.onAdd).toHaveBeenCalledTimes(1);
  });
  it("uses server page callbacks, rejects stale search, and resets identity on external page changes", async () => {
    const next = vi.fn(), previous = vi.fn(), change = vi.fn();
    const server = { query: "", productType: "all", page: 0, hasNext: true, hasPrevious: false, onNext: next, onPrevious: previous, onChange: change };
    await render({ serverSearch: server }); await key("ArrowDown");
    await key("PageDown"); expect(next).toHaveBeenCalledTimes(1); await key("PageDown", search(), { repeat: true }); expect(next).toHaveBeenCalledTimes(1);
    await render({ rows: [stock("50"), stock("51")], serverSearch: { ...server, page: 1, hasPrevious: true } }); expect(selected()).toBe("50");
    await key("PageUp"); expect(previous).toHaveBeenCalledTimes(1);
    await render({ serverSearch: { ...server, query: "old" } }); expect(search().hasAttribute("aria-activedescendant")).toBe(false);
    expect(host.querySelector('[role="grid"]')?.getAttribute("aria-busy")).toBe("true");
    await key("Enter"); await key("PageDown"); expect(props.onAdd).not.toHaveBeenCalled(); expect(next).toHaveBeenCalledTimes(1);
    await act(async () => new Promise(resolve => setTimeout(resolve, 200))); expect(change).toHaveBeenCalledWith("", "all");
  });
  it("handles Arabic search, last barcode and non-ASCII IMEI in 250000 rows with a 200-line basket and at most 50 DOM rows", async () => {
    const count = 250_000;
    const rows = Array.from({ length: count }, (_, i) => stock(String(i), i === count - 1 ? { productType: "phone", quantity: 1, reservedQuantity: 0, imei: "356789012345678" } : {}));
    const basket = new Map(Array.from({ length: 200 }, (_, i) => [String(i), 3]));
    const before = Array.from(basket);
    await render({ rows, selectedQuantities: basket });
    expect(host.querySelectorAll("[data-picker-row]")).toHaveLength(50);
    await key("Enter"); expect(props.onAdd).not.toHaveBeenCalled();
    await key("PageDown"); expect(selected()).toBe("50"); expect(host.querySelectorAll("[data-picker-row]")).toHaveLength(50);
    await type("شاحن أصلي"); expect(host.querySelectorAll("[data-picker-row]")).toHaveLength(50);
    await type(`BAR-${count - 1}`); expect(selected()).toBe(String(count - 1)); await key("Enter", search(), { shiftKey: true });
    expect(props.onAdd.mock.calls.at(-1)[0]).toBe(rows[count - 1]);
    await type("۳۵۶۷۸۹۰۱۲۳۴۵۶۷۸"); expect(selected()).toBe(String(count - 1));
    expect(findByExactCode(rows, "٣٥٦٧٨٩٠١٢٣٤٥٦٧٨")).toBe(rows[count - 1]);
    await render({ selectedQuantities: new Map([...basket, [String(count - 1), 1]]) });
    props.onAdd.mockClear(); await key("Enter"); expect(props.onAdd).not.toHaveBeenCalled();
    expect(Array.from(basket)).toEqual(before);
  }, 15000);
});
