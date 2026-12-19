import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
const m = vi.hoisted(() => ({
  rows: {} as Record<string, Row[]>, reads: [] as Row[], writes: [] as Row[],
  finishAuthentication: vi.fn(), verifyFace: vi.fn(), upload: vi.fn(), liveness: vi.fn(), decode: vi.fn(), audit: vi.fn(),
  computeRange: vi.fn(), sync: vi.fn(), devices: vi.fn(), settings: {} as Row,
  transactionTail: Promise.resolve() as Promise<unknown>, beforeTransaction: null as null | (() => void),
}));

const table = (name: string) => new Proxy({ __name: name }, { get(target, key) {
  return key === "__name" ? target.__name : `${name}.${String(key)}`;
} });
const schema = Object.fromEntries([
  "attendancePunches", "attendanceProfiles", "attendanceDevices", "hrEmployees", "users", "attendanceSettings", "hrShifts", "hrShiftDays",
  "stores", "attendanceEnrollments", "hrAttendance",
].map(name => [name, table(name)]));
const correctionTable = table("corrections");

function matches(row: Row, expression: any): boolean {
  if (!expression) return true;
  if (expression.op === "and") return expression.args.every((part: any) => matches(row, part));
  const [column, value] = expression.args;
  const key = String(column).split(".").at(-1)!;
  if (expression.op === "eq") return row[key] === value;
  if (expression.op === "isNull") return row[key] == null;
  throw new Error(`Unexpected predicate: ${expression.op}`);
}
function select(fields?: Row, inTransaction = false): any {
  let name = ""; let predicate: any; let ordering: any[] = []; let max = Infinity; let locked = false;
  const chain: any = {
    from(target: any) { name = target.__name; return chain; },
    where(value: any) { predicate = value; return chain; },
    orderBy(...value: any[]) { ordering = value; return chain; },
    limit(value: number) { max = value; return chain; },
    for(mode: string) { expect(mode).toBe("update"); locked = true; return chain; },
    then(ok: any, fail: any) {
      m.reads.push({ name, predicate, ordering, max, locked, inTransaction });
      let rows = (m.rows[name] ?? []).filter(row => matches(row, predicate)).slice();
      rows.sort((a, b) => {
        for (const order of ordering) {
          const col = typeof order === "string" ? order : order.column;
          const key = String(col).split(".").at(-1)!;
          const direction = order?.op === "desc" ? -1 : 1;
          const cmp = a[key] === b[key] ? 0 : a[key] < b[key] ? -1 : 1;
          if (cmp) return cmp * direction;
        }
        return 0;
      });
      rows = rows.slice(0, max);
      if (fields) rows = rows.map(row => Object.fromEntries(Object.entries(fields).map(([alias, col]) => [alias, row[String(col).split(".").at(-1)!]])));
      return Promise.resolve(rows).then(ok, fail);
    },
  };
  return chain;
}
function insert(target: any) { return { values: async (values: Row) => {
  m.writes.push({ table: target.__name, values });
  (m.rows[target.__name] ??= []).push(values);
} }; }
vi.mock("./db", () => ({ schema, db: {
  select, insert,
  transaction: async (fn: any) => {
    m.beforeTransaction?.();
    const previous = m.transactionTail;
    let release!: () => void;
    m.transactionTail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try { return await fn({ select: (fields?: Row) => select(fields, true), insert }); }
    finally { release(); }
  },
} }));
vi.mock("../drizzle/attendanceCorrectionsSchema", () => ({ attendanceCheckoutCorrections: correctionTable }));
vi.mock("drizzle-orm", async importOriginal => ({
  ...await importOriginal<typeof import("drizzle-orm")>(),
  eq: (a: any, b: any) => ({ op: "eq", args: [a, b] }),
  and: (...args: any[]) => ({ op: "and", args }),
  isNull: (a: any) => ({ op: "isNull", args: [a] }),
  desc: (column: any) => ({ op: "desc", column }),
}));
// The real tRPC router/caller and input parser run. Auth middleware is isolated
// here from live JWT/subscription infrastructure; principal isolation below uses
// the actual employeeForAccount/store-scoped queries, not a permissive mock.
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, publicProcedure: t.procedure,
    protectedProcedure: t.procedure.use(async ({ ctx, next }) => {
      if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
      return next({ ctx });
    }), middleware: t.middleware };
});
vi.mock("./middleware/trpcRateLimit", async () => {
  const { middleware } = await import("./trpc");
  return { rateLimit: () => middleware(({ next }) => next()) };
});
vi.mock("./permissionMiddleware", async () => {
  const { middleware } = await import("./trpc");
  return { requirePermission: () => middleware(({ next }) => next()) };
});
vi.mock("./auth", () => ({ logAuditEvent: m.audit }));
vi.mock("./attendance/webauthn", () => ({
  activeDevices: m.devices, finishAuthentication: m.finishAuthentication,
  beginAuthentication: vi.fn(), beginRegistration: vi.fn(), parseAttendanceOrigin: vi.fn(), verifyRegistration: vi.fn(),
}));
vi.mock("./attendance/keys", () => ({ issueLivenessToken: vi.fn(), readLivenessToken: m.liveness }));
vi.mock("./attendance/storage", () => ({ attendanceImageUrl: vi.fn(), decodeAttendanceJpeg: m.decode, uploadAttendanceImage: m.upload }));
vi.mock("./attendance/face/verify", () => ({ buildEnrollmentFace: vi.fn(), verifyPunchFace: m.verifyFace }));
vi.mock("./attendance/face/engine", () => ({ warmFaceEngine: vi.fn() }));
vi.mock("./attendance/placeSearch", () => ({ PlaceSearchUnavailable: class extends Error {}, searchPlaces: vi.fn() }));
vi.mock("./attendance/checkoutCorrections", () => ({ createMissingCheckoutCorrection: vi.fn() }));
vi.mock("./attendance/service", async importOriginal => ({
  ...await importOriginal<typeof import("./attendance/service")>(),
  getAttendanceSettings: async () => m.settings,
  computeEmployeeRange: m.computeRange, syncEmployeeAttendance: m.sync, syncStoreAttendance: vi.fn(),
}));

