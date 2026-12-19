import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
// Ported from Dawam client/src/components/FaceCapture.tsx (x97-bit/dawam @082ab22).
import { Button } from "@/components/ui/button";
import { captureFrame, encodeFrame, openFrontCamera, snapshotFrame } from "@/lib/attendance/device";
import { detectLive, loadFaceDetector, type LiveFace } from "@/lib/attendance/faceDetect";
import { cn } from "@/lib/utils";
import {
  LIVENESS_AR,
  MAX_FACE_RATIO,
  MIN_FACE_RATIO,
  TURN_MIN_YAW_CLIENT,
  isFrontal,
  turnSatisfied,
  type LivenessAction,
} from "@shared/attendance/engine/face";
import { ArrowLeft, ArrowRight, Camera, RefreshCw, ScanFace } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

export type FaceFrames = { frontal: string; challenge: string | null };

type Stage = "starting" | "align" | "turn" | "manual_front" | "manual_turn" | "done" | "error";
type Tone = "idle" | "warn" | "good";

const STABLE_FRAMES = 3; // consecutive good frames before the frontal capture
const TURN_FRAMES = 2;
const TURN_TIMEOUT_MS = 20_000;
/** On slow devices (no GPU → CPU backend, ~1 s per frame) fewer consecutive frames are required; the server re-checks anyway. */
const SLOW_DETECT_MS = 450;
const LOOP_MS = 110;

function guidance(f: LiveFace | null): { ok: boolean; text: string } {
  if (!f || f.count === 0) return { ok: false, text: "ضع وجهك داخل الدائرة" };
  if (f.count > 1) return { ok: false, text: "يجب أن يظهر وجه واحد فقط" };
  if (f.ratio < MIN_FACE_RATIO + 0.04) return { ok: false, text: "قرّب الجوال من وجهك قليلاً" };
  if (f.ratio > MAX_FACE_RATIO - 0.08) return { ok: false, text: "أبعد الجوال قليلاً" };
  if (Math.abs(f.cx - 0.5) > 0.18 || Math.abs(f.cy - 0.5) > 0.2) return { ok: false, text: "حرّك وجهك إلى منتصف الدائرة" };
  if (!isFrontal(f.yaw)) return { ok: false, text: "انظر إلى الكاميرا مباشرة" };
  return { ok: true, text: "ممتاز، اثبت قليلاً…" };
}

/**
 * Front camera with live face detection:
 * 1) waits for a single, centred, frontal face held steady → captures the frontal frame,
 * 2) when `liveness` is set, asks for the random head turn → captures the challenge frame.
 * Falls back to manual capture buttons if the detector cannot load on this device.
 */
