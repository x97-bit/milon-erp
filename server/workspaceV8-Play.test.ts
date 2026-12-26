/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  token: "public-purpose-token",
  reducedMotion: true,
  queries: {} as Record<string, any>,
  payloads: {} as Record<string, any[]>,
  pending: {} as Record<
    string,
    { resolve: (value: any) => void; reject: (error: Error) => void }
  >,
}));
vi.mock("wouter", () => ({ useParams: () => ({ token: state.token }), useSearch: () => window.location.search.slice(1) }));
vi.mock("@/contexts/ThemeContext", () => ({
  useTheme: () => ({ theme: "light" }),
}));
vi.mock("framer-motion", async () => {
  const { createElement } = await import("react");
  const passthrough =
    (tag: string) =>
    ({ children, initial, animate, transition, ...props }: any) =>
      createElement(tag, props, children);
  return {
    motion: { div: passthrough("div") },
    useReducedMotion: () => state.reducedMotion,
  };
});
vi.mock("@/lib/trpc", async () => {
  const { useState } = await import("react");
  const query = (name: string) => ({
    useQuery: (_payload: any, options: any) =>
      options?.enabled === false
        ? {
            data: undefined,
            isLoading: false,
            isError: false,
            isFetching: false,
            refetch: vi.fn(),
          }
        : state.queries[name],
  });
  const mutation = (name: string) => ({
    useMutation: (options: any) => {
      const [isPending, setPending] = useState(false);
      const [error, setError] = useState<Error | null>(null);
      return {
        isPending,
        error,
        mutate: (payload: any) => {
          (state.payloads[name] ||= []).push(payload);
          setPending(true);
          setError(null);
          void new Promise((resolve, reject) => {
            state.pending[name] = { resolve, reject };
          }).then(
            value => {
              setPending(false);
              options.onSuccess?.(value);
            },
            failure => {
              setPending(false);
              setError(failure);
              options.onError?.(failure);
            }
          );
        },
      };
    },
  });
  return {
    trpc: {
      game: {
        checkStatus: query("status"),
        getWheelPrizes: query("prizes"),
        getActiveRaffles: query("raffles"),
        getActivePredictions: query("predictions"),
        getRemainingSpins: query("remaining"),
        getMyPrediction: query("myPrediction"),
        verifyCustomer: mutation("verify"),
        spin: mutation("spin"),
        submitPrediction: mutation("prediction"),
      },
    },
  };
});
import Play from "@/pages/Play";

