// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MaintenanceWorkTimer } from "../client/src/components/maintenance/MaintenanceWorkTimer";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe("MaintenanceWorkTimer", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-07T10:00:00Z"));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it.each([390, 1280])("shows net labor and pause controls at %ipx", async (width) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    await act(async () => {
      root.render(React.createElement(MaintenanceWorkTimer, { status: "in_progress", startedAt: "2026-09-07T08:00:00Z", totalPausedMinutes: 15, canControl: true, onPause: vi.fn() }));
    });
    expect(container.textContent).toContain("وقت العمل الصافي: 1 س 45 د");
    const pause = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("إيقاف مؤقت"));
    expect(pause).toBeTruthy();
    await act(async () => pause?.click());
    expect(document.body.textContent).toContain("سبب الإيقاف");
  });

  it("shows resume for paused work and stored duration for completed work", async () => {
    const resume = vi.fn();
    await act(async () => {
      root.render(React.createElement(MaintenanceWorkTimer, { status: "in_progress", startedAt: "2026-09-07T08:00:00Z", pausedAt: "2026-09-07T09:00:00Z", totalPausedMinutes: 10, canControl: true, onResume: resume }));
    });
    expect(container.textContent).toContain("متوقف مؤقتاً");
    const resumeButton = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("استئناف"));
    await act(async () => resumeButton?.click());
    expect(resume).toHaveBeenCalledOnce();

    await act(async () => {
      root.render(React.createElement(MaintenanceWorkTimer, { status: "completed", laborMinutes: 135 }));
    });
    expect(container.textContent).toContain("2 س 15 د");
  });
});