export function FaceCapture({
  liveness,
  onCaptured,
  busy,
}: {
  liveness: LivenessAction | null;
  onCaptured: (frames: FaceFrames) => void;
  busy?: boolean;
}) {
  const uiCopy = useDisplayCopy();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stageRef = useRef<Stage>("starting");
  const frontalRef = useRef<string | null>(null);
  const stableRef = useRef(0);
  const turnRef = useRef(0);
  const turnStartRef = useRef(0);
  const detectMsRef = useRef(0);
  const [stage, setStageState] = useState<Stage>("starting");
  const [hint, setHint] = useState("جارٍ تشغيل الكاميرا…");
  const [tone, setTone] = useState<Tone>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const onCapturedRef = useRef(onCaptured);
  onCapturedRef.current = onCaptured;

  const setStage = (s: Stage) => {
    stageRef.current = s;
    setStageState(s);
  };

  const finish = useCallback((challenge: string | null) => {
    const frontal = frontalRef.current;
    if (!frontal) return;
    setStage("done");
    setTone("good");
    setHint("تم التقاط الوجه");
    onCapturedRef.current({ frontal, challenge });
  }, []);

  // Camera + detector start-up
  useEffect(() => {
    let cancelled = false;
    frontalRef.current = null;
    stableRef.current = 0;
    turnRef.current = 0;
    setError(null);
    setProgress(0);
    setTone("idle");
    setStage("starting");
    setHint("جارٍ تشغيل الكاميرا…");
    (async () => {
      try {
        const stream = await openFrontCamera();
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          await new Promise<void>(res => {
            if (v.readyState >= 1) res();
            else v.onloadedmetadata = () => res();
          });
          await v.play().catch(() => undefined);
        }
        setHint("جارٍ تجهيز كشف الوجه…");
        try {
          await loadFaceDetector();
          if (cancelled) return;
          setStage("align");
          setHint("ضع وجهك داخل الدائرة");
        } catch {
          if (cancelled) return;
          setStage("manual_front");
          setHint("انظر للكاميرا مباشرة ثم اضغط «التقاط»");
        }
      } catch (e) {
        if (cancelled) return;
        setError((e as Error).message);
        setStage("error");
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    };
  }, [attempt]);

  // Detection loop
  useEffect(() => {
    if (stage !== "align" && stage !== "turn") return;
    let stop = false;
    let timer: number | undefined;
    const tick = async () => {
      if (stop) return;
      const v = videoRef.current;
      let f: LiveFace | null = null;
      const t0 = performance.now();
      const snap = v && v.readyState >= 2 && v.videoWidth > 0 ? snapshotFrame(v) : null;
      try {
        f = snap ? await detectLive(snap) : null;
      } catch {
        f = null;
      }
      if (stop) return;
      const took = performance.now() - t0;
      detectMsRef.current = detectMsRef.current ? detectMsRef.current * 0.6 + took * 0.4 : took;
      const slow = detectMsRef.current > SLOW_DETECT_MS;
      const needStable = slow ? 2 : STABLE_FRAMES;
      const needTurn = slow ? 1 : TURN_FRAMES;
      const st = stageRef.current;
      if (st === "align") {
        const g = guidance(f);
        setHint(g.text);
        setTone(g.ok ? "good" : f && f.count > 0 ? "warn" : "idle");
        stableRef.current = g.ok ? stableRef.current + 1 : 0;
        setProgress(Math.min(1, stableRef.current / needStable));
        if (stableRef.current >= needStable && snap) {
          frontalRef.current = encodeFrame(snap);
          if (!liveness) return finish(null);
          turnRef.current = 0;
          turnStartRef.current = Date.now();
          setProgress(0);
          setStage("turn");
          setTone("idle");
          setHint(LIVENESS_AR[liveness]);
          return; // effect re-runs for the new stage
        }
      } else if (st === "turn" && liveness) {
        const ok = Boolean(f && f.count === 1 && turnSatisfied(liveness, f.yaw, TURN_MIN_YAW_CLIENT));
        turnRef.current = ok ? turnRef.current + 1 : 0;
        const partial = f && f.count === 1 ? Math.max(0, Math.min(1, (liveness === "turn_right" ? f.yaw : -f.yaw) / TURN_MIN_YAW_CLIENT)) : 0;
        setProgress(ok ? 1 : partial * 0.9);
        setTone(ok ? "good" : partial > 0.3 ? "warn" : "idle");
        if (turnRef.current >= needTurn && snap) return finish(encodeFrame(snap));
        if (Date.now() - turnStartRef.current > TURN_TIMEOUT_MS) {
          setStage("manual_turn");
          setHint(`${LIVENESS_AR[liveness]} ثم اضغط «التقاط»`);
          return;
        }
      }
      timer = window.setTimeout(tick, LOOP_MS);
    };
    timer = window.setTimeout(tick, LOOP_MS);
    return () => {
      stop = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [stage, liveness, finish]);

  const manualShot = () => {
    const v = videoRef.current;
    if (!v || v.videoWidth === 0) return;
    if (stageRef.current === "manual_front") {
      frontalRef.current = captureFrame(v);
      if (!liveness) return finish(null);
      setStage("manual_turn");
      setHint(`${LIVENESS_AR[liveness]} ثم اضغط «التقاط»`);
      return;
    }
    if (stageRef.current === "manual_turn") finish(captureFrame(v));
  };

  const ringColor = tone === "good" ? "stroke-emerald-400" : tone === "warn" ? "stroke-amber-400" : "stroke-white/40";
  const C = 2 * Math.PI * 47;

  return (
    <div className="flex flex-col items-center">
      <div className="relative size-64 sm:size-72">
        <div className="absolute inset-0 overflow-hidden rounded-full bg-slate-900">
          <video ref={videoRef} playsInline muted autoPlay className="size-full -scale-x-100 object-cover" />
        </div>
        <svg viewBox="0 0 100 100" className="pointer-events-none absolute inset-0 -rotate-90">
          <circle cx="50" cy="50" r="47" fill="none" strokeWidth="3" className="stroke-white/15" />
          <circle
            cx="50"
            cy="50"
            r="47"
            fill="none"
            strokeWidth="3"
            strokeLinecap="round"
            className={cn("transition-all duration-150", ringColor)}
            strokeDasharray={C}
            strokeDashoffset={C * (1 - progress)}
          />
        </svg>
        {stage === "starting" ? (
          <div className="absolute inset-0 flex items-center justify-center text-white/80">
            <Spinner className="size-6" />
          </div>
        ) : null}
        {(stage === "turn" || stage === "manual_turn") && liveness ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className={cn("flex size-16 items-center justify-center rounded-full bg-black/40 text-white", liveness === "turn_right" ? "translate-x-20 animate-pulse" : "-translate-x-20 animate-pulse")}>
              {liveness === "turn_right" ? <ArrowRight className="size-9" /> : <ArrowLeft className="size-9" />}
            </div>
          </div>
        ) : null}
        {stage === "done" ? (
          <div className="absolute inset-0 flex items-center justify-center rounded-full bg-st-in/35">
            <ScanFace className="size-14 text-white" />
          </div>
        ) : null}
      </div>

      {error ? (
        <div className="mt-4 max-w-xs text-center text-sm text-destructive">
          {error}
          <div className="mt-3">
            <Button variant="outline" size="sm" onClick={() => setAttempt(a => a + 1)} className="gap-2">
              <RefreshCw className="size-4" />{uiCopy(" إعادة المحاولة")}</Button>
          </div>
        </div>
      ) : (
        <p
          className={cn(
            "mt-4 min-h-[2.75rem] max-w-xs text-center font-medium",
            tone === "good" ? "text-st-in-ink" : tone === "warn" ? "text-st-review-ink" : "text-foreground"
          )}
          aria-live="polite"
        >
          {hint}
        </p>
      )}

      {stage === "manual_front" || stage === "manual_turn" ? (
        <Button size="lg" className="mt-2 h-12 w-full max-w-xs gap-2 text-base" disabled={busy} onClick={manualShot}>
          <Camera className="size-5" />{uiCopy(" التقاط")}</Button>
      ) : stage === "done" ? null : (
        <p className="mt-1 text-center text-xs text-muted-foreground">
          {stage === "turn" ? uiCopy("اختبار حركة للتأكد أنك أمام الكاميرا فعلاً") : uiCopy("يتم الالتقاط تلقائياً عند ثبات الوجه")}
        </p>
      )}
      {stage === "turn" || stage === "align" ? (
        <button type="button" className="mt-3 text-xs text-muted-foreground underline" onClick={() => setAttempt(a => a + 1)}>{uiCopy("البدء من جديد")}</button>
      ) : null}
    </div>
  );
}