const { attendanceRouter } = await import("./attendanceRouter");
const { defaultAttendanceSettings } = await import("./attendance/service");
const { zonedToUtc } = await import("../shared/attendance/engine/time");
const { ATTENDANCE_DUPLICATE_PUNCH_MS } = await import("../shared/attendance/constants");
const at = (date: string, time: string) => zonedToUtc(date, time, "Asia/Baghdad");
const ctx = { req: { headers: {} }, res: {}, user: { storeId: "store-a", userId: "user-a", role: "user", name: "موظف" } } as any;
const caller = () => attendanceRouter.createCaller(ctx);
const raw = (overrides: Row = {}): Row => ({
  id: "in-a", storeId: "store-a", employeeId: "emp-a", kind: "in", status: "accepted", workDate: "2026-11-05",
  serverTime: at("2026-11-05", "15:00"), lat: 33.3, lng: 44.4, ...overrides,
});
const corrected = (overrides: Row = {}): Row => ({
  id: "correction-a", storeId: "store-a", employeeId: "emp-a", workDate: "2026-11-05", acceptedLastInPunchId: "in-a",
  approvedCheckoutAt: at("2026-11-05", "23:59"), approvedAt: at("2026-11-06", "04:30"), approvedByUserId: "owner-a", reason: "موثق", ...overrides,
});
const input = { challengeId: "fresh-challenge", response: { id: "YQ", rawId: "YQ", type: "public-key" as const,
  response: { clientDataJSON: "YQ", authenticatorData: "YQ", signature: "YQ" } },
  lat: 33.3, lng: 44.4, accuracyM: 10, selfie: "selfie", challengeFrame: "turned", livenessToken: "signed-token",
};
const acceptedWrites = () => m.writes.filter(w => w.table === "attendancePunches" && w.values.status === "accepted");

beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(at("2026-11-06", "00:01"));
  m.reads = []; m.writes = []; m.transactionTail = Promise.resolve(); m.beforeTransaction = null;
  m.settings = { ...defaultAttendanceSettings("store-a"), enabled: true, lat: 33.3, lng: 44.4, trackingStartDate: "2026-11-01" };
  m.rows = {
    users: [{ openId: "user-a", storeId: "store-a", employeeId: "emp-a" }],
    hrEmployees: [{ id: "emp-a", storeId: "store-a", shiftId: "shift-a", name: "موظف", status: "active", isArchived: false }],
    hrShifts: [{ id: "shift-a", storeId: "store-a", name: "عصر", startTime: "15:00", endTime: "23:59", breakDurationMinutes: 0, isActive: true }],
    hrShiftDays: [], attendancePunches: [raw()], corrections: [],
    attendanceProfiles: [{ storeId: "store-a", employeeId: "emp-a", referencePhotoKey: "private-reference", faceTemplate: "sealed-template", faceEnrolledAt: 1 }],
    attendanceDevices: [{ id: "device-a", storeId: "store-a", employeeId: "emp-a", revokedAt: null }],
  };
  m.finishAuthentication.mockResolvedValue({ id: "device-a" }); m.liveness.mockReturnValue("turn_left");
  m.decode.mockReturnValue(Buffer.from("jpeg")); m.upload.mockResolvedValue("private-image");
  m.verifyFace.mockResolvedValue({ faceResult: "match", faceDistance: 0.1, livenessOk: true, flags: null });
  m.devices.mockResolvedValue([{ id: "device-a", label: "phone" }]); m.audit.mockResolvedValue(undefined); m.sync.mockResolvedValue({});
  m.computeRange.mockImplementation(async ({ from }) => ({ days: [{ date: from, status: "in_progress", firstIn: m.rows.attendancePunches[0]?.serverTime,
    lastOut: null, workedMinutes: 0, lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0,
    scheduledStart: at(from, "15:00"), scheduledEnd: at(from, "23:59") }] }));
});
afterEach(() => { vi.useRealTimers(); });

