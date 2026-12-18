/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BarChart3 } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OperationalEmptyState } from "@/components/OperationalEmptyState";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function renderAtWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(OperationalEmptyState, {
    icon: BarChart3,
    title: "الفترة المختارة بلا حركة مالية",
    description: "ابدأ بعملية جديدة أو غيّر الفترة لعرض نشاط سابق.",
    primaryAction: { href: "/new-sale", label: "تسجيل أول بيع" },
    secondaryAction: { href: "/inventory", label: "مراجعة المخزون" },
  })));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe.each([390, 1280])("operational empty state at %ipx", (width) => {
  it("renders Arabic guidance and reachable actions without hiding the section", async () => {
    await renderAtWidth(width);
    const state = container?.querySelector('[data-testid="operational-empty-state"]');
    expect(state).not.toBeNull();
    expect(state?.textContent).toContain("الفترة المختارة بلا حركة مالية");
    expect(container?.querySelector('a[href="/new-sale"]')?.textContent).toContain("تسجيل أول بيع");
    expect(container?.querySelector('a[href="/inventory"]')?.textContent).toContain("مراجعة المخزون");
    expect(state?.querySelector("div.mt-6")?.className).toContain("sm:flex-row");
  });
});

describe("permission-limited operational empty state", () => {
  it("renders guidance without any navigation action when the user cannot create a sale or view inventory", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(createElement(OperationalEmptyState, {
      icon: BarChart3,
      title: "لا توجد حركة كافية لإنشاء التقارير",
      description: "تظهر البيانات بعد اعتماد أول حركة.",
    })));
    expect(container?.textContent).toContain("لا توجد حركة كافية");
    expect(container?.querySelectorAll("a")).toHaveLength(0);
  });
});
