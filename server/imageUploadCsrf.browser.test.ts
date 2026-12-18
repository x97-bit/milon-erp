/* @vitest-environment jsdom */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ImageUploadError,
  MAX_UPLOAD_FILE_BYTES,
  imageUploadMessage,
  uploadErrorMessage,
  uploadImage,
} from "../client/src/lib/uploadImage";

const root = path.resolve(import.meta.dirname, "..");

function listSources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return listSources(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

function png(bytes = 64): Blob {
  return new Blob([new Uint8Array(bytes).fill(7)], { type: "image/png" });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("image upload helper (store logo, product images, support attachments)", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "milon_csrf=lab-token-123; path=/";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.cookie = "milon_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  });

  it("echoes the milon_csrf cookie in x-csrf-token and posts the JSON body the server parses", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { url: "/manus-storage/product-images/s1/1-logo.png", key: "k" }));
    const result = await uploadImage(png(), "store-logo-1.png");
    expect(result.url).toBe("/manus-storage/product-images/s1/1-logo.png");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/upload-image");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.headers["x-csrf-token"]).toBe("lab-token-123");
    expect(init.headers["Content-Type"]).toBe("application/json");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ filename: "store-logo-1.png", contentType: "image/png" });
    expect(typeof body.base64).toBe("string");
    expect(body.base64).not.toContain("data:");
  });

  it("retries once with the freshly issued token after a 419", async () => {
    fetchMock
      .mockImplementationOnce(async () => {
        document.cookie = "milon_csrf=fresh-token; path=/";
        return jsonResponse(419, { error: "CSRF token missing. Please retry.", code: "CSRF_RETRY" });
      })
      .mockResolvedValueOnce(jsonResponse(200, { url: "/manus-storage/x.png" }));
    await expect(uploadImage(png(), "a.png")).resolves.toMatchObject({ url: "/manus-storage/x.png" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].headers["x-csrf-token"]).toBe("fresh-token");
  });

  it("turns server rejections into specific Arabic messages", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(403, { error: "CSRF token validation failed" }));
    await expect(uploadImage(png(), "a.png")).rejects.toThrow("تعذر التحقق من الطلب، حدّث الصفحة ثم حاول مرة أخرى");
    fetchMock.mockResolvedValueOnce(jsonResponse(404, { error: "Not found" }));
    await expect(uploadImage(png(), "a.png")).rejects.toThrow(/انتهت الجلسة/);
    fetchMock.mockResolvedValueOnce(jsonResponse(413, { error: "حجم الملف كبير جداً (الحد الأقصى 5MB)" }));
    await expect(uploadImage(png(), "a.png")).rejects.toThrow("حجم الملف كبير جداً (الحد الأقصى 5MB)");
    fetchMock.mockResolvedValueOnce(jsonResponse(500, { error: "Storage not configured" }));
    await expect(uploadImage(png(), "a.png")).rejects.toThrow(/التخزين/);
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(uploadImage(png(), "a.png")).rejects.toThrow(/الاتصال بالخادم/);
  });

  it("rejects unsupported types and oversized files before any network call", async () => {
    await expect(uploadImage(new Blob(["x"], { type: "image/svg+xml" }), "a.svg")).rejects.toBeInstanceOf(ImageUploadError);
    await expect(uploadImage(new Blob(["x"], { type: "text/plain" }), "a.txt")).rejects.toThrow(/غير مدعوم/);
    const big = new Blob([new Uint8Array(MAX_UPLOAD_FILE_BYTES + 1)], { type: "image/jpeg" });
    await expect(uploadImage(big, "big.jpg")).rejects.toThrow(/كبير جداً/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(MAX_UPLOAD_FILE_BYTES).toBeLessThan((5 * 1024 * 1024 * 3) / 4);
  });

  it("keeps messages readable for unknown errors", () => {
    expect(imageUploadMessage(new Error("boom"))).toBe("فشل رفع الصورة، يرجى المحاولة مرة أخرى");
    expect(uploadErrorMessage(429)).toMatch(/انتظر/);
  });
});

describe("upload call sites", () => {
  it("never call /api/upload-image with a bare fetch (it would skip the CSRF header)", () => {
    const offenders = listSources(path.join(root, "client/src"))
      .filter((file) => !file.endsWith(path.join("lib", "uploadImage.ts")))
      .filter((file) => readFileSync(file, "utf8").includes("/api/upload-image"));
    expect(offenders.map((file) => path.relative(root, file))).toEqual([]);
  });

  it("route the store logo, product images and support attachments through uploadImage", () => {
    for (const file of ["client/src/pages/Settings.tsx", "client/src/components/ImageUpload.tsx", "client/src/pages/Support.tsx"]) {
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source, file).toContain('from "@/lib/uploadImage"');
      expect(source, file).toMatch(/uploadImage\(/);
      expect(source, file).not.toContain("new FormData()");
    }
  });

  it("server still requires the token and authentication on the upload endpoint", () => {
    const csrf = readFileSync(path.join(root, "server/middleware/csrf.ts"), "utf8");
    const exempt = csrf.slice(csrf.indexOf("const EXEMPT_PATHS"), csrf.indexOf("];", csrf.indexOf("const EXEMPT_PATHS")));
    expect(exempt).not.toContain("upload-image");
    const index = readFileSync(path.join(root, "server/index.ts"), "utf8");
    const start = index.indexOf('app.post("/api/upload-image"');
    expect(index.slice(start, start + 400)).toContain("requireLiveHttpPrincipal(req)");
  });
});