describe("employee me/punch shared bounded context via real router caller", () => {
  it("me day0 equals punch immediately after midnight; server time and original hours preserved", async () => {
    const me = await caller().me();
    expect(me).toMatchObject({ linked: true, workDate: "2026-11-05", nextKind: "out", shift: { startTime: "15:00", endTime: "23:59" } });
    expect(m.computeRange).toHaveBeenCalledWith(expect.objectContaining({ from: me.workDate, to: me.workDate }));
    const result = await caller().punch({ ...input, clientTime: at("2026-11-07", "16:00") } as any);
    expect(result).toMatchObject({ workDate: me.workDate, kind: me.nextKind, serverTime: at("2026-11-06", "00:01") });
    expect(acceptedWrites()).toHaveLength(1);
    expect(acceptedWrites()[0].values).toMatchObject({ withinFence: true, faceResult: "match", livenessOk: true, deviceId: "device-a" });
    const locked = m.reads.filter(read => read.locked).map(read => read.name);
    expect(locked).toEqual(["hrEmployees", "attendanceDevices", "attendanceProfiles", "attendancePunches", "corrections"]);
    const terminalReads = m.reads.filter(read => read.name === "attendancePunches" && read.max === 1);
    expect(terminalReads.every(read => JSON.stringify(read.predicate).includes('"accepted"'))).toBe(true);
    expect(terminalReads.every(read => read.ordering.map((o: Row) => o.column).join() === "attendancePunches.serverTime,attendancePunches.id")).toBe(true);
  });
  it.each(["friday", "night", "no-shift", "expired"])("me and accepted punch agree for %s without changing shift hours", async variant => {
    let workDate = "2026-11-05";
    let kind = "out";
    if (variant === "friday") {
      vi.setSystemTime(at("2026-11-07", "00:01"));
      workDate = "2026-11-06";
      m.rows.hrShiftDays = [{ shiftId: "shift-a", dayOfWeek: 5, isWorkDay: true, customStartTime: "16:00", customEndTime: "23:59" }];
      m.rows.attendancePunches = [raw({ workDate, serverTime: at(workDate, "16:00") })];
    }
    if (variant === "night") {
      m.rows.hrShifts[0].startTime = "22:00"; m.rows.hrShifts[0].endTime = "06:00";
      m.rows.attendancePunches = [raw({ serverTime: at(workDate, "22:00") })];
    }
    if (variant === "no-shift") m.rows.hrEmployees[0].shiftId = null;
    if (variant === "expired") {
      vi.setSystemTime(at("2026-11-06", "06:00")); workDate = "2026-11-06"; kind = "in";
    }
    const before = JSON.stringify(m.rows.hrShifts);
    expect(await caller().me()).toMatchObject({ workDate, nextKind: kind });
    expect(await caller().punch(input)).toMatchObject({ workDate, kind });
    expect(JSON.stringify(m.rows.hrShifts)).toBe(before);
  });
  it("rejected newer attempt and foreign tenant/employee rows never alter terminal direction", async () => {
    m.rows.attendancePunches.push(raw({ id: "bad", status: "rejected", kind: "out", serverTime: at("2026-11-05", "23:59") }),
      raw({ id: "foreign-store", storeId: "store-b", kind: "out", serverTime: at("2026-11-05", "23:58") }),
      raw({ id: "foreign-employee", employeeId: "emp-b", kind: "out", serverTime: at("2026-11-05", "23:58") }));
    expect(await caller().me()).toMatchObject({ workDate: "2026-11-05", nextKind: "out" });
    expect(await caller().punch(input)).toMatchObject({ workDate: "2026-11-05", kind: "out" });
  });
  it.each(["last-out", "out-only"])("%s starts a new IN and cannot search backward for historical IN", async variant => {
    m.rows.attendancePunches = variant === "out-only" ? [] : [raw()];
    m.rows.attendancePunches.push(raw({ id: "out-last", kind: "out", serverTime: at("2026-11-05", "23:00") }));
    expect(await caller().me()).toMatchObject({ workDate: "2026-11-06", nextKind: "in" });
    expect(await caller().punch(input)).toMatchObject({ workDate: "2026-11-06", kind: "in" });
  });
  it("IN/OUT/IN break uses the final IN, not an earlier historical OUT", async () => {
    m.rows.attendancePunches.push(raw({ id: "break-out", kind: "out", serverTime: at("2026-11-05", "18:00") }), raw({ id: "final-in", serverTime: at("2026-11-05", "18:15") }));
    expect(await caller().punch(input)).toMatchObject({ kind: "out", workDate: "2026-11-05" });
    expect(m.rows.attendancePunches.slice(0, 3).map(p => p.kind)).toEqual(["in", "out", "in"]);
  });
  it("serverTime ties use descending ID deterministically", async () => {
    m.rows.attendancePunches = [raw({ id: "a-in" }), raw({ id: "z-out", kind: "out" })];
    expect(await caller().punch(input)).toMatchObject({ kind: "in", workDate: "2026-11-06" });
  });
  it("approved exact checkout closes old IN without writing fake OUT or stealing next shift IN", async () => {
    vi.setSystemTime(at("2026-11-06", "05:00")); m.rows.corrections = [corrected()];
    expect(await caller().me()).toMatchObject({ nextKind: "in", workDate: "2026-11-06" });
    expect(await caller().punch(input)).toMatchObject({ kind: "in", workDate: "2026-11-06" });
    expect(m.rows.attendancePunches[0]).toEqual(raw());
    expect(acceptedWrites().map(w => w.values.kind)).toEqual(["in"]);
    vi.setSystemTime(at("2026-11-06", "05:02"));
    expect(await caller().me()).toMatchObject({ nextKind: "out", workDate: "2026-11-06" });
  });
  it("foreign correction and full-day approval do not close an open raw IN", async () => {
    m.rows.corrections = [corrected({ storeId: "store-b" }), corrected({ employeeId: "emp-b" })];
    m.rows.fullDayApprovals = [{ id: "waiver", workDate: "2026-11-05", storeId: "store-a", employeeId: "emp-a" }];
    expect(await caller().punch(input)).toMatchObject({ kind: "out", workDate: "2026-11-05" });
    expect(m.reads.some(read => read.name === "fullDayApprovals")).toBe(false);
  });
  it("read errors in checkout correction fail closed, never silently ignore an approval", async () => {
    Object.defineProperty(m.rows, "corrections", { get() { throw new Error("mock correction unavailable"); } });
    await expect(caller().punch(input)).rejects.toThrow("mock correction unavailable");
    expect(acceptedWrites()).toHaveLength(0);
  });
});

