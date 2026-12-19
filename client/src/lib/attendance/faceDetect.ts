// Ported from Dawam client/src/lib/faceDetect.ts (x97-bit/dawam @082ab22).
/**
 * Live face detection in the browser (guidance only — the server makes the decision).
 * Uses the tiny face detector + tiny 68-point landmarks (~270 KB of models in /models),
 * loaded lazily the first time the camera opens.
 *
 * Geometry is reported in the mirrored, centre-square snapshot that is uploaded,
 * so the yaw sign matches the server: + = user turned to their right.
 */
import { yawFromLandmarks } from "@shared/attendance/engine/face";

type FaceApi = typeof import("@vladmandic/face-api");

let api: FaceApi | null = null;
let loading: Promise<FaceApi> | null = null;

export function loadFaceDetector(): Promise<FaceApi> {
  if (api) return Promise.resolve(api);
  if (!loading) {
    loading = (async () => {
      const m = await import("@vladmandic/face-api");
      // The bundled tf namespace is typed narrowly; these two calls exist at runtime.
      const tf = m.tf as unknown as { setBackend(name: string): Promise<boolean>; ready(): Promise<void> };
      try {
        if (!(await tf.setBackend("webgl"))) await tf.setBackend("cpu");
      } catch {
        await tf.setBackend("cpu");
      }
      await tf.ready();
      await Promise.all([m.nets.tinyFaceDetector.loadFromUri("/models"), m.nets.faceLandmark68TinyNet.loadFromUri("/models")]);
      api = m;
      return m;
    })().catch(err => {
      loading = null;
      throw err;
    });
  }
  return loading;
}

export type LiveFace = {
  /** Faces found in the frame. */
  count: number;
  score: number;
  /** Face width relative to the centre square. */
  ratio: number;
  /** Face centre in the mirrored centre square (0..1). */
  cx: number;
  cy: number;
  yaw: number;
};

/**
 * Detects on a mirrored centre-square snapshot (from `snapshotFrame`), so the frame that is
 * analysed is exactly the frame that is uploaded, and geometry needs no un-mirroring.
 */
export async function detectLive(frame: HTMLCanvasElement): Promise<LiveFace | null> {
  const m = api;
  if (!m || frame.width === 0) return null;
  const results = await m
    .detectAllFaces(frame, new m.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.45 }))
    .withFaceLandmarks(true);
  if (!results.length) return { count: 0, score: 0, ratio: 0, cx: 0.5, cy: 0.5, yaw: 0 };
  const best = [...results].sort((a, b) => b.detection.score - a.detection.score)[0];
  const side = frame.width;
  const box = best.detection.box;
  const pts = best.landmarks.positions.map(p => ({ x: p.x, y: p.y }));
  return {
    count: results.filter(r => r.detection.score >= 0.55).length || 1,
    score: best.detection.score,
    ratio: box.width / side,
    cx: (box.x + box.width / 2) / side,
    cy: (box.y + box.height / 2) / frame.height,
    yaw: yawFromLandmarks(pts), // snapshot is already mirrored → + = user's right
  };
}
