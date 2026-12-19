/**
 * WebAuthn (Face ID / fingerprint passkeys) for attendance, adapted from Dawam server/_core/webauthn.ts.
 * Store-scoped: every challenge and device row carries store_id; the browser origin must be one of
 * Milon's official addresses, and the relying-party id is the bare domain (x-milon.com covers www).
 */
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { TRPCError } from "@trpc/server";
import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, schema } from "../db";
import type { AttendanceDevice } from "../../drizzle/schema";

export const CHALLENGE_TTL_MS = 2 * 60_000;
type Purpose = "register" | "punch";

function affectedRows(result: unknown): number {
  const r = result as { affectedRows?: number } | Array<{ affectedRows?: number }>;
  return Number((Array.isArray(r) ? r[0]?.affectedRows : r?.affectedRows) ?? 0);
}

/** Official browser origins allowed to create/use attendance passkeys. */
export function allowedAttendanceOrigins(): string[] {
  const origins = ["https://x-milon.com", "https://www.x-milon.com"];
  if (process.env.APP_URL) {
    try { origins.push(new URL(process.env.APP_URL).origin); } catch { /* ignore malformed APP_URL */ }
  }
  if (process.env.ATTENDANCE_EXTRA_ORIGINS) {
    for (const o of process.env.ATTENDANCE_EXTRA_ORIGINS.split(",")) {
      try { origins.push(new URL(o.trim()).origin); } catch { /* ignore */ }
    }
  }
  if (process.env.NODE_ENV !== "production") {
    origins.push("http://localhost:3000", "http://localhost:3001", "http://localhost:3100", "http://127.0.0.1:3000", "http://127.0.0.1:3100");
  }
  return [...new Set(origins)];
}

/** Validates the page origin and returns { origin, rpId }. Mirrors Dawam parseWebOrigin + an allow-list. */
export function parseAttendanceOrigin(raw: string): { origin: string; rpId: string } {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: "عنوان الموقع غير صالح" });
  }
  const isLocal = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(isLocal && u.protocol === "http:")) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "البصمة تتطلب اتصالاً آمناً (HTTPS)" });
  }
  if (u.pathname !== "/" || u.search || u.hash || u.username || u.password) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "عنوان الموقع غير صالح" });
  }
  if (!allowedAttendanceOrigins().includes(u.origin)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "افتح ميلون من الرابط الرسمي x-milon.com لتسجيل البصمة" });
  }
  const host = u.hostname;
  const rpId = host.startsWith("www.") ? host.slice(4) : host;
  return { origin: u.origin, rpId };
}

async function storeChallenge(input: { storeId: string; challenge: string; purpose: Purpose; subjectId: string; rpId: string; origin: string }) {
  const now = Date.now();
  const id = nanoid();
  // Housekeeping: drop this store's expired challenges.
  await db.delete(schema.attendanceChallenges).where(and(
    eq(schema.attendanceChallenges.storeId, input.storeId),
    lt(schema.attendanceChallenges.expiresAt, now - 60 * 60_000),
  ));
  await db.insert(schema.attendanceChallenges).values({
    id,
    storeId: input.storeId,
    challenge: input.challenge,
    purpose: input.purpose,
    subjectId: input.subjectId,
    rpId: input.rpId,
    origin: input.origin,
    expiresAt: now + CHALLENGE_TTL_MS,
    createdAt: now,
  });
  return id;
}

/** Atomically consume a challenge (single use) bound to this store, purpose and employee. */
async function consumeChallenge(storeId: string, challengeId: string, purpose: Purpose, subjectId: string) {
  const now = Date.now();
  const res = await db.update(schema.attendanceChallenges).set({ consumedAt: now }).where(and(
    eq(schema.attendanceChallenges.id, challengeId),
    eq(schema.attendanceChallenges.storeId, storeId),
    eq(schema.attendanceChallenges.purpose, purpose),
    eq(schema.attendanceChallenges.subjectId, subjectId),
    isNull(schema.attendanceChallenges.consumedAt),
    gt(schema.attendanceChallenges.expiresAt, now),
  ));
  if (affectedRows(res) !== 1) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت صلاحية طلب التحقق، حاول مرة أخرى" });
  }
  const [ch] = await db.select().from(schema.attendanceChallenges).where(eq(schema.attendanceChallenges.id, challengeId)).limit(1);
  if (!ch) throw new TRPCError({ code: "BAD_REQUEST", message: "طلب تحقق غير صالح" });
  return ch;
}

