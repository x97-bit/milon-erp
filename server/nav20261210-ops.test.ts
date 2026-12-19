/* @vitest-environment jsdom */
// Hermetic UI behavior: synthetic session/local data, no server imports or transport.
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  language: "en",
  invoice: { data: undefined as any, isLoading: false, isError: true, isFetching: false, refetch: vi.fn() },
  notifications: { data: {} as any, isLoading: false, isError: false, refetch: vi.fn() },
  invoiceWrite: vi.fn(), notificationWrite: vi.fn(), passwordWrite: vi.fn(), migrationWrite: vi.fn(),
  invalidate: vi.fn(), notificationOptions: {} as any, passwordOptions: {} as any,
  success: vi.fn(), error: vi.fn(), navigate: vi.fn(), logout: vi.fn(), fetch: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  language: state.language, isRtl: state.language === "ar", text: (ar: string, en: string) => state.language === "ar" ? ar : en,
}) }));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: state.logout, isPending: false }) }));
vi.mock("@/lib/uploadImage", () => ({ imageUploadMessage: () => "Synthetic error", uploadImage: vi.fn() }));
vi.mock("@/components/ImageCropModal", () => ({ ImageCropModal: () => null }));
vi.mock("wouter", async original => ({ ...await original<typeof import("wouter")>(), useLocation: () => ["/settings", state.navigate] }));
vi.mock("@/lib/trpc", () => {
  const list = { invalidate: state.invalidate };
  return { trpc: {
    useUtils: () => ({ settings: { getStoreSettings: list }, sales: { list }, inventory: { list }, suppliers: { list } }),
    settings: {
      getStoreSettings: { useQuery: () => state.invoice },
      setMultiple: { useMutation: () => ({ mutateAsync: state.invoiceWrite }) },
    },
    storeNotifications: {
      getPreferences: { useQuery: () => state.notifications },
      updatePreferences: { useMutation: (options: any) => { state.notificationOptions = options; return { mutate: state.notificationWrite, isPending: false }; } },
    },
    users: { changePassword: { useMutation: (options: any) => { state.passwordOptions = options; return { mutate: state.passwordWrite, mutateAsync: state.passwordWrite, isPending: false }; } } },
    sales: { create: { useMutation: () => ({ mutateAsync: state.migrationWrite }) } },
    inventory: { create: { useMutation: () => ({ mutateAsync: state.migrationWrite }) } },
    suppliers: { create: { useMutation: () => ({ mutateAsync: state.migrationWrite }) } },
  } };
});

