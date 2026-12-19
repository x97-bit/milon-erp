/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FinancialStatement } from "../shared/financialStatement";

const ONE_PIXEL_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL9tQAAAABJRU5ErkJggg==";
const DATA_URL = `data:image/png;base64,${ONE_PIXEL_PNG}`;
const PNG_BYTES = Uint8Array.from(Buffer.from(ONE_PIXEL_PNG, "base64"));
const LIMIT_BYTES = 2 * 1024 * 1024;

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

function statement(overrides: Partial<FinancialStatement> = {}): FinancialStatement {
  return {
    kind: "debt",
    id: "debt-logo-1",
    title: "كشف اختبار الشعار",
    storeName: "متجر الاختبار",
    storePhone: null,
    storeAddress: null,
    partyName: "عميل الاختبار",
    partyPhone: null,
    description: "بيان اختبار",
    direction: "receivable",
    currency: "IQD",
    status: "active",
    issuedAt: "2026-10-28T00:00:00.000Z",
    period: { dateFrom: "2026-10-01", dateTo: "2026-10-31" },
    openingBalance: 100_000,
    periodIncreases: 25_000,
    periodDecreases: 10_000,
    closingBalance: 115_000,
    currentBalance: 91_000,
    registeredTotal: 125_000,
    registeredPaid: 34_000,
    warnings: [],
    rows: [{
      id: "row-logo-1",
      date: "2026-10-03",
      description: "حركة اختبار",
      reference: "REF-LOGO",
      increase: 25_000,
      decrease: 0,
      balance: 125_000,
      paymentMethod: "cash",
      notes: null,
    }],
    schedule: null,
    ...overrides,
  };
}

async function exportsModule() {
  return import("../client/src/utils/financialStatementExports");
}

