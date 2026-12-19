import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ values: vi.fn(), getConnection: vi.fn() }));
vi.mock("./db", () => ({
  db: { insert: vi.fn(() => ({ values: h.values })), select: () => { throw new Error("DB READ FORBIDDEN"); }, update: () => { throw new Error("DB UPDATE FORBIDDEN"); } },
  pool: { getConnection: h.getConnection },
}));
vi.mock("mysql2/promise", () => ({ default: { createPool: () => { throw new Error("REAL DATABASE/RESTORE FORBIDDEN"); } } }));
vi.mock("./backupEncryption", () => ({ encryptBackupPayload: () => { throw new Error("BACKUP ENCRYPTION FORBIDDEN"); }, decryptBackupPayload: () => { throw new Error("RESTORE FORBIDDEN"); } }));
vi.mock("./renewalRequestsFlag", () => ({ renewalRequestsEnabled: () => false }));
import { backupHandler } from "./scheduledBackup";
beforeEach(() => {
  vi.clearAllMocks();
  // Synthetic notification settings only. The test never reads real configuration.
  vi.stubEnv("BUILT_IN_FORGE_API_URL", "https://synthetic.invalid"); vi.stubEnv("BUILT_IN_FORGE_API_KEY", "synthetic-key");
  h.getConnection.mockRejectedValue(new Error("SECRET sql INSERT customer password=SECRET https://private.invalid?token=SECRET"));
  h.values.mockResolvedValue({});
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (!url.endsWith("/webdevtoken.v1.WebDevService/SendNotification")) throw new Error("STORAGE OR NETWORK FORBIDDEN");
    return { ok: true }; // No real request.
  }));
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function response() { const res: any = { status: vi.fn(() => res), json: vi.fn() }; return res; }
describe("B4 actual failed attempt handler with strictly fake activity", () => {
  it("logs one redacted failed attempt and never exposes SQL, message, stack or tokens", async () => {
    const res = response(); await backupHandler({} as any, res);
    expect(h.getConnection).toHaveBeenCalledOnce(); expect(h.values).toHaveBeenCalledOnce();
    const audit = h.values.mock.calls[0][0];
    expect(audit.action).toBe("backup_attempt_failed"); expect(audit.userId).toBeNull();
    expect(JSON.parse(audit.details).summary).toContain("Backup attempt failed");
    expect(res.status).toHaveBeenCalledWith(500); expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: "BACKUP_FAILED" }));
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.stringify([audit, vi.mocked(fetch).mock.calls, vi.mocked(console.error).mock.calls, res.json.mock.calls])).not.toMatch(/SECRET|INSERT|password|private\.invalid/);
  });
  it("DB outage preserves the failure response and emits only a redacted persistence warning", async () => {
    h.values.mockRejectedValue(new Error("DB SECRET"));
    const res = response(); await backupHandler({} as any, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(console.error).toHaveBeenCalledWith("[Backup] Failed attempt could not be persisted to the audit log");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("SECRET");
  });
});
