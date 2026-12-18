import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPrivateMaintenancePhotoUrl, uploadPrivateMaintenancePhoto } from "./maintenancePhotoStorage";

describe("private maintenance photo storage", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.BUILT_IN_FORGE_API_URL = "https://forge.example.com";
    process.env.BUILT_IN_FORGE_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.unstubAllGlobals();
  });

  it("uploads a validated image under non-enumerable maintenance-private keys", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: "https://s3.example.com/put" }), { status: 200 }))
      .mockResolvedValueOnce(new Response("", { status: 200 }));

    const result = await uploadPrivateMaintenancePhoto({
      storeId: "store-sensitive-name",
      maintenanceId: "repair-sensitive-id",
      contentType: "image/jpeg",
      base64: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64"),
    });

    expect(result.fileKey).toMatch(/^maintenance-private\/[a-f0-9]{24}\/[a-f0-9]{24}\/[A-Za-z0-9_-]{24}\.jpg$/);
    expect(result.fileKey).not.toContain("store-sensitive-name");
    expect(result.fileKey).not.toContain("repair-sensitive-id");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid content before requesting storage", async () => {
    await expect(uploadPrivateMaintenancePhoto({ storeId: "s", maintenanceId: "m", contentType: "image/gif", base64: "Zm9v" })).rejects.toThrow("نوع الصورة غير مدعوم");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns a short-lived signed read URL", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ url: "https://s3.example.com/read?expires=300" }), { status: 200 }));
    await expect(getPrivateMaintenancePhotoUrl("maintenance-private/a/b/c.jpg")).resolves.toContain("expires=300");
  });
});
