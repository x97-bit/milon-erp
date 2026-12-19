import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const script = path.join(root, "scripts/bootstrap-empty-database.mjs");
const known = {
  "0029_black_blue_marvel.sql": "6ca0a3d19f070620a4828f26b1f76fede6ab4b73d36ba2aa6c1d55b22b739194",
  "0030_red_jimmy_woo.sql": "ae8f2a785aabb011542f44d85845f250c66c14005a0fad2ec7cd1f2619ca5728",
  "0034_nosy_lifeguard.sql": "c07faa898c5a9c82f55a36cca08b6458d410ec516720bae65ca84d995205bce9",
  "0037_calm_hammerhead.sql": "230171fcc35f97e1954bca5f14fbb97e4d87d0c0ba118c0d6d26dc60814928c1",
};

describe("fresh database bootstrap guard", () => {
  it("refuses an absent explicit target confirmation before any DB connection", () => {
    const env = {
      ...process.env,
      DATABASE_URL: "mysql://synthetic@127.0.0.1:9/milon_example_123456_test",
      MILON_BOOTSTRAP_CONFIRM_EMPTY_DATABASE: "",
    };
    const result = spawnSync(process.execPath, [script], { cwd: root, env, encoding: "utf8", timeout: 10_000 });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("explicitly confirmed");
    expect(result.stderr).not.toContain("ECONNREFUSED");
  });

  it("refuses a target database without a protected milon_ name", () => {
    const name = "customers";
    const result = spawnSync(process.execPath, [script], {
      cwd: root,
      env: {
        ...process.env,
        DATABASE_URL: `mysql://synthetic@127.0.0.1:9/${name}`,
        MILON_BOOTSTRAP_CONFIRM_EMPTY_DATABASE: name,
      },
      encoding: "utf8", timeout: 10_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("explicitly confirmed");
    expect(result.stderr).not.toContain("ECONNREFUSED");
  });

  it("pins every corrected historical source to its reviewed SHA-256", () => {
    const source = readFileSync(script, "utf8");
    expect(source).toContain("Number(count.total) !== 0");
    expect(source).toContain("temp");
    for (const [file, sha256] of Object.entries(known)) {
      const bytes = readFileSync(path.join(root, "drizzle/migrations", file));
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
      expect(source).toContain(sha256);
    }
  });
});