function popupDocument(imagesComplete = true, imageFails = false): Document {
  const doc = document.implementation.createHTMLDocument("print statement");
  const originalWrite = doc.write.bind(doc);
  vi.spyOn(doc, "write").mockImplementation((html: string) => {
    originalWrite(html);
    for (const image of Array.from(doc.images)) {
      Object.defineProperties(image, {
        complete: { configurable: true, get: () => imagesComplete },
        naturalWidth: { configurable: true, get: () => imageFails ? 0 : 1 },
      });
      Object.defineProperty(image, "decode", {
        configurable: true,
        value: imageFails ? vi.fn(() => Promise.reject(new Error("decode failure"))) : vi.fn(() => Promise.resolve()),
      });
      if (!imagesComplete && imageFails) {
        Object.defineProperty(image, "addEventListener", {
          configurable: true,
          value: (type: string, listener: EventListener) => {
            if (type === "error") listener(new Event("error"));
          },
        });
      }
      if (!imagesComplete && !imageFails) window.setTimeout(() => image.dispatchEvent(new Event("load")), 0);
    }
  });
  Object.defineProperty(doc, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  return doc;
}

describe("financial statement logo export in the browser", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("Image", RasterImageMock);
    vi.stubGlobal("FileReader", FileReaderMock);
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  describe("prepareFinancialStatementLogo", () => {
    it("converts a same-origin CORS-readable raster with credential-free, no-referrer fetch", async () => {
      vi.mocked(fetch).mockResolvedValue(new Response(PNG_BYTES, {
        status: 200,
        headers: { "content-type": "image/png", "content-length": String(PNG_BYTES.byteLength) },
      }));
      const { prepareFinancialStatementLogo } = await exportsModule();

      await expect(prepareFinancialStatementLogo("/manus-storage/store-logo.png")).resolves.toBe(DATA_URL);
      expect(fetch).toHaveBeenCalledWith(
        "http://localhost:3000/manus-storage/store-logo.png",
        expect.objectContaining({
          mode: "cors",
          credentials: "omit",
          redirect: "follow",
          referrerPolicy: "no-referrer",
          signal: expect.any(AbortSignal),
        }),
      );
    });

    it.each([
      ["network", () => Promise.reject(new TypeError("Failed to fetch"))],
      ["not found", () => Promise.resolve(new Response("missing", { status: 404, headers: { "content-type": "image/png" } }))],
      ["HTML", () => Promise.resolve(new Response("<html>not an image</html>", { status: 200, headers: { "content-type": "text/html" } }))],
      ["SVG", () => Promise.resolve(new Response("<svg/>", { status: 200, headers: { "content-type": "image/svg+xml" } }))],
      ["oversize", () => Promise.resolve(new Response(PNG_BYTES, { status: 200, headers: { "content-type": "image/png", "content-length": String(LIMIT_BYTES + 1) } }))],
    ])("returns null rather than throwing for %s logo input", async (_caseName, response) => {
      vi.mocked(fetch).mockImplementation(response as () => Promise<Response>);
      const { prepareFinancialStatementLogo } = await exportsModule();

      await expect(prepareFinancialStatementLogo("/manus-storage/bad-logo")).resolves.toBeNull();
    });

    it("returns null when browser decoding rejects after a raster download", async () => {
      class DecodeFailureImageMock extends RasterImageMock {
        decode(): Promise<void> {
          return Promise.reject(new Error("synthetic decode failure"));
        }
      }
      vi.stubGlobal("Image", DecodeFailureImageMock);
      vi.mocked(fetch).mockResolvedValue(new Response(PNG_BYTES, {
        status: 200,
        headers: { "content-type": "image/png", "content-length": String(PNG_BYTES.byteLength) },
      }));
      const { prepareFinancialStatementLogo } = await exportsModule();

      await expect(prepareFinancialStatementLogo("/manus-storage/undecodable.png")).resolves.toBeNull();
    });

    it("accepts a CORS-readable custom HTTPS logo without credentials", async () => {
      vi.mocked(fetch).mockResolvedValue(new Response(PNG_BYTES, {
        status: 200,
        headers: { "content-type": "image/png", "content-length": String(PNG_BYTES.byteLength) },
      }));
      const { prepareFinancialStatementLogo } = await exportsModule();

      await expect(prepareFinancialStatementLogo("https://cdn.example.test/brand.png")).resolves.toBe(DATA_URL);
      expect(fetch).toHaveBeenCalledWith(
        "https://cdn.example.test/brand.png",
        expect.objectContaining({ credentials: "omit", mode: "cors", referrerPolicy: "no-referrer", signal: expect.any(AbortSignal) }),
      );
    });

    it("uses an inline valid raster without fetching and rejects inline SVG", async () => {
      const { prepareFinancialStatementLogo } = await exportsModule();

      await expect(prepareFinancialStatementLogo(DATA_URL)).resolves.toBe(DATA_URL);
      await expect(prepareFinancialStatementLogo("data:image/svg+xml;base64,PHN2Zy8+")).resolves.toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  it("prints a real popup document with text fallback when its image fails, without mutating the statement", async () => {
    const subject = statement();
    const before = structuredClone(subject);
    vi.mocked(fetch).mockRejectedValue(new TypeError("logo offline"));
    const doc = popupDocument();
    const popup = {
      closed: false,
      document: doc,
      focus: vi.fn(),
      print: vi.fn(),
      close: vi.fn(),
    };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    const { printFinancialStatement } = await exportsModule();

    await expect(printFinancialStatement(subject, { logoUrl: "https://cdn.example.test/offline.png" })).resolves.toBeUndefined();

    expect(popup.print).toHaveBeenCalledOnce();
    expect(doc.body.textContent).not.toContain("MILON");
    expect(doc.body.textContent).toContain("الشعار غير متاح");
    expect(doc.querySelector(".brand-logo-fallback")).not.toBeNull();
    expect(doc.querySelector(".brand-logo")).toBeNull();
    expect(doc.documentElement.outerHTML).toContain(".amount{color:#111!important}");
    expect(doc.documentElement.outerHTML).toContain("@page{size:A4 portrait;margin:0}");
    expect(doc.body.textContent).toContain("100,000 IQD");
    expect(doc.body.textContent).toContain("01/10/2026");
    expect(doc.body.textContent).toContain("31/10/2026");
    expect(subject).toEqual(before);
  });

  it("replaces a late failed image in a real print document and still prints", async () => {
    const doc = popupDocument(false, true);
    const popup = { closed: false, document: doc, focus: vi.fn(), print: vi.fn(), close: vi.fn() };
    vi.mocked(fetch).mockResolvedValue(new Response(PNG_BYTES, {
      status: 200,
      headers: { "content-type": "image/png", "content-length": String(PNG_BYTES.byteLength) },
    }));
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    const { printFinancialStatement } = await exportsModule();

    await expect(printFinancialStatement(statement(), { logoUrl: "https://cdn.example.test/event-failure.png" })).resolves.toBeUndefined();
    expect(doc.querySelector(".brand-logo-fallback")?.textContent).toContain("الشعار غير متاح");
    expect(popup.print).toHaveBeenCalledOnce();
  });

  it("downloads A4 PDF pages even when logo preparation returns null", async () => {
    const rendered = vi.fn(async () => ({ width: 794, height: 1123, toDataURL: () => "data:image/jpeg;base64,canvas" }));
    const pdf = { addPage: vi.fn(), addImage: vi.fn(), output: vi.fn(() => new Blob(["pdf"], { type: "application/pdf" })) };
    vi.doMock("html2canvas", () => ({ default: rendered }));
    vi.doMock("jspdf", () => ({ default: vi.fn(() => pdf) }));
    vi.mocked(fetch).mockRejectedValue(new TypeError("logo offline"));
    vi.stubGlobal("URL", { ...URL, createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const iframeDocument = document.implementation.createHTMLDocument("pdf statement");
    Object.defineProperty(iframeDocument, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
    const appendChild = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
      if (node instanceof HTMLIFrameElement) Object.defineProperty(node, "contentDocument", { configurable: true, value: iframeDocument });
      return appendChild(node);
    });
    const { downloadFinancialStatementPdf } = await exportsModule();

    await expect(downloadFinancialStatementPdf(statement(), { logoUrl: "https://cdn.example.test/offline.png" })).resolves.toBeUndefined();

    expect(rendered).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({ backgroundColor: "#fffdf8", useCORS: true }));
    expect(pdf.addImage).toHaveBeenCalledTimes(2);
    expect(pdf.addPage).toHaveBeenCalledWith("a4", "portrait");
    expect(click).toHaveBeenCalledOnce();
    expect(iframeDocument.body.textContent).not.toContain("MILON");
    expect(iframeDocument.body.textContent).toContain("الشعار غير متاح");
  });
});
