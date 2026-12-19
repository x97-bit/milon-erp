/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  token: "attendance-enroll-test-token-123",
  faceRequired: false,
  info: vi.fn(),
  begin: vi.fn(),
  finish: vi.fn(),
  checkFace: vi.fn(),
  faceChallenge: vi.fn(),
  registration: vi.fn(),
}));

vi.mock("wouter", () => ({ useParams: () => ({ token: mocks.token }) }));
vi.mock("@/lib/trpc", () => ({
  trpc: { attendance: { enroll: {
    info: { useQuery: (...args: unknown[]) => {
      mocks.info(...args);
      return { data: { state: "valid", storeName: "متجر الاختبار", employeeName: "موظف الاختبار", faceRequired: mocks.faceRequired, liveness: false }, isLoading: false, isFetching: false, error: null };
    } },
    begin: { useMutation: () => ({ mutateAsync: mocks.begin }) },
    finish: { useMutation: () => ({ mutateAsync: mocks.finish }) },
    faceChallenge: { useMutation: () => ({ mutateAsync: mocks.faceChallenge }) },
    checkFace: { useMutation: () => ({ mutateAsync: mocks.checkFace, isSuccess: false, isPending: false, reset: vi.fn() }) },
  } } },
}));
vi.mock("@/lib/attendance/device", () => ({
  biometricName: () => "التحقق الحيوي",
  biometricSupport: async () => ({ supported: true, platform: true }),
  isInIframe: () => false,
  webOrigin: () => "https://enroll.example.test",
  deviceLabel: () => "Test phone",
  doRegistration: (input: unknown) => mocks.registration(input),
}));
vi.mock("@/components/attendance/FaceCapture", () => ({
  FaceCapture: ({ onCaptured }: { onCaptured: (frames: { frontal: string; challenge: null }) => void }) =>
    createElement("button", { type: "button", onClick: () => onCaptured({ frontal: "data:image/jpeg;base64,TEST", challenge: null }) }, "التقاط اختباري"),
}));

import AttendanceEnroll from "@/pages/AttendanceEnroll";

