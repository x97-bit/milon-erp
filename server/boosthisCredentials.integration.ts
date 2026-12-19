import { describe, expect, it } from "vitest";

const runExternal = process.env.RUN_BOOSTHIS_CREDENTIAL_TEST === "1";
const describeExternal = runExternal ? describe : describe.skip;

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describeExternal("Boosthis credentials", () => {
  const inviteKey = process.env.BOOSTHIS_INVITE_KEY ?? "";
  const webInstallId = process.env.VITE_BOOSTHIS_INSTALL_ID ?? "";
  const serverInstallId = process.env.BOOSTHIS_INSTALL_ID ?? "";

  it("registers the Milon browser and server installs with the supplied project key", async () => {
    expect(inviteKey).toMatch(/^bk_[A-Za-z0-9._-]{16,}$/);
    expect(webInstallId).toMatch(UUID_V4);
    expect(serverInstallId).toMatch(UUID_V4);

    for (const install of [
      { installId: webInstallId, runtime: "web", appName: "Milon ERP Web" },
      { installId: serverInstallId, runtime: "node", appName: "Milon ERP Server" },
    ]) {
      const response = await fetch("https://www.boosthis.com/api/installs/consent", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${inviteKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...install,
          packageVersion: "integration-check",
          telemetryMode: "reduced",
        }),
      });

      expect(response.status).toBeGreaterThanOrEqual(200);
      expect(response.status).toBeLessThan(300);
      await response.body?.cancel();
    }
  }, 20_000);
});
