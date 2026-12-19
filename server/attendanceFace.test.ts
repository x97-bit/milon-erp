// Ported unchanged from Dawam (x97-bit/dawam@082ab22 server/face.test.ts). Only import paths changed.
import { describe, expect, it } from "vitest";
import {
  classifyDistance,
  euclidean,
  isFrontal,
  matchConfidence,
  turnSatisfied,
  yawFromLandmarks,
  TURN_MIN_YAW_CLIENT,
  TURN_MIN_YAW_SERVER,
} from "@shared/attendance/engine/face";
import type { FrameAnalysis } from "./attendance/face/engine";
import { checkLiveness, frameProblem } from "./attendance/face/verify";

function frame(over: Partial<FrameAnalysis> = {}): FrameAnalysis {
  return {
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
    ...over,
  };
}

describe("head pose", () => {
  it("derives yaw from jaw and nose landmarks (mirrored frame: + = user's right)", () => {
    const pts = Array.from({ length: 68 }, () => ({ x: 0, y: 0 }));
    pts[0] = { x: 100, y: 200 };
    pts[16] = { x: 300, y: 200 };
    pts[30] = { x: 200, y: 220 };
    expect(yawFromLandmarks(pts)).toBeCloseTo(0, 5);
    pts[30] = { x: 260, y: 220 };
    expect(yawFromLandmarks(pts)).toBeCloseTo(0.3, 5);
  });

  it("frontal and turn thresholds match the calibration (30° turn ≈ 0.26–0.32)", () => {
    expect(isFrontal(0.03)).toBe(true);
    expect(isFrontal(0.2)).toBe(false);
    expect(turnSatisfied("turn_right", 0.255, TURN_MIN_YAW_CLIENT)).toBe(true);
    expect(turnSatisfied("turn_left", -0.319, TURN_MIN_YAW_CLIENT)).toBe(true);
    expect(turnSatisfied("turn_left", 0.255, TURN_MIN_YAW_SERVER)).toBe(false);
    expect(turnSatisfied("turn_right", 0.05, TURN_MIN_YAW_SERVER)).toBe(false);
  });
});

describe("match classification", () => {
  it("classifies by distance with an uncertain band above the threshold", () => {
    expect(classifyDistance(0.29, 0.5)).toBe("match");
    expect(classifyDistance(0.5, 0.5)).toBe("match");
    expect(classifyDistance(0.54, 0.5)).toBe("uncertain");
    expect(classifyDistance(0.732, 0.5)).toBe("mismatch");
  });

  it("confidence is high for close faces and near zero for different people", () => {
    expect(matchConfidence(0.25, 0.5)).toBeGreaterThanOrEqual(90);
    expect(matchConfidence(0.732, 0.5)).toBeLessThanOrEqual(5);
    expect(matchConfidence(0.5, 0.5)).toBeGreaterThan(matchConfidence(0.55, 0.5));
  });

  it("euclidean distance", () => {
    expect(euclidean([0, 0], [3, 4])).toBe(5);
  });
});

describe("frame quality", () => {
  it("rejects missing, multiple, small, and off-centre faces", () => {
    expect(frameProblem(frame())).toBeNull();
    expect(frameProblem(frame({ faces: 0, descriptor: null }))).toMatch(/لم يتم العثور/);
    expect(frameProblem(frame({ faces: 2, confidentFaces: 2 }))).not.toBeNull();
    expect(frameProblem(frame({ faceRatio: 0.1 }))).not.toBeNull();
  });
});

describe("liveness", () => {
  const front = frame({ yaw: 0.02 });
  it("passes when the head turns in the requested direction", () => {
    expect(checkLiveness(front, frame({ yaw: 0.26 }), "turn_right").ok).toBe(true);
    expect(checkLiveness(front, frame({ yaw: -0.3 }), "turn_left").ok).toBe(true);
  });
  it("fails for a static photo, the wrong direction, or a missing frame", () => {
    expect(checkLiveness(front, front, "turn_right").ok).toBe(false);
    expect(checkLiveness(front, frame({ yaw: 0.26 }), "turn_left").ok).toBe(false);
    expect(checkLiveness(front, null, "turn_left").ok).toBe(false);
  });
  it("fails when the two frames show different people", () => {
    const other = frame({ yaw: 0.26, descriptor: Array.from({ length: 128 }, () => 0.1) });
    expect(checkLiveness(front, other, "turn_right").ok).toBe(false);
  });
});
