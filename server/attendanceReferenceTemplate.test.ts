import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  where: vi.fn(async () => ({ affectedRows: 0 })),
  update: vi.fn(),
  openTemplate: vi.fn(() => null),
  sealTemplate: vi.fn(() => "renewed-sealed-template"),
  fetchAttendanceImage: vi.fn(async () => Buffer.from("reference")),
  analyzeFrames: vi.fn(async () => [
    {
      width: 480,
      height: 480,
      faces: 1,
      confidentFaces: 1,
      score: 0.98,
      faceRatio: 0.4,
      cx: 0.5,
      cy: 0.5,
      yaw: 0,
      descriptor: Array.from({ length: 128 }, () => 0),
    },
  ]),
}));

vi.mock("drizzle-orm", () => ({
  eq: (column: string, value: unknown) => ({ op: "eq", column, value }),
  and: (...conditions: unknown[]) => ({ op: "and", conditions }),
}));
vi.mock("./db", () => ({
  db: { update: mocks.update },
  schema: {
    attendanceProfiles: {
      employeeId: "employeeId",
      storeId: "storeId",
      referencePhotoKey: "referencePhotoKey",
      faceTemplate: "faceTemplate",
      faceEnrolledAt: "faceEnrolledAt",
      updatedAt: "updatedAt",
    },
  },
}));
vi.mock("./attendance/keys", () => ({
  openTemplate: mocks.openTemplate,
  sealTemplate: mocks.sealTemplate,
}));
vi.mock("./attendance/storage", () => ({ fetchAttendanceImage: mocks.fetchAttendanceImage }));
vi.mock("./attendance/face/engine", () => ({ analyzeFrames: mocks.analyzeFrames }));

const { verifyPunchFace } = await import("./attendance/face/verify");

describe("attendance reference template rehydration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.openTemplate.mockReturnValue(null);
    mocks.fetchAttendanceImage.mockResolvedValue(Buffer.from("reference"));
    mocks.analyzeFrames.mockResolvedValue([{ width: 480, height: 480, faces: 1, confidentFaces: 1, score: 0.98, faceRatio: 0.4, cx: 0.5, cy: 0.5, yaw: 0, descriptor: Array.from({ length: 128 }, () => 0) }]);
    mocks.set.mockReturnValue({ where: mocks.where });
    mocks.update.mockReturnValue({ set: mocks.set });
  });

  it("uses a CAS predicate for the same reference key and original profile revision without treating a stale write as a match failure", async () => {
    const result = await verifyPunchFace({
      profile: {
        employeeId: "employee-a",
        storeId: "store-a",
        referencePhotoKey: "attendance-private/reference-a.jpg",
        faceTemplate: "old-sealed-template",
        faceEnrolledAt: 10,
        biometricConsentAt: 10,
        updatedAt: 20,
      } as any,
      faceMatchEnabled: true,
      faceLiveness: false,
      threshold: 0.5,
      frontal: Buffer.from("punch"),
      turned: null,
      action: null,
    });

    expect(result.faceResult).toBe("match");
    expect(mocks.update).toHaveBeenCalledOnce();
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({
      faceTemplate: "renewed-sealed-template",
      faceEnrolledAt: expect.any(Number),
      updatedAt: expect.any(Number),
    }));
    expect(mocks.where).toHaveBeenCalledOnce();
    expect(mocks.where.mock.calls[0]?.[0]).toEqual({
      op: "and",
      conditions: expect.arrayContaining([
        { op: "eq", column: "employeeId", value: "employee-a" },
        { op: "eq", column: "storeId", value: "store-a" },
        { op: "eq", column: "referencePhotoKey", value: "attendance-private/reference-a.jpg" },
        { op: "eq", column: "faceTemplate", value: "old-sealed-template" },
        { op: "eq", column: "updatedAt", value: 20 },
      ]),
    });
  });
});
