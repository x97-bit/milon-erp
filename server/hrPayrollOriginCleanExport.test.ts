/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildHRPayrollAttendancePdfHtml } from "../client/src/utils/hrPayrollAttendanceReportExports";
import { prepareOriginCleanRasterLogo } from "../client/src/utils/originCleanRasterLogo";

const ONE_PIXEL_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL9tQAAAABJRU5ErkJggg==";
const DATA_URL = `data:image/png;base64,${ONE_PIXEL_PNG}`;
const PNG_BYTES = Uint8Array.from(Buffer.from(ONE_PIXEL_PNG, "base64"));
const SVG_AS_PNG_DATA_URL = `data:image/png;base64,${Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>").toString("base64")}`;
const GIF_AS_PNG_DATA_URL = `data:image/png;base64,${Buffer.from("GIF89a synthetic non-PNG bytes").toString("base64")}`;

class RasterImageMock {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 1;
  naturalHeight = 1;
  decoding = "async";

  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }

  decode(): Promise<void> {
    return Promise.resolve();
  }
}

class FileReaderMock {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;

  readAsDataURL(_blob: Blob): void {
    this.result = DATA_URL;
    queueMicrotask(() => this.onload?.());
  }
}

const minimalReport = {
  store: { name: "متجر الاختبار" },
  period: { month: 10, year: 2026, from: "2026-10-01", to: "2026-10-31", throughDate: "2026-10-25" },
  generatedAt: "2026-10-25T21:15:00.000Z",
  totalsByCurrency: [{ currency: "IQD", net: 100_000, employeeCount: 1 }],
  employees: [{
    id: "employee-a",
    name: "موظف الاختبار",
    currency: "IQD",
    payroll: { id: "payroll-a", status: "draft", base: 100_000, overtime: 0, bonuses: 0, deductions: 0, advances: 0, net: 100_000, updatedAt: "2026-10-25T21:15:00.000Z", paidAt: null, locked: false },
    attendance: {
      summary: { presentDays: 1, absentDays: 0, lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, workedMinutes: 480, missingCheckoutDays: 0 },
      days: [{ date: "2026-10-01", status: "present", checkInTime: "09:00", checkOutTime: "17:00", workedMinutes: 480, lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, missingCheckout: false, correction: null }],
    },
  }],
} as any;

describe("origin-clean HR PDF logo preparation", () => {
  beforeEach(() => {
    vi.stubGlobal("Image", RasterImageMock);
    vi.stubGlobal("FileReader", FileReaderMock);
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses a CORS-readable, credential-free redirect-following request before embedding a raster data URL", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response(PNG_BYTES, {
      status: 200,
      headers: { "content-type": "image/png", "content-length": String(PNG_BYTES.byteLength) },
    }));

    await expect(prepareOriginCleanRasterLogo("/manus-storage/milon.png")).resolves.toEqual({ kind: "image", dataUrl: DATA_URL });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:3000/manus-storage/milon.png",
      expect.objectContaining({ mode: "cors", credentials: "omit", redirect: "follow", referrerPolicy: "no-referrer", signal: expect.any(AbortSignal) }),
    );
  });

  it("does not fetch arbitrary foreign URLs and rejects SVG data URLs instead of putting them in capture HTML", async () => {
    const fetchMock = vi.mocked(fetch);
    await expect(prepareOriginCleanRasterLogo("https://foreign.invalid/logo.png")).resolves.toEqual({ kind: "unavailable" });
    await expect(prepareOriginCleanRasterLogo("data:image/svg+xml;base64,PHN2Zy8+")).resolves.toEqual({ kind: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns unavailable when browser CORS/network access fails, then the whole report renders with honest text branding", async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(prepareOriginCleanRasterLogo("/manus-storage/redirecting-logo.png")).resolves.toEqual({ kind: "unavailable" });
    const html = buildHRPayrollAttendancePdfHtml(minimalReport, null);
    expect(html).toContain("شعار غير متاح");
    expect(html).toContain("تقرير حضور ورواتب الموظفين");
    expect(html).toContain("100,000 IQD");
    expect(html).not.toContain("<img src=\"/manus-storage");
  });

  it("uses an already validated inline raster without a network request and keeps the capture image self-contained", async () => {
    await expect(prepareOriginCleanRasterLogo(DATA_URL)).resolves.toEqual({ kind: "image", dataUrl: DATA_URL });
    expect(fetch).not.toHaveBeenCalled();
    const html = buildHRPayrollAttendancePdfHtml(minimalReport, DATA_URL);
    expect(html).toContain(`<img src="${DATA_URL}" alt="Store logo" />`);
    expect(html).not.toContain("/manus-storage/");
  });

  it("returns unavailable when an otherwise valid raster fails browser decode", async () => {
    class DecodeFailureImageMock extends RasterImageMock {
      decode(): Promise<void> {
        return Promise.reject(new Error("synthetic decode failure"));
      }
    }
    vi.stubGlobal("Image", DecodeFailureImageMock);
    await expect(prepareOriginCleanRasterLogo(DATA_URL)).resolves.toEqual({ kind: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns unavailable before decode when the inline raster exceeds its byte limit", async () => {
    await expect(prepareOriginCleanRasterLogo(DATA_URL, { maxBytes: PNG_BYTES.byteLength - 1 })).resolves.toEqual({ kind: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects inline payloads whose bytes do not match their raster MIME declaration", async () => {
    await expect(prepareOriginCleanRasterLogo(SVG_AS_PNG_DATA_URL)).resolves.toEqual({ kind: "unavailable" });
    await expect(prepareOriginCleanRasterLogo(GIF_AS_PNG_DATA_URL)).resolves.toEqual({ kind: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });
});