let container: HTMLDivElement;
let root: Root;
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
const ready = (data: any) => ({
  data,
  isLoading: false,
  isError: false,
  isFetching: false,
  refetch: vi.fn(async () => ({ data, isError: false })),
});
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.useFakeTimers();
  localStorage.clear();
  state.token = "public-purpose-token";
  state.reducedMotion = true;
  state.payloads = {};
  state.pending = {};
  state.queries = {
    status: ready({ enabled: true, tokenType: "game" }),
    prizes: ready([
      { id: 1, nameAr: "جائزة صناعية طويلة غير مقتطعة", color: "#19867B" },
    ]),
    remaining: ready({ remaining: 2, limit: 3 }),
    predictions: ready([]),
    raffles: ready([]),
    myPrediction: ready({ submitted: false }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
  } as any);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function mount() {
  await act(async () => root.render(createElement(Play)));
}
function button(label: string) {
  const found = Array.from(
    container.querySelectorAll<HTMLButtonElement>("button")
  ).find(element => element.textContent?.includes(label));
  if (!found) throw new Error(`Button not found: ${label}`);
  return found;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
async function enterPhone(value: string) {
  await act(async () => {
    const field = container.querySelector<HTMLInputElement>("#play-phone")!;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submitPhone() {
  await act(async () =>
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
}
async function verify() {
  await enterPhone("  +9647701234567  ");
  await submitPhone();
  await act(async () => state.pending.verify.resolve({ verified: true }));
}

describe("Workspace v8 Play — scoped public participation presentation", () => {
  it("labels and isolates the phone, awaits rejection, retains the draft and submits the original trimmed payload once", async () => {
    await mount();
    expect(
      container.querySelector('label[for="play-phone"]')?.textContent
    ).toBe("رقم الهاتف");
    expect(container.querySelector<HTMLInputElement>("#play-phone")?.dir).toBe(
      "ltr"
    );
    await enterPhone("  +9647701234567  ");
    await submitPhone();
    await submitPhone();
    expect(state.payloads.verify).toEqual([
      { token: state.token, phone: "+9647701234567" },
    ]);
    expect(
      container.querySelector<HTMLInputElement>("#play-phone")?.readOnly
    ).toBe(true);
    expect(button("جارٍ التحقق").disabled).toBe(true);
    expect(container.querySelector("form")?.getAttribute("aria-busy")).toBe(
      "true"
    );
    expect(container.textContent).not.toContain("أهلاً بك");
    await act(async () =>
      state.pending.verify.reject(new Error("رفض التحقق الصناعي"))
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "رفض التحقق الصناعي"
    );
    expect(
      container.querySelector<HTMLInputElement>("#play-phone")?.value
    ).toBe("  +9647701234567  ");
    expect(
      container.querySelector<HTMLInputElement>("#play-phone")?.readOnly
    ).toBe(false);
    expect(
      container.querySelector("#play-phone")?.getAttribute("aria-describedby")
    ).toBe("play-phone-help play-phone-error");
    expect(container.textContent).not.toContain("أهلاً بك");
  });

  it("announces a rejected spin beside the wheel, with no invented result or automatic mutation retry", async () => {
    await mount();
    await verify();
    expect(container.querySelector("li")?.textContent).toBe(
      "جائزة صناعية طويلة غير مقتطعة"
    );
    expect(container.querySelector("canvas")?.getAttribute("aria-hidden")).toBe(
      "true"
    );
    expect(container.textContent).toContain("الدوران رمزي");
    await click("دوّر العجلة");
    expect(state.payloads.spin).toEqual([
      { token: state.token, phone: "+9647701234567" },
    ]);
    expect(button("جارٍ تأكيد النتيجة").disabled).toBe(true);
    expect(container.textContent).not.toContain("مبروك!");
    await act(async () =>
      state.pending.spin.reject(new Error("رفض الدوران الصناعي"))
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "رفض الدوران الصناعي"
    );
    expect(container.textContent).not.toContain("مبروك!");
    expect(state.payloads.spin).toHaveLength(1);
    // Re-read eligibility, never automatically mutate. This fixture still has
    // attempts available after the server rejects the original spin.
    expect(state.queries.remaining.refetch).toHaveBeenCalledTimes(1);
    expect(state.queries.prizes.refetch).toHaveBeenCalledTimes(1);
    expect(button("دوّر العجلة").disabled).toBe(false);
  });

  it("uses only a confirmed server prize and does not offer another spin during presentation", async () => {
    state.reducedMotion = false;
    await mount();
    await verify();
    await click("دوّر العجلة");
    expect(container.textContent).not.toContain("النتيجة الخادمية");
    await act(async () =>
      state.pending.spin.resolve({
        prize: { name: "النتيجة الخادمية", type: "gift" },
      })
    );
    expect(container.textContent).not.toContain("العب مرة أخرى");
    await act(async () => vi.advanceTimersByTime(4000));
    expect(container.textContent).toContain("النتيجة الخادمية");
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "مبروك!"
    );
    expect(state.queries.remaining.refetch).toHaveBeenCalledTimes(1);
    expect(state.payloads.spin).toHaveLength(1);
  });

  it("does not fabricate remaining attempts or an empty prize list while reading, and distinguishes link errors", async () => {
    state.queries.status = { ...ready(undefined), isError: true };
    await mount();
    expect(container.textContent).toContain("تعذر قراءة المشاركة");
    expect(container.textContent).not.toContain("ترقّب!");
    await click("إعادة القراءة");
    expect(state.queries.status.refetch).toHaveBeenCalledTimes(1);
    state.queries.status = ready({ enabled: true, tokenType: "game" });
    await mount();
    state.queries.remaining = {
      ...ready(undefined),
      isLoading: true,
      isFetching: true,
    };
    state.queries.prizes = {
      ...ready(undefined),
      isLoading: true,
      isFetching: true,
    };
    await verify();
    expect(container.textContent).toContain("جارٍ قراءة المحاولات المتبقية");
    expect(container.textContent).toContain("جارٍ تحميل الجوائز");
    expect(container.textContent).not.toContain("لا توجد جوائز");
    expect(container.textContent).not.toContain("استنفدت");
    expect(container.querySelector(".counter-summary")).toBeNull();
    expect(state.payloads.spin).toBeUndefined();
  });

  it("keeps the selected prediction draft on rejection and locks choices until its unchanged payload resolves", async () => {
    state.queries.status = ready({ enabled: true, tokenType: "prediction" });
    state.queries.predictions = ready([
      {
        id: 7,
        title: "توقع صناعي",
        description: null,
        options: ["أ", "ب"],
        prizeDescription: "جائزة",
        deadline: Date.now() + 120000,
      },
    ]);
    await mount();
    await verify();
    await click("أ");
    await click("تأكيد التوقع");
    expect(state.payloads.prediction).toEqual([
      {
        token: state.token,
        contestId: 7,
        phone: "+9647701234567",
        selectedOption: "أ",
      },
    ]);
    expect(button("أ").getAttribute("aria-pressed")).toBe("true");
    expect(button("أ").disabled).toBe(true);
    expect(button("ب").disabled).toBe(true);
    expect(container.textContent).not.toContain("تم تسجيل توقعك");
    await act(async () =>
      state.pending.prediction.reject(new Error("رفض التوقع الصناعي"))
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "رفض التوقع الصناعي"
    );
    expect(button("أ").getAttribute("aria-pressed")).toBe("true");
    expect(button("أ").disabled).toBe(false);
    expect(container.textContent).not.toContain("تم تسجيل توقعك");
    await click("تأكيد التوقع");
    await act(async () => state.pending.prediction.resolve({ success: true }));
    expect(container.textContent).toContain("تم تسجيل توقعك: أ");
  });

  it("waits for previous prediction eligibility, closes an elapsed deadline, and follows the existing English locale key", async () => {
    localStorage.setItem("milon-public-language", "en");
    state.queries.status = ready({ enabled: true, tokenType: "prediction" });
    state.queries.predictions = ready([
      {
        id: 7,
        title: "توقع صناعي",
        description: null,
        options: ["A", "B"],
        prizeDescription: "جائزة",
        deadline: Date.now() + 60000,
      },
    ]);
    state.queries.myPrediction = { ...ready(undefined), isLoading: true };
    await mount();
    await verify();
    expect(
      container.querySelector('[data-milon-page="Play"]')?.getAttribute("dir")
    ).toBe("ltr");
    expect(container.textContent).toContain("Checking your previous entry");
    expect(container.querySelector('[aria-pressed="false"]')).toBeNull();
    state.queries.myPrediction = ready({ submitted: false });
    await act(async () => vi.advanceTimersByTime(60000));
    expect(container.textContent).toContain("Entries are closed");
    expect(state.payloads.prediction).toBeUndefined();
    expect(localStorage.getItem("milon-public-language")).toBe("en");
    expect(localStorage.getItem("theme")).toBeNull();
  });
});
