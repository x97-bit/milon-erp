// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  begin: vi.fn(), faceChallenge: vi.fn(), punch: vi.fn(), location: vi.fn(), auth: vi.fn(),
  meRetry: vi.fn(), monthRetry: vi.fn(), meInvalidate: vi.fn(), monthInvalidate: vi.fn(),
  language: "ar" as "ar" | "en", monthError: null as Error | null, days: [] as any[],
  meData: null as any,
  captured: null as null | ((frames: any) => void),
}));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ attendance: { me: { invalidate: calls.meInvalidate }, myMonth: { invalidate: calls.monthInvalidate } } }),
  attendance: {
    me: { useQuery: () => ({ data: calls.meData, dataUpdatedAt: 1, isLoading: false, error: null, refetch: calls.meRetry }) },
    myMonth: { useQuery: () => ({ data: { days: calls.days }, isLoading: false, error: calls.monthError, refetch: calls.monthRetry }) },
    punchBegin: { useMutation: () => ({ mutateAsync: calls.begin }) },
    faceChallenge: { useMutation: () => ({ mutateAsync: calls.faceChallenge }) },
    punch: { useMutation: () => ({ mutateAsync: calls.punch }) },
  },
} }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  language: calls.language, text: (ar: string, en: string) => calls.language === "ar" ? ar : en,
}) }));
vi.mock("@/lib/attendance/device", () => ({
  bestLocation: calls.location, doAuthentication: calls.auth,
  biometricName: () => "التحقق الحيوي", isInIframe: () => false,
  webOrigin: () => "https://attendance.example.test", haversine: () => 2,
}));
vi.mock("@/lib/attendance/faceDetect", () => ({ loadFaceDetector: () => Promise.resolve() }));
vi.mock("@/components/attendance/FaceCapture", () => ({ FaceCapture: ({ onCaptured }: any) => {
  calls.captured = onCaptured;
  return React.createElement("div", { "data-face-capture": true }, "camera");
} }));
vi.mock("@/components/ui/button", () => ({ Button: React.forwardRef<HTMLButtonElement, any>(function Button({ variant: _variant, children, ...props }, ref) {
  return React.createElement("button", { ...props, ref }, children);
}) }));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children }: any) => React.createElement("div", null, children),
  CounterPageHeader: ({ title, subtitle }: any) => React.createElement("header", null, React.createElement("h1", null, title), subtitle),
  CounterPanel: ({ title, actions, children }: any) => React.createElement("section", null, React.createElement("h2", null, title), actions, children),
  CounterToolbar: ({ children, label }: any) => React.createElement("div", { "aria-label": label }, children),
}));

import AttendancePunch from "../client/src/pages/AttendancePunch";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).React ??= React;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const fix = { lat: 33.3, lng: 44.4, accuracyM: 5, at: 1 };
const prepared = { challengeId: "challenge-current", options: { challenge: "unchanged-options" } };
const response = { id: "credential", response: { signature: "unchanged-response" } };

function button(container: ParentNode, label: string) {
  const found = Array.from(container.querySelectorAll("button")).find(el => el.textContent?.trim() === label);
  expect(found, `button ${label}`).toBeTruthy();
  return found as HTMLButtonElement;
}