let root: Root;
let host: HTMLDivElement;
const options = { challenge: "synthetic-challenge" };
const response = { id: "synthetic-credential" };
const prepared = { challengeId: "synthetic-challenge-id", options };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function button(label: string) {
  const found = [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.trim() === label);
  expect(found, `button: ${label}`).toBeTruthy();
  return found!;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
async function render() {
  await act(async () => root.render(createElement(AttendanceEnroll)));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.faceRequired = false;
  mocks.info.mockClear();
  mocks.begin.mockReset().mockResolvedValue(prepared);
  mocks.finish.mockReset().mockResolvedValue({ employeeName: "موظف الاختبار", face: false });
  mocks.registration.mockReset().mockResolvedValue({ challengeId: prepared.challengeId, response });
  mocks.checkFace.mockReset().mockResolvedValue({ ok: true });
  mocks.faceChallenge.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AttendanceEnroll v8 — scoped presentation and recovery", () => {
  it("shows only required steps and retries rejected begin without triggering WebAuthn", async () => {
    mocks.begin.mockRejectedValueOnce(new Error("رفض التجهيز"));
    await render();
    expect(host.querySelector('[data-milon-page="AttendanceEnroll"]')).toBeTruthy();
    expect(host.querySelectorAll('ol[aria-label="خطوات التسجيل"] li')).toHaveLength(2);
    await click("ابدأ");
    expect(host.textContent).toContain("المرحلة 2 من 2");
    expect(host.textContent).toContain("رفض التجهيز");
    expect(button("تفعيل الآن").disabled).toBe(true);
    expect(document.activeElement?.textContent).toBe("تفعيل التحقق الحيوي");

    const pending = deferred<typeof prepared>();
    mocks.begin.mockImplementationOnce(() => pending.promise);
    await click("إعادة تجهيز التحقق");
    expect(host.textContent).toContain("جارٍ تجهيز التحقق…");
    expect(button("جارٍ التجهيز…").disabled).toBe(true);
    expect(mocks.begin).toHaveBeenCalledTimes(2);
    expect(mocks.registration).not.toHaveBeenCalled();
    expect(mocks.finish).not.toHaveBeenCalled();
    await act(async () => pending.resolve(prepared));
    expect(button("تفعيل الآن").disabled).toBe(false);
    expect(host.textContent).not.toContain("تم ربط جوالك");
    expect(mocks.begin).toHaveBeenLastCalledWith({ token: mocks.token, origin: "https://enroll.example.test" });
    expect(mocks.info).toHaveBeenLastCalledWith({ token: mocks.token }, { retry: false, enabled: true, refetchOnWindowFocus: false });
  });

  it("awaits finish, preserves the enrollment stage on rejection, and keeps the exact payload", async () => {
    const pending = deferred<{ employeeName: string; face: boolean }>();
    mocks.finish.mockImplementationOnce(() => pending.promise);
    await render();
    await click("ابدأ");
    await click("تفعيل الآن");
    expect(host.textContent).toContain("جارٍ تفعيل جهاز البصمة…");
    expect(button("جارٍ التفعيل…").disabled).toBe(true);
    expect(host.textContent).not.toContain("تم ربط جوالك");
    expect(mocks.finish).toHaveBeenCalledWith({
      token: mocks.token,
      challengeId: prepared.challengeId,
      response,
      biometricConsent: false,
      photo: null,
      turned: null,
      livenessToken: null,
      label: "Test phone",
    });
    await act(async () => pending.reject(new Error("رفض الحفظ")));
    expect(host.textContent).toContain("رفض الحفظ");
    expect(host.textContent).toContain("المرحلة 2 من 2");
    expect(host.textContent).not.toContain("تم ربط جوالك");
    expect(mocks.finish).toHaveBeenCalledTimes(1);
    expect(mocks.begin).toHaveBeenCalledTimes(2);
  });

  it("shows success only after confirmed finish", async () => {
    const pending = deferred<{ employeeName: string; face: boolean }>();
    mocks.finish.mockImplementationOnce(() => pending.promise);
    await render();
    await click("ابدأ");
    await click("تفعيل الآن");
    expect(host.textContent).not.toContain("تم ربط جوالك");
    await act(async () => pending.resolve({ employeeName: "موظف الاختبار", face: false }));
    expect(host.textContent).toContain("تم ربط جوالك");
    expect(button("فتح بصمة الحضور")).toBeTruthy();
    expect(mocks.finish).toHaveBeenCalledTimes(1);
  });

  it("refreshes an expired challenge but requires a new user tap before registration", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
    await render();
    await click("ابدأ");
    clock.mockReturnValue(102_000);
    await click("تفعيل الآن");
    expect(mocks.begin).toHaveBeenCalledTimes(2);
    expect(mocks.registration).not.toHaveBeenCalled();
    expect(mocks.finish).not.toHaveBeenCalled();
    expect(host.textContent).toContain("تم تجديد التحقق. اضغط «تفعيل الآن» مرة أخرى");
    await click("تفعيل الآن");
    expect(mocks.registration).toHaveBeenCalledTimes(1);
    expect(mocks.finish).toHaveBeenCalledTimes(1);
  });

  it("retains consent and photo after rejected face verification and does not bypass the face guard", async () => {
    mocks.faceRequired = true;
    mocks.checkFace.mockRejectedValueOnce(new Error("رفض الوجه"));
    await render();
    expect(host.querySelectorAll('ol[aria-label="خطوات التسجيل"] li')).toHaveLength(3);
    expect(button("ابدأ").disabled).toBe(true);
    const consent = host.querySelector<HTMLButtonElement>("#att-consent")!;
    expect(consent.getAttribute("aria-describedby")).toBe("att-consent-description");
    await act(async () => consent.click());
    await click("ابدأ");
    await click("التقاط اختباري");
    expect(host.querySelector<HTMLImageElement>('img[alt="الصورة المرجعية لوجهك"]')?.src).toBe("data:image/jpeg;base64,TEST");
    expect(host.textContent).toContain("رفض الوجه");
    expect(button("متابعة").disabled).toBe(true);
    expect(mocks.checkFace).toHaveBeenCalledWith({ token: mocks.token, photo: "data:image/jpeg;base64,TEST", turned: null, livenessToken: null });
    expect(mocks.begin).not.toHaveBeenCalled();
    expect(mocks.finish).not.toHaveBeenCalled();
  });

  it("uses the existing public locale while retaining Arabic legal text and direction", async () => {
    localStorage.setItem("milon-public-language", "en");
    mocks.faceRequired = true;
    await render();
    const page = host.querySelector('[data-milon-page="AttendanceEnroll"]');
    expect(page?.getAttribute("lang")).toBe("en");
    expect(page?.getAttribute("dir")).toBe("ltr");
    expect(host.textContent).toContain("Step 1 of 3");
    expect(host.textContent).toContain("available in Arabic");
    const legal = host.querySelector('label[for="att-consent"]');
    expect(legal?.getAttribute("lang")).toBe("ar");
    expect(legal?.getAttribute("dir")).toBe("rtl");
    expect(legal?.textContent).toContain("أوافق على التقاط صورة مرجعية لوجهي");
    expect(button("Start").disabled).toBe(true);
  });
});
