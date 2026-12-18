// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MaintenanceIntakeChecklist, type MaintenanceIntakeValues } from "../client/src/components/maintenance/MaintenanceIntakeChecklist";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const values: MaintenanceIntakeValues = {
  intakeScreenCondition: "cracked",
  intakeBodyCondition: "scratched",
  intakePowersOn: false,
  intakeLiquidDamage: true,
  intakeAccessories: "شاحن، غطاء",
  intakeNotes: "خدش أعلى اليسار",
  privacyAcknowledged: false,
  backupConfirmed: true,
  simRemovedConfirmed: true,
  repairModeConfirmed: false,
  deviceLockRemovedConfirmed: false,
};

describe("MaintenanceIntakeChecklist", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

  it.each([390, 1280])("renders required condition, privacy, and private-photo controls at %ipx", async (width) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    const onChange = vi.fn();
    await act(async () => root.render(React.createElement(MaintenanceIntakeChecklist, { values, multiMode: false, selectedFiles: [], onChange, onFilesChange: vi.fn() })));
    expect(container.textContent).toContain("فحص الاستلام والخصوصية");
    expect(container.textContent).toContain("لا تكتب رمز القفل أو كلمة مرور الحساب");
    expect(container.querySelector('input[name="privacyAcknowledged"]')).toHaveProperty("required", true);
    expect(container.querySelector('input[name="intakePhotos"]')?.getAttribute("accept")).toBe("image/jpeg,image/png,image/webp");
  });

  it("hides the shared photo upload in multi-device mode and emits privacy changes", async () => {
    const onChange = vi.fn();
    await act(async () => root.render(React.createElement(MaintenanceIntakeChecklist, { values, multiMode: true, selectedFiles: [], onChange, onFilesChange: vi.fn() })));
    expect(container.querySelector('input[name="intakePhotos"]')).toBeNull();
    const privacy = container.querySelector('input[name="privacyAcknowledged"]') as HTMLInputElement;
    await act(async () => privacy.click());
    expect(onChange).toHaveBeenCalledWith({ privacyAcknowledged: true });
  });
});
