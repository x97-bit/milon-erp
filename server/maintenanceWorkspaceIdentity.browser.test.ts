/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/pages/InternalMaintenanceTab", () => ({ default: () => null }));
vi.mock("@/pages/ExternalMaintenanceTab", () => ({
  default: () => createElement("p", null, "الاستلام البسيط"),
}));
vi.mock("@/components/maintenance/MaintenanceAnalyticsPanel", () => ({
  MaintenanceAnalyticsPanel: () => createElement("p", null, "محتوى التقرير"),
}));
vi.mock("@/components/maintenance/MaintenanceEnterprisePanel", () => ({
  MaintenanceEnterprisePanel: () => createElement("p", null, "محتوى العقود"),
}));
import Maintenance from "@/pages/Maintenance";
let root: Root | undefined;
let container: HTMLDivElement | undefined;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});
async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(Maintenance)));
}
describe("simple maintenance workspace", () => {
  it("shows two daily tabs with simple reception first, no mandatory diagnosis or QA", async () => {
    await render();
    expect(container?.querySelectorAll('[role="tab"]')).toHaveLength(2);
    expect(
      container?.querySelector('[role="tab"][data-state="active"]')?.textContent
    ).toContain("أجهزة الزبائن");
    expect(container?.textContent).toContain("استلم الجهاز، حدّد العطل والمبلغ، وتابع تسليمه من نفس المكان.");
    expect(container?.textContent).toContain("الاستلام البسيط");
    expect(localStorage.getItem("milon-maintenance-workspace")).toBe(
      "external"
    );
    expect(container?.querySelector("details")?.open).toBe(false);
    expect(container?.textContent).not.toContain("محتوى العقود");
  });
  it("does not force a previously stored enterprise workflow on daily reception", async () => {
    localStorage.setItem("milon-maintenance-workspace", "enterprise");
    await render();
    expect(
      container?.querySelector('[role="tab"][data-state="active"]')?.textContent
    ).toContain("أجهزة الزبائن");
    expect(localStorage.getItem("milon-maintenance-workspace")).toBe(
      "external"
    );
  });
  it("keeps internal stock maintenance distinct and restores that deliberate workspace", async () => {
    localStorage.setItem("milon-maintenance-workspace", "internal");
    await render();
    expect(
      container?.querySelector('[role="tab"][data-state="active"]')?.textContent
    ).toContain("أجهزة مخزون المتجر");
  });
  it("loads the preserved contracts only on an explicit optional action", async () => {
    await render();
    const button = Array.from(container!.querySelectorAll("button")).find(
      node => node.textContent?.includes("خدمة المؤسسات والعقود")
    );
    await act(async () => button?.click());
    await act(async () => {});
    expect(container?.textContent).toContain("محتوى العقود");
  });
});
