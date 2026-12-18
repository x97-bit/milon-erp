// Ported from Dawam (github.com/x97-bit/dawam @082ab22, server/face/engine.ts).
/**
 * Face analysis runs in a small pool of worker threads:
 * - pool size follows the container: 2 workers when there are >= 2 CPUs and >= 1.5 GB memory, else 1
 *   (override with FACE_WORKERS),
 * - a free warm worker is always preferred; a cold one is started only when all warm workers are busy,
 * - each job has a hard timeout; a stuck/crashed worker is terminated and recreated on next use,
 * - idle workers are shut down after a quiet period so their WASM memory is returned.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { RawFrame } from "./worker";

/** Per-frame analysis with the head yaw derived from the key landmarks. */
export type FrameAnalysis = Omit<RawFrame, "keyPoints"> & { yaw: number };

function withYaw(r: RawFrame): FrameAnalysis {
  const { keyPoints, ...rest } = r;
  let yaw = 0;
  if (keyPoints.length === 3) {
    const [jawL, jawR, nose] = keyPoints;
    const width = jawR.x - jawL.x;
    if (Math.abs(width) > 1e-6) yaw = (nose.x - jawL.x) / width - 0.5; // same formula as shared yawFromLandmarks
  }
  return { ...rest, yaw };
}

const JOB_TIMEOUT_MS = 30_000;
/** Long enough to stay warm through a morning arrival wave. */
const IDLE_SHUTDOWN_MS = 15 * 60_000;

function cpuCount(): number {
  try {
    const [quota, period] = fs.readFileSync("/sys/fs/cgroup/cpu.max", "utf8").trim().split(/\s+/);
    if (quota !== "max") return Math.max(1, Math.floor(Number(quota) / Number(period)));
  } catch {
    /* not cgroup v2 */
  }
  return typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
}

function memoryLimitMb(): number {
  try {
    const v = fs.readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim();
    if (v !== "max") return Number(v) / 1048576;
  } catch {
    /* not cgroup v2 */
  }
  return os.totalmem() / 1048576;
}

export const FACE_POOL_SIZE = (() => {
  const forced = Number(process.env.FACE_WORKERS);
  if (Number.isInteger(forced) && forced >= 1 && forced <= 4) return forced;
  return cpuCount() >= 2 && memoryLimitMb() >= 1500 ? 2 : 1;
})();

type Job = { id: number; resolve: (r: RawFrame[]) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };
type Slot = { w: Worker | null; busy: boolean; idleTimer: NodeJS.Timeout | null; job: Job | null };

const slots: Slot[] = Array.from({ length: FACE_POOL_SIZE }, () => ({ w: null, busy: false, idleTimer: null, job: null }));
const waiting: Array<(slot: Slot) => void> = [];
let seq = 0;

function workerSpec(): { file: string; execArgv?: string[] } {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const bundled = path.join(here, "face-worker.js"); // production: dist/face-worker.js next to dist/index.js
  if (fs.existsSync(bundled)) return { file: bundled };
  return { file: path.join(here, "worker-dev.mjs") }; // development: registers tsx inside the thread
}

function failJob(slot: Slot, err: Error) {
  const j = slot.job;
  if (!j) return;
  slot.job = null;
  clearTimeout(j.timer);
  j.reject(err);
}

function workerOf(slot: Slot): Worker {
  if (slot.w) return slot.w;
  const spec = workerSpec();
  const w = new Worker(spec.file, { execArgv: spec.execArgv, resourceLimits: { maxOldGenerationSizeMb: 256 } });
  w.unref();
  w.on("message", (m: { id: number; ok: boolean; results?: RawFrame[]; error?: string }) => {
    const j = slot.job;
    if (!j || j.id !== m.id) return;
    slot.job = null;
    clearTimeout(j.timer);
    if (m.ok && m.results) j.resolve(m.results);
    else j.reject(new Error(m.error || "face analysis failed"));
  });
  w.on("error", err => {
    console.warn("[face] worker error:", err.message);
    if (slot.w === w) slot.w = null;
    failJob(slot, err);
  });
  w.on("exit", code => {
    if (slot.w === w) slot.w = null;
    failJob(slot, new Error(`face worker exited (${code})`));
  });
  slot.w = w;
  return w;
}

function armIdle(slot: Slot) {
  if (slot.idleTimer) clearTimeout(slot.idleTimer);
  slot.idleTimer = setTimeout(() => {
    if (slot.w && !slot.busy) {
      void slot.w.terminate();
      slot.w = null;
    }
  }, IDLE_SHUTDOWN_MS);
  slot.idleTimer.unref();
}

function freeSlot(): Slot | null {
  return slots.find(s => !s.busy && s.w) ?? slots.find(s => !s.busy) ?? null;
}

function acquire(): Promise<Slot> {
  const s = freeSlot();
  if (s) {
    s.busy = true;
    return Promise.resolve(s);
  }
  return new Promise(resolve => waiting.push(resolve));
}

function release(slot: Slot) {
  armIdle(slot);
  const next = waiting.shift();
  if (next) next(slot); // hand the (still busy) slot straight to the next job
  else slot.busy = false;
}

function runOn(slot: Slot, images: Buffer[]): Promise<FrameAnalysis[]> {
  return new Promise<FrameAnalysis[]>((resolve, reject) => {
    const w = workerOf(slot);
    const id = ++seq;
    const timer = setTimeout(() => {
      if (slot.job?.id !== id) return;
      slot.job = null;
      // A stuck inference cannot be cancelled: recycle the worker.
      if (slot.w === w) slot.w = null;
      void w.terminate();
      reject(new Error("face analysis timed out"));
    }, JOB_TIMEOUT_MS);
    slot.job = { id, timer, resolve: r => resolve(r.map(withYaw)), reject };
    // Copy into standalone ArrayBuffers so they can be transferred without touching Node's pool.
    const payload = images.map(b => new Uint8Array(b));
    w.postMessage({ id, images: payload }, payload.map(u => u.buffer));
  });
}

/** Analyse one or more JPEG frames on the next free worker. Rejects on timeout/crash. */
export async function analyzeFrames(images: Buffer[]): Promise<FrameAnalysis[]> {
  const slot = await acquire();
  try {
    return await runOn(slot, images);
  } finally {
    release(slot);
  }
}

/**
 * Load the models in every idle cold worker and keep warm ones alive. Called when an employee opens
 * the punch screen and around shift start/end, so the first punch does not pay the model load time.
 */
export function warmFaceEngine() {
  return Promise.all(
    slots.map(async slot => {
      if (slot.busy) return;
      if (slot.w) return armIdle(slot);
      slot.busy = true;
      try {
        await runOn(slot, []);
      } catch (err) {
        console.warn("[face] warm-up failed:", (err as Error).message);
      } finally {
        release(slot);
      }
    })
  );
}

export function faceEngineState() {
  return { pool: FACE_POOL_SIZE, warm: slots.filter(s => s.w).length, busy: slots.filter(s => s.busy).length, waiting: waiting.length };
}
