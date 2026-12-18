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

describe("PPL-05 face return to consent", () => {
  it("unmounts capture, returns focus to consent and does not prepare or create a passkey", async () => {
    mocks.faceRequired = true; await render();
    await act(async () => host.querySelector<HTMLButtonElement>("#att-consent")?.click()); await click("ابدأ");
    expect(button("العودة إلى الموافقة")).toBeTruthy(); expect(button("التقاط اختباري")).toBeTruthy();
    await click("العودة إلى الموافقة");
    expect(host.textContent).toContain("الموافقة والخصوصية"); expect(host.textContent).not.toContain("التقاط اختباري");
    expect(document.activeElement?.textContent).toBe("الموافقة والخصوصية");
    expect(button("ابدأ").disabled).toBe(true);
    expect(mocks.begin).not.toHaveBeenCalled(); expect(mocks.registration).not.toHaveBeenCalled(); expect(mocks.finish).not.toHaveBeenCalled(); expect(mocks.checkFace).not.toHaveBeenCalled();
  });
});
