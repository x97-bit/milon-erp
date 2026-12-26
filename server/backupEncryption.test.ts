// Batch 9 DBP-08: backup encryption has its own key lifecycle, a versioned key-id
// envelope and a decrypt-only keyring; legacy JWT-derived payloads stay restorable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Key/envelope fixtures need no infrastructure. scheduledBackup imports db,
// whose real module otherwise starts Redis even without executing a query.
vi.mock("./db", () => ({ db: {}, pool: {} }));

import { fullCatalogFixture } from "./backupFullCatalogFixture";
const SECRET_A = "synthetic-backup-secret-A-0123456789abcdef";
const SECRET_B = "synthetic-backup-secret-B-0123456789abcdef";
const snapshot = () => {
  const data = fullCatalogFixture({ sales: { rows: [{ id: "sale-1", storeId: "store-1" }] }, stores: { rows: [{ id: "store-1" }] } });
  return JSON.stringify({ metadata: { encryption: "aes-256-gcm", tables: Object.keys(data).length, totalRows: Object.values(data).reduce((n: number, table: any) => n + table.rows.length, 0) }, data });
};
let saved: NodeJS.ProcessEnv;
async function fresh() {
  vi.resetModules();
  return {
    enc: await import("./backupEncryption"),
    sched: await import("./scheduledBackup"),
    legacy: await import("./utils/encryption"),
  };
}
beforeEach(() => {
  saved = { ...process.env };
  process.env.JWT_SECRET = "synthetic-jwt-secret-1";
  delete process.env.BACKUP_ENCRYPTION_SECRET;
  delete process.env.BACKUP_ENCRYPTION_PREVIOUS_SECRETS;
});
afterEach(() => { process.env = saved; });

describe("DBP-08 backup key lifecycle", () => {
  it("keeps the legacy iv:data:tag format when no dedicated key is configured", async () => {
    const { enc, sched } = await fresh();
    const payload = enc.encryptBackupPayload(snapshot());
    expect(payload.split(":")).toHaveLength(3);
    expect(sched.validateBackupForRestore(payload).metadata.totalRows).toBe(4);
    expect(enc.backupKeyStatus()).toEqual({ mode: "legacy-jwt", keyId: null, previousKeys: 0 });
  });
  it("writes a v2 envelope with a key id that is not the secret or the key", async () => {
    process.env.BACKUP_ENCRYPTION_SECRET = SECRET_A;
    const { enc } = await fresh();
    const payload = enc.encryptBackupPayload(snapshot());
    const [version, kid] = payload.split(":");
    expect(version).toBe("v2");
    expect(kid).toMatch(/^[0-9a-f]{16}$/);
    expect(payload).not.toContain(SECRET_A);
    expect(enc.backupKeyStatus()).toEqual({ mode: "dedicated", keyId: kid, previousKeys: 0 });
  });
  it("a dedicated-key backup survives rotation of the session secret (JWT_SECRET)", async () => {
    process.env.BACKUP_ENCRYPTION_SECRET = SECRET_A;
    let { enc } = await fresh();
    const payload = enc.encryptBackupPayload(snapshot());
    process.env.JWT_SECRET = "synthetic-jwt-secret-ROTATED";
    const { sched } = await fresh();
    expect(sched.validateBackupForRestore(payload).data.sales.rows).toEqual(JSON.parse(snapshot()).data.sales.rows);
  });
  it("a rotated backup key stays restorable through the decrypt-only keyring, and new backups use the new key", async () => {
    process.env.BACKUP_ENCRYPTION_SECRET = SECRET_A;
    const oldPayload = (await fresh()).enc.encryptBackupPayload(snapshot());
    process.env.BACKUP_ENCRYPTION_SECRET = SECRET_B;
    let mods = await fresh();
    expect(() => mods.sched.validateBackupForRestore(oldPayload)).toThrow("could not be decrypted");
    process.env.BACKUP_ENCRYPTION_PREVIOUS_SECRETS = SECRET_A;
    mods = await fresh();
    expect(mods.sched.validateBackupForRestore(oldPayload).metadata.totalRows).toBe(4);
    const newPayload = mods.enc.encryptBackupPayload(snapshot());
    expect(newPayload.split(":")[1]).not.toBe(oldPayload.split(":")[1]);
    expect(mods.enc.backupKeyStatus().previousKeys).toBe(1);
  });
  it("legacy JWT-derived backups remain restorable after a dedicated key is introduced", async () => {
    const legacyPayload = (await fresh()).legacy.encrypt(snapshot());
    process.env.BACKUP_ENCRYPTION_SECRET = SECRET_A;
    const { sched } = await fresh();
    expect(sched.validateBackupForRestore(legacyPayload).metadata.totalRows).toBe(4);
  });
  it("rejects tampered v2 and legacy payloads and never returns them as plaintext", async () => {
    process.env.BACKUP_ENCRYPTION_SECRET = SECRET_A;
    const { enc, sched, legacy } = await fresh();
    const v2 = enc.encryptBackupPayload(snapshot()).split(":");
    const flipped = Buffer.from(v2[3], "base64"); flipped[0] ^= 1; v2[3] = flipped.toString("base64");
    expect(() => enc.decryptBackupPayload(v2.join(":"))).toThrow("failed authentication");
    expect(() => sched.validateBackupForRestore(v2.join(":"))).toThrow("could not be decrypted");
    const lg = legacy.encrypt(snapshot()).split(":");
    const lgFlip = Buffer.from(lg[1], "base64"); lgFlip[0] ^= 1; lg[1] = lgFlip.toString("base64");
    expect(() => enc.decryptBackupPayload(lg.join(":"))).toThrow("legacy key");
    expect(() => enc.decryptBackupPayload("not-an-envelope")).toThrow();
  });
  it("refuses a short dedicated secret instead of silently weakening encryption, without echoing it", async () => {
    process.env.BACKUP_ENCRYPTION_SECRET = "too-short-secret";
    const { enc } = await fresh();
    let message = "";
    try { enc.encryptBackupPayload(snapshot()); } catch (error) { message = (error as Error).message; }
    expect(message).toContain("at least 32");
    expect(message).not.toContain("too-short-secret");
  });
  it("names an unknown key id without revealing any key material", async () => {
    process.env.BACKUP_ENCRYPTION_SECRET = SECRET_A;
    const payload = (await fresh()).enc.encryptBackupPayload(snapshot());
    process.env.BACKUP_ENCRYPTION_SECRET = SECRET_B;
    const { enc } = await fresh();
    let message = "";
    try { enc.decryptBackupPayload(payload); } catch (error) { message = (error as Error).message; }
    expect(message).toContain(payload.split(":")[1]);
    expect(message).not.toContain(SECRET_A);
    expect(message).not.toContain(SECRET_B);
  });
});
