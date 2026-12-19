import { createSign, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isoCBOR, verifySignature } from "@simplewebauthn/server/helpers";

/**
 * Regression guard for attendance passkey sign-in.
 *
 * Platform authenticators (Face ID / Touch ID / Android) sign with ES256 and
 * return a DER-encoded ECDSA signature. @simplewebauthn/server unwraps it with
 * @peculiar/asn1-schema + @peculiar/asn1-ecc. When the lockfile kept two
 * asn1-schema copies (2.9.4 and 2.11.0) the ECDSASigValue schema lived in the
 * other copy's registry and every punch failed with
 * "Cannot get schema for 'ECDSASigValue' target" (registration still worked
 * because attestation "none" never parses a signature).
 */
function es256Credential() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const cose = new Map<number, number | Uint8Array>([
    [1, 2], // kty: EC2
    [3, -7], // alg: ES256
    [-1, 1], // crv: P-256
    [-2, new Uint8Array(Buffer.from(jwk.x, "base64url"))],
    [-3, new Uint8Array(Buffer.from(jwk.y, "base64url"))],
  ]);
  return { credentialPublicKey: isoCBOR.encode(cose), privateKey };
}

describe("attendance passkey signature verification", () => {
  it("accepts a valid ES256 DER signature and rejects a tampered one", async () => {
    const { credentialPublicKey, privateKey } = es256Credential();
    const data = new Uint8Array(Buffer.from("milon attendance punch assertion"));
    const signature = new Uint8Array(createSign("SHA256").update(data).sign(privateKey));

    await expect(verifySignature({ signature, data, credentialPublicKey })).resolves.toBe(true);

    const tampered = new Uint8Array(signature);
    tampered[tampered.length - 3] ^= 0xff;
    await expect(verifySignature({ signature: tampered, data, credentialPublicKey })).resolves.toBe(false);

    const otherData = new Uint8Array(Buffer.from("a different punch"));
    await expect(verifySignature({ signature, data: otherData, credentialPublicKey })).resolves.toBe(false);
  });

  it("locks a single @peculiar/asn1-schema version", () => {
    const lock = readFileSync(path.resolve(process.cwd(), "pnpm-lock.yaml"), "utf8");
    const locked = Array.from(new Set(lock.match(/^ {2}'@peculiar\/asn1-schema@[^']+'/gm) ?? []));
    expect(locked).toEqual(["  '@peculiar/asn1-schema@2.11.0'"]);
  });
});