describe("stale context and serialized acceptance races", () => {
  it("live accepted terminal change during face verification is CONFLICT with no accepted write", async () => {
    m.verifyFace.mockImplementation(async () => {
      m.rows.attendancePunches.push(raw({ id: "other-out", kind: "out", serverTime: at("2026-11-06", "00:00") }));
      return { faceResult: "match", livenessOk: true };
    });
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(acceptedWrites()).toHaveLength(0);
  });
  it("approved correction committed before lock causes CONFLICT without a fabricated accepted OUT", async () => {
    vi.setSystemTime(at("2026-11-06", "05:00"));
    m.beforeTransaction = () => { m.rows.corrections = [corrected()]; };
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(acceptedWrites()).toHaveLength(0);
    expect(m.reads.findLast(read => read.name === "corrections")).toMatchObject({ locked: true, inTransaction: true });
  });
  it("cutoff expiry during face verification is CONFLICT, not a stale old-date OUT", async () => {
    vi.setSystemTime(at("2026-11-06", "05:59"));
    m.beforeTransaction = () => { vi.setSystemTime(at("2026-11-06", "06:00")); };
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(acceptedWrites()).toHaveLength(0);
  });
  it("new IN date becoming stale at midnight is CONFLICT", async () => {
    vi.setSystemTime(at("2026-11-05", "23:59")); m.rows.attendancePunches = [];
    m.beforeTransaction = () => { vi.setSystemTime(at("2026-11-06", "00:00")); };
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(acceptedWrites()).toHaveLength(0);
  });
  it("two independently verified concurrent punches serialize to one accepted OUT", async () => {
    let release!: () => void; const bothReady = new Promise<void>(resolve => { release = resolve; }); let count = 0;
    m.verifyFace.mockImplementation(async () => {
      if (++count === 2) release(); await bothReady; return { faceResult: "match", livenessOk: true };
    });
    const results = await Promise.allSettled([caller().punch(input), caller().punch({ ...input, challengeId: "second-fresh" })]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(r => r.status === "rejected").map(r => (r as PromiseRejectedResult).reason.code)).toEqual(["CONFLICT"]);
    expect(acceptedWrites().map(w => w.values.kind)).toEqual(["out"]);
  });
  it("employee shift reassignment during verification fails closed", async () => {
    m.beforeTransaction = () => { m.rows.hrEmployees[0] = { ...m.rows.hrEmployees[0], shiftId: "new-shift" }; };
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(acceptedWrites()).toHaveLength(0);
  });
});

