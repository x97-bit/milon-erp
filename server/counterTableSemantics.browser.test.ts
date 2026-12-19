// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement as h } from "react";

import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../client/src/components/ui/table";

let root: Root;
let container: HTMLDivElement;

function render(node: React.ReactNode) {
  act(() => root.render(node));
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("React", React);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("Counter table semantics", () => {
  it.each([["ltr", "Scrollable table: Sales ledger"], ["rtl", "جدول قابل للتمرير: Sales ledger"]] as const)("adds stable markers and keyboard focus without stealing table props (%s)", (dir, scrollLabel) => {
    const click = vi.fn();

    render(
      h(
        Table,
        {
          "aria-label": "Sales ledger",
          dir,
          className: "caller-table-class",
          tabIndex: -1,
          onClick: click,
          "data-caller-table": "preserved",
        },
        h(TableHeader, null, h(TableRow, null, h(TableHead, null, "Date"))),
        h(TableBody, null, h(TableRow, null, h(TableCell, null, "24 October"))),
      ),
    );

    const scroll = container.querySelector<HTMLElement>("[data-counter-table-scroll]");
    const table = container.querySelector<HTMLTableElement>("[data-counter-table]");

    expect(scroll).not.toBeNull();
    expect(scroll?.getAttribute("data-slot")).toBe("table-container");
    expect(scroll?.tabIndex).toBe(0);
    expect(scroll?.getAttribute("role")).toBe("region");
    expect(scroll?.getAttribute("aria-label")).toBe(scrollLabel);
    act(() => scroll?.focus());
    expect(document.activeElement).toBe(scroll);

    expect(table).not.toBeNull();
    expect(table?.getAttribute("data-slot")).toBe("table");
    expect(table?.classList.contains("counter-table")).toBe(true);
    expect(table?.classList.contains("caller-table-class")).toBe(true);
    expect(table?.getAttribute("aria-label")).toBe("Sales ledger");
    expect(table?.tabIndex).toBe(-1);
    expect(table?.getAttribute("data-caller-table")).toBe("preserved");
    act(() => table?.click());
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("keeps unnamed tables unlabelled while defaulting only unspecified header scope", () => {
    render(
      h(
        Table,
        null,
        h(
          TableCaption,
          { className: "caller-caption-class" },
          "Current inventory",
        ),
        h(
          TableHeader,
          null,
          h(
            TableRow,
            null,
            h(TableHead, null, "Product"),
            h(TableHead, { scope: "row", "aria-sort": "ascending" }, "Stock"),
            h(TableHead, { scope: "colgroup", "aria-sort": "none" }, "Warehouse"),
          ),
        ),
        h(
          TableBody,
          null,
          h(
            TableRow,
            null,
            h(TableCell, { colSpan: 3, className: "caller-cell-class" }, "No stock"),
          ),
        ),
      ),
    );

    const scroll = container.querySelector<HTMLElement>("[data-counter-table-scroll]");
    const heads = [...container.querySelectorAll<HTMLTableCellElement>("th")];
    const caption = container.querySelector("caption");
    const cell = container.querySelector("td");

    expect(scroll?.tabIndex).toBe(0);
    expect(scroll?.hasAttribute("role")).toBe(false);
    expect(scroll?.hasAttribute("aria-label")).toBe(false);
    expect(heads.map(head => head.getAttribute("scope"))).toEqual(["col", "row", "colgroup"]);
    expect(heads[1]?.getAttribute("aria-sort")).toBe("ascending");
    expect(heads[2]?.getAttribute("aria-sort")).toBe("none");
    expect(caption?.getAttribute("data-slot")).toBe("table-caption");
    expect(caption?.classList.contains("caller-caption-class")).toBe(true);
    expect(caption?.textContent).toBe("Current inventory");
    expect(cell?.getAttribute("colspan")).toBe("3");
    expect(cell?.classList.contains("caller-cell-class")).toBe(true);
  });
});
