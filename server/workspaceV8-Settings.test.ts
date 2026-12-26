/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BRAND_LOGO_URL } from "@shared/brand";
const state = vi.hoisted(() => ({
  language: "ar",
  settings: {} as any,
  loaded: true,
  save: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  prefs: {} as any,
  queryError: false,
  queryLoading: false,
  notificationPending: false,
  notificationOptions: {} as any,
  notificationSave: vi.fn(),
  refetch: vi.fn(),
  passwordOptions: {} as any,
  passwordSave: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    isRtl: state.language === "ar",
    text: (ar: string, en: string) => (state.language === "ar" ? ar : en),
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: state.success, error: state.error },
}));
vi.mock("@/hooks/useBusinessSettings", () => ({
  useBusinessSettings: () => ({
    settings: state.settings,
    isLoaded: state.loaded,
    isSaving: false,
    saveSettings: state.save,
  }),
}));
vi.mock("@/components/StoreStaffPermissionsPanel", () => ({
  StoreStaffPermissionsPanel: () => null,
}));
vi.mock("@/lib/uploadImage", () => ({
  imageUploadMessage: () => "Synthetic image error",
  uploadImage: vi.fn(),
}));
vi.mock("@/components/ui/input", () => ({
  Input: (props: any) => createElement("input", props),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) =>
    open ? createElement("div", null, children) : null,
  DialogContent: ({
    children,
    showCloseButton,
    onEscapeKeyDown,
    onInteractOutside,
    onCloseAutoFocus,
    ...props
  }: any) => createElement("div", { ...props, role: "dialog" }, children),
  DialogHeader: ({ children, ...props }: any) =>
    createElement("div", props, children),
  DialogFooter: ({ children, ...props }: any) =>
    createElement("div", props, children),
  DialogTitle: ({ children, ...props }: any) =>
    createElement("h2", props, children),
  DialogDescription: ({ children, ...props }: any) =>
    createElement("p", props, children),
}));
vi.mock("react-image-crop", () => ({
  default: ({ children, disabled }: any) =>
    createElement("div", { "data-crop-disabled": disabled }, children),
  centerCrop: (crop: any) => crop,
  makeAspectCrop: () => ({ unit: "%", x: 0, y: 0, width: 90, height: 90 }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    users: {
      changePassword: {
        useMutation: (options: any) => {
          state.passwordOptions = options;
          return { mutate: state.passwordSave, isPending: false };
        },
      },
    },
    storeNotifications: {
      getPreferences: {
        useQuery: () => ({
          data: state.prefs,
          isLoading: state.queryLoading,
          isError: state.queryError,
          refetch: state.refetch,
        }),
      },
      updatePreferences: {
        useMutation: (options: any) => {
          state.notificationOptions = options;
          return {
            mutate: state.notificationSave,
            isPending: state.notificationPending,
          };
        },
      },
    },
  },
}));
import Settings from "@/pages/Settings";
import { NotificationPreferences } from "@/components/NotificationPreferences";
import { ImageCropModal } from "@/components/ImageCropModal";
let root: Root;
let container: HTMLDivElement;
async function render(component = createElement(Settings)) {
  await act(async () => root.render(component));
}
async function click(label: string) {
  const button = [
    ...container.querySelectorAll<HTMLButtonElement>("button"),
  ].find(el => el.textContent?.includes(label));
  expect(button, label).toBeTruthy();
  await act(async () => button!.click());
}
async function type(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  state.language = "ar";
  state.loaded = true;
  state.settings = {
    storeNameArabic: "Synthetic Arabic",
    storeNameEnglish: "Synthetic Store",
    businessName: "Synthetic",
    tagline: "Synthetic tagline",
    phone: "0700",
    email: "",
    address: "",
    website: "",
    logoUrl: BRAND_LOGO_URL,
    storeNumber: "1",
  };
  state.prefs = {};
  state.queryError = false;
  state.queryLoading = false;
  state.notificationPending = false;
  state.save.mockResolvedValue(true);
  sessionStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Settings v8 focused UI contracts", () => {
  it("shows a neutral placeholder for official defaults and never rewrites loaded identity during an ordinary save", async () => {
    await render();
    expect(container.querySelector('img[alt="شعار المتجر"]')).toBeNull();
    expect(container.textContent).toContain("لا يوجد شعار");
    await type("phone", "synthetic-updated-phone");
    await click("حفظ بيانات الفاتورة");
    expect(state.save).toHaveBeenCalledWith({ ...state.settings, phone: "synthetic-updated-phone" });
    expect(state.save.mock.calls[0][0].logoUrl).toBe(BRAND_LOGO_URL);
  });
  it("keeps external same-basename owner logos visible and removal uses the existing draft/save flow", async () => {
    const custom = "https://owner.example.test/manus-storage/milon-logo-nobg_82146518.png";
    state.settings = { ...state.settings, logoUrl: custom, storeNameEnglish: "Owner shop" };
    await render();
    expect(container.querySelectorAll('img[alt="شعار المتجر"]')).toHaveLength(2);
    expect(container.querySelector('img')?.getAttribute("src")).toBe(custom);
    await click("إزالة");
    expect(state.save).not.toHaveBeenCalled();
    expect(container.querySelector('img[alt="شعار المتجر"]')).toBeNull();
    await click("حفظ بيانات الفاتورة");
    expect(state.save).toHaveBeenCalledWith({ ...state.settings, logoUrl: "" });
  });
  it("confirms reset, awaits the existing save result and preserves a rejected invoice draft", async () => {
    const pending = deferred<boolean>();
    state.save.mockReturnValue(pending.promise);
    await render();
    await type("storeNameArabic", "Unsaved synthetic draft");
    await click("إعادة تعيين بيانات الفاتورة");
    expect(state.save).not.toHaveBeenCalled();
    await click("إلغاء");
    expect(state.save).not.toHaveBeenCalled();
    expect(
      container.querySelector<HTMLInputElement>("#storeNameArabic")!.value
    ).toBe("Unsaved synthetic draft");
    await click("إعادة تعيين بيانات الفاتورة");
    await click("تأكيد إعادة تعيين الفاتورة");
    expect(state.save).toHaveBeenCalledTimes(1);
    expect(state.save).toHaveBeenCalledWith({
      storeNameArabic: "",
      storeNameEnglish: "",
      businessName: "",
      tagline: "Track your phone sales",
      address: "",
      phone: "",
      email: "",
      website: "",
      logoUrl: "",
      storeNumber: "",
    });
    expect(state.success).not.toHaveBeenCalled();
    expect(
      container
        .querySelector<HTMLInputElement>("#storeNameArabic")!
        .closest("fieldset")!.disabled
    ).toBe(true);
    await act(async () => pending.resolve(false));
    expect(state.success).not.toHaveBeenCalled();
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(
      container.querySelector<HTMLInputElement>("#storeNameArabic")!.value
    ).toBe("Unsaved synthetic draft");
    expect(container.textContent).toContain("تعذّرت إعادة التعيين");
  });
  it("clears reset only after confirmed success and keeps ordinary save payload unchanged", async () => {
    await render();
    await type("phone", "0777777");
    state.save.mockResolvedValueOnce(false);
    await click("حفظ بيانات الفاتورة");
    expect(state.save).toHaveBeenLastCalledWith({
      ...state.settings,
      phone: "0777777",
    });
    expect(container.querySelector<HTMLInputElement>("#phone")!.value).toBe(
      "0777777"
    );
    expect(state.success).not.toHaveBeenCalled();
    await click("إعادة تعيين بيانات الفاتورة");
    await click("تأكيد إعادة تعيين الفاتورة");
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector<HTMLInputElement>("#phone")!.value).toBe("");
    expect(state.success).toHaveBeenCalledTimes(1);
  });
  it("retains invoice draft during a background reading and labels password fields in English", async () => {
    state.language = "en";
    await render();
    await type("storeNameArabic", "Draft survives");
    state.settings = {
      ...state.settings,
      storeNameArabic: "Background reading",
    };
    await render();
    expect(
      container.querySelector<HTMLInputElement>("#storeNameArabic")!.value
    ).toBe("Draft survives");
    expect(
      container.querySelector('label[for="current-password"]')?.textContent
    ).toBe("Current password");
    expect(
      container.querySelector<HTMLInputElement>("#new-password")!.autocomplete
    ).toBe("new-password");
    expect(
      container
        .querySelector('[data-milon-page="Settings"]')
        ?.getAttribute("dir")
    ).toBe("ltr");
  });
  it("exposes eight named switches and retains notification draft on rejection and refetch", async () => {
    await render(createElement(NotificationPreferences));
    const switches =
      container.querySelectorAll<HTMLButtonElement>('[role="switch"]');
    expect(switches.length).toBe(8);
    expect(switches[0].getAttribute("aria-labelledby")).toBe(
      "notification-installmentOverdue-label"
    );
    await act(async () => switches[0].click());
    expect(switches[0].getAttribute("aria-checked")).toBe("false");
    await click("حفظ تفضيلات الإشعارات");
    expect(state.notificationSave).toHaveBeenCalledTimes(1);
    expect(state.notificationSave).toHaveBeenCalledWith({
      installmentOverdue: false,
      lowStock: true,
      warrantyExpiring: true,
      maintenanceReady: true,
      debtOverdue: true,
      subscriptionExpiring: true,
      supportReply: true,
      dailySummary: true,
      lowStockThreshold: 5,
      installmentOverdueDays: 1,
      debtOverdueDays: 7,
    });
    expect(state.success).not.toHaveBeenCalled();
    state.notificationPending = true;
    await render(createElement(NotificationPreferences));
    expect(
      container.querySelector<HTMLButtonElement>('[role="switch"]')!.disabled
    ).toBe(true);
    state.notificationPending = false;
    state.prefs = { installmentOverdue: true };
    await act(async () => state.notificationOptions.onError());
    await render(createElement(NotificationPreferences));
    expect(
      container.querySelector('[role="switch"]')!.getAttribute("aria-checked")
    ).toBe("false");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "بقيت مسودتك"
    );
    expect(state.success).not.toHaveBeenCalled();
  });
  it("rejects incomplete or fractional thresholds and saves all valid thresholds without losing the toggle draft", async () => {
    state.prefs = { lowStockThreshold: 9, installmentOverdueDays: 3, debtOverdueDays: 12 };
    await render(createElement(NotificationPreferences));
    expect(container.querySelector<HTMLInputElement>("#notification-lowStockThreshold")?.value).toBe("9");
    const first = container.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(async () => first.click());
    for (const invalid of ["", "-1", "1.5"]) {
      await type("notification-lowStockThreshold", invalid);
      await click("حفظ تفضيلات الإشعارات");
      expect(state.notificationSave).not.toHaveBeenCalled();
      expect(state.success).not.toHaveBeenCalled();
      expect(container.querySelector('[role="alert"]')?.textContent).toContain("أعداداً صحيحة غير سالبة");
    }
    await type("notification-lowStockThreshold", "0");
    await type("notification-installmentOverdueDays", "4");
    await type("notification-debtOverdueDays", "14");
    await click("حفظ تفضيلات الإشعارات");
    expect(state.notificationSave).toHaveBeenCalledOnce();
    expect(state.notificationSave).toHaveBeenCalledWith({ installmentOverdue: false, lowStock: true, warrantyExpiring: true, maintenanceReady: true, debtOverdue: true, subscriptionExpiring: true, supportReply: true, dailySummary: true, lowStockThreshold: 0, installmentOverdueDays: 4, debtOverdueDays: 14 });
    await act(async () => state.notificationOptions.onError());
    state.prefs = { lowStockThreshold: 99, installmentOverdueDays: 99, debtOverdueDays: 99 };
    await render(createElement(NotificationPreferences));
    for (const [key, value] of [["lowStockThreshold", "0"], ["installmentOverdueDays", "4"], ["debtOverdueDays", "14"]]) {
      expect(container.querySelector<HTMLInputElement>(`#notification-${key}`)?.value).toBe(value);
    }
    expect(first.getAttribute("aria-checked")).toBe("false");
    expect(state.success).not.toHaveBeenCalled();
    await click("حفظ تفضيلات الإشعارات");
    await act(async () => state.notificationOptions.onSuccess());
    expect(state.notificationSave).toHaveBeenCalledTimes(2);
    expect(state.success).toHaveBeenCalledOnce();
  });
  it("does not show failed notification fetch as saved defaults and exposes local retry", async () => {
    state.queryError = true;
    state.prefs = undefined;
    await render(createElement(NotificationPreferences));
    expect(container.querySelector('[role="switch"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    await click("إعادة المحاولة");
    expect(state.refetch).toHaveBeenCalledOnce();
    expect(state.notificationSave).not.toHaveBeenCalled();
  });
  it("awaits the crop callback, keeps processing locked and preserves 512px PNG output", async () => {
    const pending = deferred<void>();
    const complete = vi.fn(() => pending.promise);
    const cancel = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      imageSmoothingEnabled: false,
      imageSmoothingQuality: "low",
    } as any);
    const blob = new Blob(["synthetic"], { type: "image/png" });
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation(function (this: HTMLCanvasElement, callback) {
        expect(this.width).toBe(512);
        expect(this.height).toBe(512);
        callback(blob);
      });
    await render(
      createElement(ImageCropModal, {
        imageSrc: "data:image/png;base64,synthetic",
        onCropComplete: complete,
        onCancel: cancel,
      })
    );
    await act(async () =>
      container
        .querySelector("img")!
        .dispatchEvent(new Event("load", { bubbles: true }))
    );
    await click("تأكيد واستخدام");
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(blob);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), "image/png", 1);
    expect(
      container.querySelector('[role="dialog"]')?.getAttribute("aria-busy")
    ).toBe("true");
    await click("إلغاء");
    expect(cancel).not.toHaveBeenCalled();
    await act(async () => pending.resolve());
    expect(
      container.querySelector('[role="dialog"]')?.getAttribute("aria-busy")
    ).toBe("false");
  });
});
