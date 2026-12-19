// Ported from Dawam (github.com/x97-bit/dawam @082ab22, server/face/worker.ts).
/**
 * Face analysis worker (runs in a worker_thread so inference never blocks the HTTP server).
 * Models: SSD MobileNet v1 detector, 68-point landmarks and the 128-d face recognition
 * network from @vladmandic/face-api (MIT), executed on the TensorFlow.js WASM backend.
 *
 * Protocol: parent posts { id, images: Uint8Array[] }, worker replies
 * { id, ok: true, results: RawFrame[] } or { id, ok: false, error }.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { parentPort } from "node:worker_threads";

const require = createRequire(import.meta.url);

/** Raw per-frame output. Kept free of project imports so the worker runs under plain Node too. */
export type RawFrame = {
  width: number;
  height: number;
  /** Faces at or above the detector floor. */
  faces: number;
  /** Faces with a confident score (used for the "more than one face" rule). */
  confidentFaces: number;
  score: number;
  /** Face box width relative to the frame width. */
  faceRatio: number;
  /** Face centre relative to the frame (0..1). */
  cx: number;
  cy: number;
  /** Key landmarks [jawLeft, jawRight, noseTip] in pixels (empty when no face). */
  keyPoints: { x: number; y: number }[];
  descriptor: number[] | null;
};

type Msg = { id: number; images: Uint8Array[] };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let faceapi: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let tf: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let jpeg: any = null;
let loading: Promise<void> | null = null;

function modelDir() {
  const main = require.resolve("@vladmandic/face-api"); // .../dist/face-api.node.js
  return path.join(path.dirname(main), "..", "model");
}

async function load() {
  if (faceapi) return;
  if (!loading) {
    loading = (async () => {
      tf = require("@tensorflow/tfjs");
      require("@tensorflow/tfjs-backend-wasm");
      const api = require("@vladmandic/face-api/dist/face-api.node-wasm.js");
      jpeg = require("jpeg-js");
      await api.tf.setBackend("wasm");
      await api.tf.ready();
      const dir = modelDir();
      await api.nets.ssdMobilenetv1.loadFromDisk(dir);
      await api.nets.faceLandmark68Net.loadFromDisk(dir);
      await api.nets.faceRecognitionNet.loadFromDisk(dir);
      faceapi = api;
    })();
  }
  await loading;
}

async function analyzeOne(buf: Uint8Array): Promise<RawFrame> {
  const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: false, maxResolutionInMP: 4, maxMemoryUsageInMB: 96 });
  const input = tf.tensor3d(img.data, [img.height, img.width, 3], "int32");
  try {
    const all = await faceapi
      .detectAllFaces(input, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4, maxResults: 5 }))
      .withFaceLandmarks()
      .withFaceDescriptors();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sorted = [...all].sort((a: any, b: any) => b.detection.score - a.detection.score);
    const best = sorted[0];
    const base = {
      width: img.width,
      height: img.height,
      faces: sorted.length,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      confidentFaces: sorted.filter((f: any) => f.detection.score >= 0.6).length,
    };
    if (!best) return { ...base, score: 0, faceRatio: 0, cx: 0.5, cy: 0.5, keyPoints: [], descriptor: null };
    const box = best.detection.box;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pos: { x: number; y: number }[] = best.landmarks.positions;
    const keyPoints = [pos[0], pos[16], pos[30]].map(p => ({ x: p.x, y: p.y }));
    return {
      ...base,
      score: best.detection.score,
      faceRatio: box.width / img.width,
      cx: (box.x + box.width / 2) / img.width,
      cy: (box.y + box.height / 2) / img.height,
      keyPoints,
      descriptor: Array.from(best.descriptor as Float32Array).map(v => Math.round(v * 1e6) / 1e6),
    };
  } finally {
    input.dispose();
  }
}

parentPort?.on("message", async (msg: Msg) => {
  try {
    await load();
    const results: RawFrame[] = [];
    for (const image of msg.images) results.push(await analyzeOne(image));
    parentPort!.postMessage({ id: msg.id, ok: true, results });
  } catch (err) {
    parentPort!.postMessage({ id: msg.id, ok: false, error: (err as Error)?.message || String(err) });
  }
});