describe("Workspace v8 AttendancePunch: scoped UI contracts", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const render = () => act(async () => root.render(React.createElement(AttendancePunch)));
  const click = (label: string) => act(async () => button(container, label).click());
  beforeEach(() => {
    vi.resetAllMocks();
    calls.language = "ar";
    calls.monthError = null;
    calls.days = [];
    calls.captured = null;
    calls.meData = {
      serverNow: 1795219200000, workDate: "2026-11-21", linked: true,
      employee: { name: "موظف تجريبي" }, enabled: true, locationConfigured: true,
      hasDevice: true, faceEnrolled: false, faceMatchEnabled: false, faceLiveness: false,
      maxAccuracyM: 30, location: { lat: 33.3, lng: 44.4, radiusM: 50, name: "متجر تجريبي" },
      nextKind: "in", day: null, shift: null, punches: [],
    };
    calls.begin.mockResolvedValue(prepared);
    calls.location.mockResolvedValue(fix);
    calls.auth.mockResolvedValue({ challengeId: prepared.challengeId, response });
    calls.faceChallenge.mockResolvedValue({ token: "token-current", action: "left" });
    calls.monthRetry.mockResolvedValue({ data: { days: [] } });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("ignores late GPS progress/result after cancel and restores focus without authentication", async () => {
    const gps = deferred<typeof fix>();
    calls.location.mockReturnValue(gps.promise);
    await render();
    await click("تسجيل حضور");
    expect(document.activeElement?.id).toBe("att-flow-title");
    await click("إلغاء");
    expect(document.activeElement).toBe(button(container, "تسجيل حضور"));
    await act(async () => {
      calls.location.mock.calls[0][2](fix);
      gps.resolve(fix);
    });
    expect(container.querySelector("#att-flow-title")).toBeNull();
    expect(container.textContent).not.toContain("أكّد هويتك");
    expect(calls.auth).not.toHaveBeenCalled();
    expect(calls.punch).not.toHaveBeenCalled();
    expect(calls.location.mock.calls[0].slice(0, 2)).toEqual([30, 15000]);
  });

  it("keeps the new attempt isolated from an old rejected preparation and old location", async () => {
    const oldBegin = deferred<typeof prepared>();
    const oldGPS = deferred<typeof fix>();
    calls.begin.mockReturnValueOnce(oldBegin.promise);
    calls.location.mockReturnValueOnce(oldGPS.promise);
    await render();
    await click("تسجيل حضور");
    await click("إلغاء");
    await click("تسجيل حضور");
    expect(container.textContent).toContain("أكّد هويتك");
    await act(async () => {
      oldBegin.reject(new Error("old preparation failure"));
      oldGPS.resolve(fix);
    });
    expect(container.textContent).toContain("أكّد هويتك");
    expect(container.textContent).not.toContain("old preparation failure");
    expect(calls.auth).not.toHaveBeenCalled();
  });

  it("does not let a late location overwrite rejection of the current preparation", async () => {
    const gps = deferred<typeof fix>();
    calls.location.mockReturnValue(gps.promise);
    calls.begin.mockRejectedValue(new Error("preparation rejected"));
    await render();
    await click("تسجيل حضور");
    await act(async () => gps.resolve(fix));
    expect(container.textContent).toContain("preparation rejected");
    expect(container.textContent).not.toContain("أكّد هويتك");
    expect(calls.auth).not.toHaveBeenCalled();
    expect(calls.punch).not.toHaveBeenCalled();
  });

  it("does not mount a camera for a challenge that resolves after cancellation", async () => {
    calls.meData.faceMatchEnabled = true;
    calls.meData.faceLiveness = true;
    calls.meData.faceEnrolled = true;
    const challenge = deferred<any>();
    calls.faceChallenge.mockReturnValue(challenge.promise);
    await render();
    await click("تسجيل حضور");
    await click("إلغاء");
    await act(async () => challenge.resolve({ token: "old-token", action: "left" }));
    expect(container.querySelector("[data-face-capture]")).toBeNull();
    expect(container.querySelector("#att-flow-title")).toBeNull();
    expect(calls.punch).not.toHaveBeenCalled();
  });

  it("ignores a captured frame callback from a closed camera attempt", async () => {
    calls.meData.faceMatchEnabled = true;
    calls.meData.faceEnrolled = true;
    await render();
    await click("تسجيل حضور");
    expect(container.querySelector("[data-face-capture]")).toBeTruthy();
    const staleCapture = calls.captured!;
    await click("إلغاء");
    await act(async () => staleCapture({ frontal: "data:image/jpeg;base64,synthetic", challenge: null }));
    expect(container.querySelector("#att-flow-title")).toBeNull();
    expect(container.textContent).not.toContain("أكّد هويتك");
    expect(calls.auth).not.toHaveBeenCalled();
  });

  it("awaits the server, sends the original payload, and never displays success for rejection", async () => {
    const submission = deferred<any>();
    calls.punch.mockReturnValue(submission.promise);
    await render();
    await click("تسجيل حضور");
    expect(calls.auth).not.toHaveBeenCalled();
    await click("تأكيد بـ التحقق الحيوي");
    expect(container.textContent).toContain("جارٍ التسجيل");
    expect(container.textContent).not.toContain("تم تسجيل حضورك");
    expect(Array.from(container.querySelectorAll("button")).some(el => el.textContent === "إلغاء")).toBe(false);
    expect(calls.begin).toHaveBeenCalledWith({ origin: "https://attendance.example.test" });
    expect(calls.auth).toHaveBeenCalledWith({ ...prepared, at: expect.any(Number) });
    expect(calls.punch).toHaveBeenCalledOnce();
    expect(calls.punch).toHaveBeenCalledWith({
      challengeId: prepared.challengeId, response, lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM,
      selfie: null, challengeFrame: null, livenessToken: null,
    });
    await act(async () => submission.reject(new Error("server rejected punch")));
    expect(container.textContent).toContain("server rejected punch");
    expect(container.textContent).not.toContain("تم تسجيل حضورك");
    expect(calls.meInvalidate).toHaveBeenCalledOnce();
    expect(calls.monthInvalidate).toHaveBeenCalledOnce();
  });

  it("shows confirmed success and the original sync warning only after resolution", async () => {
    const submission = deferred<any>();
    calls.punch.mockReturnValue(submission.promise);
    await render();
    await click("تسجيل حضور");
    await click("تأكيد بـ التحقق الحيوي");
    expect(container.textContent).not.toContain("بصمتك محفوظة");
    await act(async () => submission.resolve({ kind: "in", serverTime: 1795219200000, distanceM: 2, faceResult: null, syncPending: true }));
    expect(container.textContent).toContain("تم تسجيل حضورك");
    expect(container.textContent).toContain("بصمتك محفوظة");
    expect(container.textContent).toContain("لا تحتاج إعادة البصمة");
    expect(document.activeElement?.id).toBe("att-flow-title");
  });

  it("retries only the monthly query and leaves today's action available", async () => {
    calls.monthError = new Error("monthly read failure");
    await render();
    expect(container.querySelector('[data-operational-query-state="error"]')?.getAttribute("role")).toBe("alert");
    button(container, "تسجيل حضور");
    await click("إعادة المحاولة");
    expect(calls.monthRetry).toHaveBeenCalledOnce();
    expect(calls.meRetry).not.toHaveBeenCalled();
    expect(calls.begin).not.toHaveBeenCalled();
    expect(calls.punch).not.toHaveBeenCalled();
  });

  it("renders English labels, a named keyboard scroll region, and the local grid without the conflicting shared summary", async () => {
    calls.language = "en";
    calls.days = [{ date: "2026-11-21", status: "missing_out", statusLabel: "انصراف مفقود", halfDayAbsence: false, firstIn: 1795219200000, lastOut: null, lateMinutes: 5 }];
    await render();
    expect(container.querySelector('[data-milon-page="AttendancePunch"]')).toBeTruthy();
    expect(container.querySelector("h1")?.textContent).toBe("Attendance punch");
    expect(container.textContent).toContain("Missing check-out");
    expect(container.textContent).toContain("5 min");
    expect(container.querySelector("dl")?.className).toContain("grid-cols-2");
    expect(container.querySelector("dl")?.className).not.toContain("counter-summary");
    const region = container.querySelector('[role="region"]');
    expect(region?.getAttribute("tabindex")).toBe("0");
    expect(region?.getAttribute("aria-labelledby")).toBe("att-month");
    expect(region?.getAttribute("aria-describedby")).toBe("att-month-scroll");
    expect(container.querySelectorAll('th[scope="col"]')).toHaveLength(4);
  });
});