/** Maps WebAuthn library errors to a clear Arabic message; detail stays in the server log. */
function friendlyWebAuthnError(e: unknown, phase: "register" | "auth"): string {
  const msg = (e as Error)?.message ?? "";
  console.warn(`[attendance-webauthn] ${phase} verification failed:`, msg.slice(0, 200));
  if (/counter value/i.test(msg)) return "رُفض مفتاح المرور لأنه يبدو منسوخاً من جهاز آخر. اطلب رابط تسجيل جديد";
  if (/origin/i.test(msg)) return "تعذّر التحقق من البصمة: افتح ميلون من الرابط الرسمي";
  if (/rp ?id/i.test(msg)) return "تعذّر التحقق من البصمة: عنوان الموقع غير مطابق";
  if (/challenge/i.test(msg)) return "انتهت مهلة التحقق. أعد المحاولة";
  if (/user verification|user was not verified|not verified/i.test(msg)) return "لم يتم التحقق من وجهك أو بصمتك على الجوال. أعد المحاولة";
  return phase === "register" ? "تعذّر تفعيل البصمة على هذا الجهاز. أعد المحاولة" : "تعذّر التحقق من البصمة. أعد المحاولة";
}

export async function activeDevices(storeId: string, employeeId: string): Promise<AttendanceDevice[]> {
  return db.select().from(schema.attendanceDevices).where(and(
    eq(schema.attendanceDevices.storeId, storeId),
    eq(schema.attendanceDevices.employeeId, employeeId),
    isNull(schema.attendanceDevices.revokedAt),
  ));
}

// ------------------------------------------------------------------ registration
export async function beginRegistration(opts: {
  storeId: string;
  employeeId: string;
  userName: string;
  displayName: string;
  rpName: string;
  webOrigin: string;
}) {
  const { origin, rpId } = parseAttendanceOrigin(opts.webOrigin);
  const existing = await activeDevices(opts.storeId, opts.employeeId);
  const options = await generateRegistrationOptions({
    rpName: opts.rpName || "ميلون",
    rpID: rpId,
    userName: opts.userName.slice(0, 64),
    userDisplayName: opts.displayName.slice(0, 64),
    userID: new TextEncoder().encode(`m:${opts.employeeId}`),
    attestationType: "none",
    timeout: CHALLENGE_TTL_MS,
    excludeCredentials: existing
      .filter(p => p.rpId === rpId)
      .map(p => ({ id: p.credentialId, transports: (p.transports ?? undefined) as AuthenticatorTransportFuture[] | undefined })),
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
      authenticatorAttachment: "platform",
    },
    supportedAlgorithmIDs: [-7, -257],
  });
  const challengeId = await storeChallenge({ storeId: opts.storeId, challenge: options.challenge, purpose: "register", subjectId: opts.employeeId, rpId, origin });
  return { challengeId, options };
}

/** Verifies the registration. Does NOT store the device; the caller does it inside its transaction. */
export async function verifyRegistration(opts: {
  storeId: string;
  employeeId: string;
  challengeId: string;
  response: RegistrationResponseJSON;
}) {
  const ch = await consumeChallenge(opts.storeId, opts.challengeId, "register", opts.employeeId);
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: opts.response,
      expectedChallenge: ch.challenge,
      expectedOrigin: ch.origin,
      expectedRPID: ch.rpId,
      requireUserVerification: true,
    });
  } catch (e) {
    throw new TRPCError({ code: "BAD_REQUEST", message: friendlyWebAuthnError(e, "register") });
  }
  if (!verification.verified || !verification.registrationInfo) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لم يتم التحقق من البصمة" });
  }
  const info = verification.registrationInfo;
  const cred = info.credential;
  return {
    credentialId: cred.id,
    publicKey: Buffer.from(cred.publicKey).toString("base64url"),
    counter: cred.counter,
    transports: (cred.transports ?? null) as string[] | null,
    deviceType: info.credentialDeviceType,
    backedUp: info.credentialBackedUp,
    rpId: ch.rpId,
  };
}