describe("preserved punch gates and employee principal isolation", () => {
  it("unauthenticated callers do not read attendance", async () => {
    await expect(attendanceRouter.createCaller({ ...ctx, user: null }).me()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(attendanceRouter.createCaller({ ...ctx, user: null }).punch(input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(m.reads).toHaveLength(0);
  });
  it.each(["wrong-user-store", "foreign-employee", "unlinked", "inactive"])("%s cannot punch as another store employee", async state => {
    if (state === "wrong-user-store") m.rows.users[0].storeId = "store-b";
    if (state === "foreign-employee") m.rows.hrEmployees[0].storeId = "store-b";
    if (state === "unlinked") m.rows.users[0].employeeId = null;
    if (state === "inactive") m.rows.hrEmployees[0].isArchived = true;
    expect(await caller().me()).toMatchObject({ linked: false });
    await expect(caller().punch(input)).rejects.toMatchObject({ code: state === "inactive" ? "FORBIDDEN" : "PRECONDITION_FAILED" });
    expect(m.finishAuthentication).not.toHaveBeenCalled(); expect(acceptedWrites()).toHaveLength(0);
  });
  it("fresh passkey failure cannot persist any attempt", async () => {
    const { TRPCError } = await import("@trpc/server");
    m.finishAuthentication.mockRejectedValue(new TRPCError({ code: "UNAUTHORIZED" }));
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "UNAUTHORIZED" }); expect(m.writes).toHaveLength(0);
  });
  it("mandatory face/liveness settings cannot opt out", async () => {
    m.settings.faceLiveness = false;
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(m.writes).toHaveLength(0);
  });
  it("missing selfie or expired liveness cannot produce accepted writes", async () => {
    await expect(caller().punch({ ...input, selfie: null })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    m.liveness.mockReturnValue(null);
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(m.writes).toHaveLength(0);
  });
  it("location accuracy failure cannot write an accepted punch", async () => {
    await expect(caller().punch({ ...input, accuracyM: 100 })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(m.writes).toHaveLength(0);
  });
  it("outside geofence is rejected with no outside coordinates or images", async () => {
    await expect(caller().punch({ ...input, lat: 0, lng: 0 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(acceptedWrites()).toHaveLength(0); expect(m.writes).toHaveLength(1);
    expect(m.writes[0].values).toMatchObject({ status: "rejected", kind: "out", workDate: "2026-11-05", rejectReason: "outside_fence" });
    expect(m.writes[0].values.lat).toBeUndefined(); expect(m.upload).not.toHaveBeenCalled();
  });
  it("impossible travel from the latest accepted raw fix stays rejected", async () => {
    m.rows.attendancePunches = [raw({ serverTime: at("2026-11-05", "23:58"), lat: 32.3 })];
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(acceptedWrites()).toHaveLength(0); expect(m.writes[0].values.rejectReason).toBe("impossible_travel");
    expect(m.verifyFace).not.toHaveBeenCalled();
  });
  it("face mismatch remains rejected and cannot close the original IN", async () => {
    m.verifyFace.mockResolvedValue({ faceResult: "mismatch", livenessOk: true });
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(acceptedWrites()).toHaveLength(0); expect(m.writes[0].values.rejectReason).toBe("face_mismatch");
  });
  it("preserves the existing duplicate guard (including 60 seconds) with accepted server timestamps only", async () => {
    m.rows.attendancePunches = [raw({ workDate: "2026-11-06", serverTime: at("2026-11-06", "00:01") - 59_999 })];
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "CONFLICT" }); expect(m.writes).toHaveLength(0);
    m.rows.attendancePunches[0].serverTime = at("2026-11-06", "00:01") - ATTENDANCE_DUPLICATE_PUNCH_MS + 1;
    await expect(caller().punch(input)).rejects.toMatchObject({ code: "CONFLICT" }); expect(m.writes).toHaveLength(0);
    m.rows.attendancePunches[0].serverTime -= 1;
    expect(await caller().punch(input)).toMatchObject({ kind: "out" });
  });
  it.each(["revoked-device", "replaced-reference", "inactive-employee"])("%s during verification cannot be accepted", async state => {
    m.beforeTransaction = () => {
      if (state === "revoked-device") m.rows.attendanceDevices[0].revokedAt = 1;
      if (state === "replaced-reference") m.rows.attendanceProfiles[0].referencePhotoKey = "new-private-key";
      if (state === "inactive-employee") m.rows.hrEmployees[0].isArchived = true;
    };
    await expect(caller().punch(input)).rejects.toMatchObject({ code: state === "revoked-device" ? "UNAUTHORIZED" : state === "inactive-employee" ? "FORBIDDEN" : "CONFLICT" });
    expect(acceptedWrites()).toHaveLength(0);
  });
});