import Settings from "@/pages/Settings";
import Profile from "@/pages/Profile";
import MigrateData from "@/pages/MigrateData";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { confirmWorkspaceLeave, installWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";

let root: Root, container: HTMLDivElement, removeGuard: () => void;
let hook: ReturnType<typeof useBusinessSettings>;
function HookProbe() { hook = useBusinessSettings(); return null; }
const snapshot = { storeNameArabic: "Synthetic", storeNameEnglish: "Synthetic Store", storePhone: "0700", storeTagline: "Synthetic tagline", storeLogoUrl: "", storeNumber: "1" };
async function render(component: React.ReactElement = createElement(Settings)) { await act(async () => root.render(component)); }
function button(label: string) {
  const node = [...container.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.trim() === label);
  expect(node, label).toBeTruthy(); return node!;
}
async function click(label: string) { await act(async () => button(label).click()); }
async function type(id: string, value: string) {
  const node = document.getElementById(id) as HTMLInputElement;
  expect(node, id).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  const form = container.querySelector("form")!; expect(form).toBeTruthy();
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}
function noWrites() { for (const call of [state.invoiceWrite, state.notificationWrite, state.passwordWrite, state.migrationWrite, state.logout]) expect(call).not.toHaveBeenCalled(); }

beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.fetch.mockImplementation(() => { throw new Error("HTTP forbidden"); }); vi.stubGlobal("fetch", state.fetch);
  state.language = "en";
  Object.assign(state.invoice, { data: undefined, isLoading: false, isError: true, isFetching: false });
  Object.assign(state.notifications, { data: {}, isLoading: false, isError: false });
  sessionStorage.clear(); localStorage.clear();
  sessionStorage.setItem("authRole", "store_admin"); sessionStorage.setItem("isAuthenticated", "true"); sessionStorage.setItem("authOpenId", "synthetic-owner");
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  removeGuard = installWorkspaceLeaveGuard();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(async () => {
  await act(async () => root.unmount()); removeGuard(); container.remove();
  expect(state.fetch).not.toHaveBeenCalled(); sessionStorage.clear(); localStorage.clear();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("OPS-03 invoice read safety", () => {
  it("keeps first-read defaults locked with independent notifications and an actionable retry", async () => {
    await render();
    expect(container.textContent).toContain("Could not load invoice details");
    expect(button("Save invoice details").disabled).toBe(true);
    expect(button("Reset invoice details").disabled).toBe(true);
    expect((document.getElementById("storeNameEnglish")!.closest("fieldset") as HTMLFieldSetElement).disabled).toBe(true);
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(8);
    await click("Reload invoice details"); expect(state.invoice.refetch).toHaveBeenCalledOnce(); noWrites();
    Object.assign(state.invoice, { data: snapshot, isError: false }); await render();
    expect((document.getElementById("storeNameEnglish") as HTMLInputElement).value).toBe("Synthetic Store");
    expect(button("Reset invoice details").disabled).toBe(false); noWrites();
  });
  it("blocks direct hook saving before the first trustworthy read", async () => {
    await render(createElement(HookProbe)); expect(hook.isLoaded).toBe(false);
    let saved: boolean | undefined;
    await act(async () => { saved = await hook.saveSettings({ ...hook.settings, storeNameEnglish: "Unsafe default edit" }); });
    expect(saved).toBe(false); noWrites();
  });
  it("retains a successful snapshot and dirty draft on later read failure, then retry success", async () => {
    Object.assign(state.invoice, { data: snapshot, isError: false }); await render();
    await type("storeNameEnglish", "Unsaved synthetic draft");
    Object.assign(state.invoice, { data: undefined, isError: true }); await render();
    expect(container.textContent).toContain("last successful read; your draft is unchanged");
    expect((document.getElementById("storeNameEnglish") as HTMLInputElement).value).toBe("Unsaved synthetic draft");
    Object.assign(state.invoice, { data: { ...snapshot, storeNameEnglish: "Background snapshot" }, isError: false }); await render();
    expect((document.getElementById("storeNameEnglish") as HTMLInputElement).value).toBe("Unsaved synthetic draft"); noWrites();
  });
});

describe("OPS-02 shared departure guard registration", () => {
  it.each(["storeNameEnglish", "current-password"])('protects the %s draft and releases it on unmount without storing values', async id => {
    Object.assign(state.invoice, { data: snapshot, isError: false }); await render();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    expect(confirmWorkspaceLeave("/settings", "/dashboard")).toBe(true); expect(confirm).not.toHaveBeenCalled();
    await type(id, "Synthetic unsaved only");
    expect(confirmWorkspaceLeave("/settings", "/dashboard")).toBe(false);
    expect(confirmWorkspaceLeave("/settings", "/hr")).toBe(false);
    expect(confirmWorkspaceLeave("/settings", "/settings#invoice")).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(localStorage.length).toBe(0); expect(sessionStorage.getItem(id)).toBeNull();
    await render(createElement("p", null, "Destination"));
    expect(confirmWorkspaceLeave("/settings", "/dashboard")).toBe(true); noWrites();
  });
  it("protects notification-only changes through the HR anchor with one prompt, preserving the independent invoice state", async () => {
    Object.assign(state.invoice, { data: snapshot, isError: false }); await render();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => (container.querySelector('[role="switch"]') as HTMLButtonElement).click());
    expect(button("Save invoice details").disabled).toBe(true);
    expect(container.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
    const hr = container.querySelector<HTMLAnchorElement>('a[href="/hr"]')!;
    await act(async () => hr.click());
    expect(confirm).toHaveBeenCalledOnce(); expect(state.navigate).not.toHaveBeenCalled();
    expect(container.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false"); noWrites();
    await act(async () => state.notificationOptions.onSuccess());
    expect(confirmWorkspaceLeave("/settings", "/hr")).toBe(true);
    expect(confirm).toHaveBeenCalledOnce();
  });
  it("registers a Profile password-only draft without persistent password storage", async () => {
    await render(createElement(Profile));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await click("Change password"); await type("profile-new-password", "Synthetic draft");
    const apps = container.querySelector<HTMLAnchorElement>('a[href="/dashboard"]')!;
    await act(async () => apps.click()); expect(confirm).toHaveBeenCalledOnce(); expect(state.navigate).not.toHaveBeenCalled();
    await click("Cancel"); expect(confirmWorkspaceLeave("/profile", "/dashboard")).toBe(true);
    expect(localStorage.length).toBe(0); noWrites();
  });
});

describe("OPS-04 malformed local migration scan", () => {
  it.each(["milon-sales", "milon-inventory", "milon-suppliers"].flatMap(key => ["null", "{}", "{broken", ""].map(raw => ({ key, raw }))))("rejects $key=$raw inside the page and permits a corrected rescan", async ({ key, raw }) => {
    for (const k of ["milon-sales", "milon-inventory", "milon-suppliers"]) localStorage.setItem(k, "[]");
    localStorage.setItem(key, raw); await render(createElement(MigrateData)); await click("Scan local data");
    expect(container.querySelector('[data-milon-page="MigrateData"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("valid JSON arrays");
    expect(container.querySelector("dl")).toBeNull(); expect(button("Scan local data").disabled).toBe(false);
    expect(localStorage.getItem(key)).toBe(raw); noWrites();
    localStorage.setItem(key, "[]"); await click("Scan local data");
    expect(container.querySelector('[role="alert"]')).toBeNull(); expect(button("Start transfer").disabled).toBe(true);
    expect(container.textContent).toContain("No local data is available to transfer"); noWrites();
  });
  it("keeps previous successful counts visibly stale and disables transfer after a corrupt rescan", async () => {
    localStorage.setItem("milon-suppliers", JSON.stringify([{ name: "Synthetic supplier" }]));
    await render(createElement(MigrateData)); await click("Scan local data");
    expect(container.querySelector("dl")?.textContent).toContain("Suppliers1");
    localStorage.setItem("milon-suppliers", "null"); await click("Scan local data");
    expect(container.querySelector("dl")?.textContent).toContain("Suppliers1");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("previous counts are not a new scan");
    expect(button("Start transfer").disabled).toBe(true); noWrites();
  });
});

describe("OPS-05 migration native link", () => {
  it.each(["success", "partial"])("renders one native return anchor for the %s result using an in-memory transport only", async result => {
    localStorage.setItem("milon-suppliers", JSON.stringify([{ name: "Synthetic supplier" }]));
    if (result === "success") state.migrationWrite.mockResolvedValueOnce(undefined);
    else state.migrationWrite.mockRejectedValueOnce(new Error("Synthetic group failure"));
    await render(createElement(MigrateData)); await click("Scan local data"); await click("Start transfer");
    const links = container.querySelectorAll<HTMLAnchorElement>('a[href="/dashboard"]');
    expect(links).toHaveLength(1);
    const link = links[0]; expect(link.textContent).toBe("Return to home");
    expect(link.getAttribute("role")).toBeNull(); expect(link.querySelector("button,a,[role=button]")).toBeNull();
    expect(link.closest("button")).toBeNull(); expect(state.migrationWrite).toHaveBeenCalledOnce();
    expect(state.invoiceWrite).not.toHaveBeenCalled(); expect(state.notificationWrite).not.toHaveBeenCalled();
    expect(state.passwordWrite).not.toHaveBeenCalled(); expect(state.logout).not.toHaveBeenCalled();
  });
  it("renders a single named sign-in anchor without a child button or overridden role", async () => {
    sessionStorage.clear(); await render(createElement(MigrateData));
    const link = container.querySelector<HTMLAnchorElement>('a[href="/login"]')!;
    expect(link).toBeTruthy(); expect(link.textContent).toBe("Sign in");
    expect(link.querySelector("button,a,[role=button]")).toBeNull(); expect(link.closest("button")).toBeNull();
    expect(link.getAttribute("role")).toBeNull(); noWrites();
  });
});

describe("OPS-06 password policy and semantic local submission", () => {
  it.each(["ar", "en"])("shows the eight-character rule before entry on both %s pages", async language => {
    state.language = language; await render();
    expect(document.getElementById("password-help")?.textContent).toContain("8");
    expect(document.getElementById("password-help")?.textContent).not.toContain("4");
    await render(createElement(Profile));
    expect(container.textContent).toContain(language === "en" ? "at least 8 characters" : "لا تقل عن 8 أحرف"); noWrites();
  });
  it("handles form submission with focused linked missing, short, and mismatched errors before any mutation", async () => {
    await render(); await submit();
    expect(document.activeElement).toBe(document.getElementById("current-password"));
    expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true");
    await type("current-password", "current-synthetic"); await type("new-password", "four"); await type("confirm-password", "four"); await submit();
    expect(document.activeElement).toBe(document.getElementById("new-password"));
    expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement?.getAttribute("aria-describedby")).toContain("password-error");
    expect(document.getElementById("password-error")?.textContent).toContain("at least 8 characters");
    await type("new-password", "abcdefgh"); await type("confirm-password", "different"); await submit();
    expect(document.activeElement).toBe(document.getElementById("confirm-password"));
    expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById("password-error")?.textContent).toContain("do not match");
    expect(container.querySelector('button[type="submit"]')).toBeTruthy(); noWrites();
  });
});