// ------------------------------------------------------------------ authentication
export async function beginAuthentication(opts: { storeId: string; employeeId: string; allow: AttendanceDevice[]; webOrigin: string }) {
  const { origin, rpId } = parseAttendanceOrigin(opts.webOrigin);
  const allow = opts.allow.filter(p => p.rpId === rpId);
  if (allow.length === 0) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "هذا الجهاز غير مسجّل لهذا الموقع. اطلب رابط تسجيل جديد من الإدارة" });
  }
  const options = await generateAuthenticationOptions({
    rpID: rpId,
    timeout: CHALLENGE_TTL_MS,
    userVerification: "required",
    allowCredentials: allow.map(p => ({
      id: p.credentialId,
      transports: (p.transports ?? undefined) as AuthenticatorTransportFuture[] | undefined,
    })),
  });
  const challengeId = await storeChallenge({ storeId: opts.storeId, challenge: options.challenge, purpose: "punch", subjectId: opts.employeeId, rpId, origin });
  return { challengeId, options };
}

export async function finishAuthentication(opts: {
  storeId: string;
  employeeId: string;
  challengeId: string;
  response: AuthenticationResponseJSON;
}): Promise<AttendanceDevice> {
  const ch = await consumeChallenge(opts.storeId, opts.challengeId, "punch", opts.employeeId);
  const [pk] = await db.select().from(schema.attendanceDevices).where(and(
    eq(schema.attendanceDevices.credentialId, String(opts.response.id).slice(0, 512)),
    eq(schema.attendanceDevices.storeId, opts.storeId),
    isNull(schema.attendanceDevices.revokedAt),
  )).limit(1);
  if (!pk) throw new TRPCError({ code: "UNAUTHORIZED", message: "هذا الجهاز غير مسجّل أو أُلغي تسجيله" });
  if (pk.employeeId !== opts.employeeId) throw new TRPCError({ code: "FORBIDDEN", message: "البصمة لا تخص هذا الحساب" });
  if (pk.rpId !== ch.rpId) throw new TRPCError({ code: "BAD_REQUEST", message: "الجهاز مسجّل على موقع آخر" });
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: opts.response,
      expectedChallenge: ch.challenge,
      expectedOrigin: ch.origin,
      expectedRPID: ch.rpId,
      requireUserVerification: true,
      credential: {
        id: pk.credentialId,
        publicKey: new Uint8Array(Buffer.from(pk.publicKey, "base64url")),
        counter: Number(pk.counter),
        transports: (pk.transports ?? undefined) as AuthenticatorTransportFuture[] | undefined,
      },
    });
  } catch (e) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: friendlyWebAuthnError(e, "auth") });
  }
  if (!verification.verified) throw new TRPCError({ code: "UNAUTHORIZED", message: "لم يتم التحقق من البصمة" });
  // Do not overwrite a newer assertion counter (or revive a just-revoked device). Some
  // platform passkeys legitimately keep a zero counter, so zero -> zero remains valid;
  // the conditional device write still pairs with the accepted-punch transaction's lock.
  const counterUpdate = await db.update(schema.attendanceDevices)
    .set({ counter: verification.authenticationInfo.newCounter, lastUsedAt: Date.now() })
    .where(and(
      eq(schema.attendanceDevices.id, pk.id),
      eq(schema.attendanceDevices.counter, pk.counter),
      isNull(schema.attendanceDevices.revokedAt),
    ));
  // MySQL may report zero changed rows for a legitimate zero -> zero platform
  // counter when lastUsedAt happened to be the same millisecond. Confirm that exact
  // safe state, but never treat a revoked or advanced counter as success.
  const zeroCounter = Number(pk.counter) === 0 && verification.authenticationInfo.newCounter === 0;
  if (affectedRows(counterUpdate) !== 1 && zeroCounter) {
    const [current] = await db.select({ counter: schema.attendanceDevices.counter }).from(schema.attendanceDevices).where(and(
      eq(schema.attendanceDevices.id, pk.id),
      isNull(schema.attendanceDevices.revokedAt),
    )).limit(1);
    if (current && Number(current.counter) === 0) return pk;
  }
  if (affectedRows(counterUpdate) !== 1) {
    throw new TRPCError({ code: "CONFLICT", message: "تغيّرت حالة جهاز البصمة أثناء التحقق. أعد المحاولة" });
  }
  return pk;
}
