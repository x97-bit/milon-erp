import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import "@/styles/public-secondary.css";
import { useState, useEffect, useRef, useMemo, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import {
  PublicLocaleProvider,
  usePublicLocale,
} from "@/components/public/PublicLocale";
import { BrandLogo } from "@/components/branding/BrandLogo";
import { useTheme } from "@/contexts/ThemeContext";
import { motion, useReducedMotion } from "framer-motion";
import { useParams, useSearch } from "wouter";
import {
  Phone,
  Sparkles,
  Trophy,
  Gift,
  Star,
  PartyPopper,
  Target,
  Clock,
  CheckCircle2,
  Volume2,
  VolumeX,
} from "lucide-react";

// Sound is an optional, page-local presentation preference; no storage key is added.
const audioCtxRef = { current: null as AudioContext | null };
function getAudioCtx() {
  if (!audioCtxRef.current)
    audioCtxRef.current = new (
      window.AudioContext || (window as any).webkitAudioContext
    )();
  if (audioCtxRef.current.state === "suspended")
    void audioCtxRef.current.resume();
  return audioCtxRef.current;
}
function playTickSound() {
  try {
    const ctx = getAudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.setValueAtTime(800 + Math.random() * 400, ctx.currentTime);
    gain.gain.setValueAtTime(0.1, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.05);
  } catch {
    /* Sound is optional. */
  }
}
function playCelebrationSound() {
  try {
    const ctx = getAudioCtx();
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.12);
      gain.gain.setValueAtTime(0.2, ctx.currentTime + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        ctx.currentTime + i * 0.12 + 0.4
      );
      osc.start(ctx.currentTime + i * 0.12);
      osc.stop(ctx.currentTime + i * 0.12 + 0.4);
    });
  } catch {
    /* Sound is optional. */
  }
}
function playLoseSound() {
  try {
    const ctx = getAudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.setValueAtTime(300, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(150, ctx.currentTime + 0.4);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.4);
  } catch {
    /* Sound is optional. */
  }
}

function PlayFrame({
  children,
  centered = false,
}: {
  children: ReactNode;
  centered?: boolean;
}) {
  const displayLocale = useDisplayLocale();
  const { language } = usePublicLocale();
  const { theme } = useTheme();
  return (
    <main
      data-milon-page="Play"
      className="milon-v8-page min-h-dvh bg-[var(--milon-ground)] text-[var(--milon-ink)]"
      lang={displayLocale ?? language}
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <CounterPage
        page="play"
        className={`min-h-dvh px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 ${centered ? "flex flex-col items-center justify-center gap-5" : "space-y-5"}`}
      >
        <div className="mx-auto flex w-full max-w-2xl justify-center">
          <BrandLogo
            variant="mark"
            tone={theme}
            alt="X-Milon — Octopus Edition"
            className="size-12"
          />
        </div>
        {children}
      </CounterPage>
    </main>
  );
}

function ReadError({
  message,
  retry,
  busy = false,
}: {
  message: string;
  retry: () => void;
  busy?: boolean;
}) {
  const { text } = usePublicLocale();
  return (
    <div className="milon-v8-state milon-v8-status--danger space-y-3 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4">
      <p
        role="alert"
        className="break-words text-base text-[var(--milon-danger)]"
      >
        {message}
      </p>
      <Button
        type="button"
        variant="outline"
        className="min-h-12"
        onClick={retry}
        disabled={busy}
      >
        {busy
          ? text("جارٍ إعادة القراءة…", "Reading again…")
          : text("إعادة القراءة", "Read again")}
      </Button>
    </div>
  );
}

function LoadingState({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="milon-v8-state flex items-center justify-center gap-3 py-6 text-base text-[var(--milon-muted)]"
    >
      <Spinner className="size-5"
        aria-hidden="true"
      />
      <span>{label}</span>
    </div>
  );
}

function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 60 }, (_, id) => ({
        id,
        x: Math.random() * 100,
        delay: Math.random() * 0.5,
        duration: 2 + Math.random() * 2,
        color: [
          "var(--milon-action)",
          "var(--milon-success)",
          "var(--milon-warning)",
        ][id % 3],
        size: 6 + Math.random() * 8,
      })),
    []
  );
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-[100] overflow-hidden"
    >
      {pieces.map(p => (
        <motion.div
          key={p.id}
          initial={{ y: -20, x: `${p.x}vw`, opacity: 1 }}
          animate={{ y: "110vh", opacity: 0, rotate: 720 }}
          transition={{ duration: p.duration, delay: p.delay, ease: "easeIn" }}
          className="absolute rounded-sm"
          style={{ width: p.size, height: p.size, backgroundColor: p.color }}
        />
      ))}
    </div>
  );
}

type SpinResult = { name: string; type: string };
function SpinWheel({
  prizes,
  onSpin,
  isSpinning,
  result,
  canSpin,
  soundEnabled,
}: {
  prizes: { id: number; name: string; color: string }[];
  onSpin: () => void;
  isSpinning: boolean;
  result: SpinResult | null;
  canSpin: boolean;
  soundEnabled: boolean;
}) {
  const { text } = usePublicLocale();
  const reducedMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rotation, setRotation] = useState(0);
  const celebrated = useRef(false);

  // Decorative only: no pointer or prize labels imply a locally selected winner.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !prizes.length) return;
    const center = canvas.width / 2;
    const sliceAngle = (2 * Math.PI) / prizes.length;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    prizes.forEach((prize, i) => {
      ctx.beginPath();
      ctx.moveTo(center, center);
      ctx.arc(
        center,
        center,
        center - 10,
        i * sliceAngle,
        (i + 1) * sliceAngle
      );
      ctx.closePath();
      ctx.fillStyle = prize.color;
      ctx.fill();
    });
  }, [prizes]);

  useEffect(() => {
    if (!isSpinning) return;
    celebrated.current = false;
    if (!reducedMotion) setRotation(previous => previous + 1800);
    if (!soundEnabled || reducedMotion) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let elapsed = 0;
    let delay = 80;
    while (elapsed < 3800) {
      timers.push(setTimeout(playTickSound, elapsed));
      elapsed += delay;
      delay = Math.min(delay * 1.08, 400);
    }
    return () => timers.forEach(clearTimeout);
  }, [isSpinning, reducedMotion, soundEnabled]);

  useEffect(() => {
    if (isSpinning || !result || celebrated.current) return;
    celebrated.current = true;
    if (soundEnabled && !reducedMotion) {
      if (result.type === "nothing") playLoseSound();
      else playCelebrationSound();
    }
  }, [isSpinning, result, soundEnabled, reducedMotion]);

  if (!prizes.length)
    return (
      <div className="milon-v8-state py-6 text-center">
        <Gift
          className="mx-auto mb-3 size-10 text-[var(--milon-muted)]"
          aria-hidden="true"
        />
        <p>
          {text(
            "لا توجد جوائز متاحة حالياً",
            "No prizes are currently available"
          )}
        </p>
      </div>
    );

  return (
    <div className="flex min-w-0 flex-col items-center gap-4">
      <div className="relative w-full max-w-[300px] rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-2">
        <motion.div
          animate={{ rotate: rotation }}
          transition={{
            duration: reducedMotion ? 0 : 4,
            ease: [0.2, 0.8, 0.3, 1],
          }}
          className="rounded-full"
        >
          <canvas
            ref={canvasRef}
            width={300}
            height={300}
            aria-hidden="true"
            className="block h-auto w-full rounded-full"
          />
        </motion.div>
        <Gift
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 size-12 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--milon-surface)] p-2 text-[var(--milon-action)]"
        />
      </div>
      <p className="text-center text-base text-[var(--milon-muted)]">
        {text(
          "الدوران رمزي؛ النتيجة المؤكدة تظهر أدناه بعد رد الخادم.",
          "The spin is decorative; the confirmed server result appears below."
        )}
      </p>
      <div className="w-full rounded-xl border border-[var(--milon-line)] p-3">
        <h3 className="milon-v8-section-title mb-2 text-base font-bold">
          {text("الجوائز المتاحة", "Available prizes")}
        </h3>
        <ul className="list-inside list-disc space-y-1 text-base">
          {prizes.map(prize => (
            <li key={prize.id} className="break-words">
              <bdi dir="auto">{prize.name}</bdi>
            </li>
          ))}
        </ul>
      </div>
      {!result && canSpin && (
        <Button
          type="button"
          onClick={onSpin}
          disabled={isSpinning}
          aria-busy={isSpinning}
          className="counter-action-primary min-h-12 w-full px-6 text-base"
        >
          {isSpinning ? (
            <>
              <Spinner className="size-5"
                aria-hidden="true"
              />
              {text("جارٍ تأكيد النتيجة…", "Confirming the result…")}
            </>
          ) : (
            <>
              <Sparkles className="size-5" aria-hidden="true" />
              {text("دوّر العجلة!", "Spin the wheel!")}
            </>
          )}
        </Button>
      )}
      {isSpinning && result && (
        <LoadingState
          label={text(
            "جارٍ عرض النتيجة المؤكدة…",
            "Preparing the confirmed result…"
          )}
        />
      )}
      {!isSpinning && result && (
        <div
          role="status"
          className="milon-v8-state w-full rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-5 text-center"
        >
          {result.type === "nothing" ? (
            <>
              <p className="mb-2 text-xl font-extrabold">
                {text("حظ أوفر!", "Better luck next time!")}
              </p>
              <p className="text-[var(--milon-muted)]">
                {text("جرب مرة أخرى في المرة القادمة", "Try again next time")}
              </p>
            </>
          ) : (
            <>
              <Trophy
                className="mx-auto mb-2 size-10 text-[var(--milon-success)]"
                aria-hidden="true"
              />
              <p className="mb-1 text-2xl font-extrabold text-[var(--milon-success)]">
                {text("مبروك!", "Congratulations!")}
              </p>
              <p className="break-words text-xl font-bold">
                <bdi dir="auto">{result.name}</bdi>
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PredictionCard({
  contest,
  phone,
  token,
  capability,
}: {
  contest: {
    id: number;
    title: string;
    description: string | null;
    options: string[];
    prizeDescription: string;
    deadline: number;
  };
  phone: string;
  token: string;
  capability?: string;
}) {
  const uiCopy = useDisplayCopy();
  const { text, language, locale: dateLanguage } = usePublicLocale();
  const [selected, setSelected] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [myChoice, setMyChoice] = useState("");
  const [now, setNow] = useState(Date.now);
  const submitLock = useRef(false);
  const myPrediction = trpc.game.getMyPrediction.useQuery(
    { token, contestId: contest.id, phone, capability },
    { enabled: !!phone && !!token }
  );
  useEffect(() => {
    if (myPrediction.data?.submitted) {
      setSubmitted(true);
      setMyChoice(myPrediction.data.selectedOption || "");
    }
  }, [myPrediction.data]);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = setInterval(update, 60000);
    const onVisible = () => {
      if (!document.hidden) update();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const submitMutation = trpc.game.submitPrediction.useMutation({
    onSuccess: () => {
      submitLock.current = false;
      setSubmitted(true);
      setMyChoice(selected);
    },
    onError: () => {
      submitLock.current = false;
    },
  });
  const timeLeft = contest.deadline - now;
  const hoursLeft = Math.max(0, Math.floor(timeLeft / (1000 * 60 * 60)));
  const minutesLeft = Math.max(
    0,
    Math.floor((timeLeft % (1000 * 60 * 60)) / (1000 * 60))
  );
  const isExpired = timeLeft <= 0;
  const handleSubmit = () => {
    if (
      submitLock.current ||
      submitMutation.isPending ||
      !selected ||
      submitted ||
      myPrediction.isLoading ||
      myPrediction.isError ||
      Date.now() >= contest.deadline
    )
      return;
    submitLock.current = true;
    submitMutation.mutate({
      token,
      contestId: contest.id,
      phone,
      selectedOption: selected,
      capability,
    });
  };
  return (
    <section
      className="counter-panel milon-v8-panel min-w-0 space-y-4 p-4 sm:p-5"
      aria-labelledby={`prediction-${contest.id}-title`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3
            id={`prediction-${contest.id}-title`}
            className="break-words text-lg font-extrabold"
          >
            <bdi dir="auto">{contest.title}</bdi>
          </h3>
          {contest.description && (
            <p
              dir="auto"
              className="mt-1 break-words text-base text-[var(--milon-muted)]"
            >
              {contest.description}
            </p>
          )}
        </div>
        <div className="counter-status text-base text-[var(--milon-muted)]">
          <Clock className="size-4" aria-hidden="true" />
          <span>
            {isExpired
              ? text("انتهى", "Ended")
              : text(
                  uiCopy`${hoursLeft}س ${minutesLeft}د`,
                  `${hoursLeft}h ${minutesLeft}m`
                )}
          </span>
        </div>
      </div>
      <p className="text-base text-[var(--milon-muted)]">
        {text("موعد الانتهاء: ", "Deadline: ")}
        <time dateTime={new Date(contest.deadline).toISOString()}>
          {new Date(contest.deadline).toLocaleString(
            dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ" : "en-GB"
          )}
        </time>
      </p>
      <div className="flex items-start gap-2 rounded-xl border border-[var(--milon-line)] px-3 py-3">
        <Trophy
          className="size-5 shrink-0 text-[var(--milon-warning)]"
          aria-hidden="true"
        />
        <span className="break-words text-base font-bold">
          {text("الجائزة: ", "Prize: ")}
          <bdi dir="auto">{contest.prizeDescription}</bdi>
        </span>
      </div>
      {submitted ? (
        <div role="status" className="space-y-2">
          <div className="flex items-center gap-2 text-base text-[var(--milon-success)]">
            <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
            <span>
              {text("تم تسجيل توقعك: ", "Your prediction is recorded: ")}
              <strong>
                <bdi dir="auto">{myChoice}</bdi>
              </strong>
            </span>
          </div>
          {myPrediction.data?.isWinner === true && (
            <p className="milon-v8-status--success text-base text-[var(--milon-success)]">
              {text(
                "مبروك! توقعك صحيح",
                "Congratulations! Your prediction was correct"
              )}
            </p>
          )}
          {myPrediction.data?.isWinner === false && (
            <p className="milon-v8-status--danger text-base text-[var(--milon-danger)]">
              {text(
                "للأسف توقعك لم يكن صحيحاً - حظ أوفر!",
                "Your prediction was not correct — better luck next time!"
              )}
            </p>
          )}
        </div>
      ) : myPrediction.isLoading ? (
        <LoadingState
          label={text(
            "جارٍ التحقق من مشاركتك السابقة…",
            "Checking your previous entry…"
          )}
        />
      ) : myPrediction.isError ? (
        <ReadError
          message={text(
            "تعذر قراءة مشاركتك السابقة. لم يتم إرسال توقع جديد.",
            "Could not read your previous entry. No new prediction was sent."
          )}
          retry={() => {
            void myPrediction.refetch();
          }}
          busy={myPrediction.isFetching}
        />
      ) : isExpired ? (
        <p
          role="status"
          className="text-center text-base text-[var(--milon-muted)]"
        >
          {text("انتهى وقت المشاركة", "Entries are closed")}
        </p>
      ) : (
        <div className="space-y-3">
          <p
            id={`prediction-${contest.id}-options`}
            className="text-base font-bold"
          >
            {text("اختر توقعك:", "Choose your prediction:")}
          </p>
          <div
            role="group"
            aria-labelledby={`prediction-${contest.id}-options`}
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {contest.options.map(option => (
              <button
                key={option}
                type="button"
                aria-pressed={selected === option}
                disabled={submitMutation.isPending}
                onClick={() => setSelected(option)}
                className={`min-h-12 break-words rounded-xl border px-4 py-2 text-base font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] disabled:opacity-60 ${selected === option ? "border-[var(--milon-action)] bg-[var(--milon-selected)] text-[var(--milon-ink)]" : "border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] hover:bg-[var(--milon-hover)]"}`}
              >
                <bdi dir="auto">{option}</bdi>
              </button>
            ))}
          </div>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={!selected || submitMutation.isPending}
            aria-busy={submitMutation.isPending}
            className="counter-action-primary min-h-12 w-full"
          >
            {submitMutation.isPending ? (
              <>
                <Spinner className="size-5"
                  aria-hidden="true"
                />
                {text("جارٍ تأكيد التوقع…", "Confirming your prediction…")}
              </>
            ) : (
              <>
                <Target className="size-5" aria-hidden="true" />
                {text("تأكيد التوقع", "Confirm prediction")}
              </>
            )}
          </Button>
          {submitMutation.error && (
            <p
              role="alert"
              dir="auto"
              className="break-words text-base text-[var(--milon-danger)]"
            >
              {submitMutation.error.message}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

type GameTab = "wheel" | "predictions" | "raffles";
export default function Play() {
  const params = useParams<{ token?: string }>();
  const search = useSearch();
  const query = new URLSearchParams(search);
  const token = params.token || query.get("token") || query.get("t") || "";
  const capability = query.get("cap") || undefined;
  return (
    <PublicLocaleProvider>
      <PlayContent key={JSON.stringify([token, capability])} token={token} capability={capability} />
    </PublicLocaleProvider>
  );
}
function PlayContent({ token, capability }: { token: string; capability?: string }) {
  const uiCopy = useDisplayCopy();
  const { text } = usePublicLocale();
  const reducedMotion = useReducedMotion();
  const [phone, setPhone] = useState("");
  const [verified, setVerified] = useState(false);
  const [isSpinning, setIsSpinning] = useState(false);
  const [spinResult, setSpinResult] = useState<SpinResult | null>(null);
  const [showConfetti, setShowConfetti] = useState(false);
  const [error, setError] = useState("");
  const [activeGame, setActiveGame] = useState<GameTab>("wheel");
  const [soundEnabled, setSoundEnabled] = useState(false);
  const verifyLock = useRef(false);
  const spinLock = useRef(false);
  const presentationTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => presentationTimers.current.forEach(clearTimeout), []);

  const statusQuery = trpc.game.checkStatus.useQuery(
    { token },
    { enabled: !!token }
  );
  useEffect(() => {
    if (statusQuery.data?.tokenType === "prediction")
      setActiveGame("predictions");
    else if (statusQuery.data?.tokenType === "raffle") setActiveGame("raffles");
  }, [statusQuery.data]);
  const prizesQuery = trpc.game.getWheelPrizes.useQuery(
    { token },
    { enabled: !!token && verified && statusQuery.data?.tokenType === "game" }
  );
  const rafflesQuery = trpc.game.getActiveRaffles.useQuery(
    { token, phone: phone.trim(), capability },
    {
      enabled:
        !!token &&
        verified &&
        !!phone.trim() &&
        (statusQuery.data?.tokenType === "game" ||
          statusQuery.data?.tokenType === "raffle"),
    }
  );
  const predictionsQuery = trpc.game.getActivePredictions.useQuery(
    { token },
    {
      enabled:
        !!token &&
        verified &&
        (statusQuery.data?.tokenType === "game" ||
          statusQuery.data?.tokenType === "prediction"),
    }
  );
  const remainingSpinsQuery = trpc.game.getRemainingSpins.useQuery(
    { token, phone: phone.trim(), capability },
    {
      enabled:
        !!token &&
        verified &&
        !!phone.trim() &&
        statusQuery.data?.tokenType === "game",
    }
  );
  const verifyMutation = trpc.game.verifyCustomer.useMutation({
    onSuccess: data => {
      verifyLock.current = false;
      if (data.verified) {
        setVerified(true);
        setError("");
      } else setError(data.reason || text("غير مؤهل", "Not eligible"));
    },
    onError: err => {
      verifyLock.current = false;
      setError(err.message);
    },
  });
  const spinMutation = trpc.game.spin.useMutation({
    retry: false,
    onSuccess: data => {
      setSpinResult({ name: data.prize.name, type: data.prize.type });
      if (!reducedMotion && data.prize.type !== "nothing") {
        presentationTimers.current.push(
          setTimeout(() => setShowConfetti(true), 3500)
        );
        presentationTimers.current.push(
          setTimeout(() => setShowConfetti(false), 7000)
        );
      }
      presentationTimers.current.push(
        setTimeout(
          () => {
            spinLock.current = false;
            setIsSpinning(false);
            void remainingSpinsQuery.refetch();
          },
          reducedMotion ? 0 : 4000
        )
      );
    },
    onError: async err => {
      setError(err.message);
      setSpinResult(null);
      setShowConfetti(false);
      try {
        // Refresh reads only; keep the mutation lock until both have settled.
        await Promise.all([
          remainingSpinsQuery.refetch({ throwOnError: true }),
          prizesQuery.refetch({ throwOnError: true }),
        ]);
      } catch {
        setError(`${err.message} ${text("تعذر تحديث المحاولات أو الجوائز. أعد القراءة قبل المحاولة.", "Could not refresh attempts or prizes. Read again before trying.")}`);
      } finally {
        spinLock.current = false;
        setIsSpinning(false);
      }
    },
  });
  const remainingSpins = remainingSpinsQuery.data?.remaining;
  const spinLimitPerDay = remainingSpinsQuery.data?.limit;
  const spinsReady =
    !!remainingSpinsQuery.data &&
    !remainingSpinsQuery.isError &&
    !remainingSpinsQuery.isFetching;
  const prizesReady =
    !!prizesQuery.data && !prizesQuery.isError && !prizesQuery.isFetching;
  const canSpin = spinsReady && prizesReady && (remainingSpins ?? 0) > 0;
  const handleVerify = () => {
    if (verifyLock.current || verifyMutation.isPending) return;
    if (!phone.trim()) {
      setError(text("أدخل رقم الهاتف", "Enter your phone number"));
      return;
    }
    verifyLock.current = true;
    setError("");
    verifyMutation.mutate({ token, phone: phone.trim(), capability });
  };
  const handleSpin = () => {
    if (spinLock.current || isSpinning || spinMutation.isPending || !canSpin)
      return;
    spinLock.current = true;
    presentationTimers.current.forEach(clearTimeout);
    presentationTimers.current = [];
    setShowConfetti(false);
    setError("");
    setIsSpinning(true);
    setSpinResult(null);
    spinMutation.mutate({ token, phone: phone.trim(), capability });
  };

  if (!token)
    return (
      <PlayFrame centered>
        <CounterPanel className="milon-v8-panel w-full max-w-md text-center">
          <Gift
            className="mx-auto mb-4 size-12 text-[var(--milon-muted)]"
            aria-hidden="true"
          />
          <h1 className="milon-v8-title text-2xl font-extrabold">
            {text("رابط غير صالح", "Invalid link")}
          </h1>
          <p className="mt-2 text-base text-[var(--milon-muted)]">
            {text(
              "تأكد من الرابط الذي حصلت عليه من المتجر",
              "Check the link you received from the store"
            )}
          </p>
        </CounterPanel>
      </PlayFrame>
    );
  if (statusQuery.isLoading)
    return (
      <PlayFrame centered>
        <CounterPanel className="milon-v8-panel w-full max-w-md">
          <LoadingState
            label={text("جارٍ تحميل المشاركة…", "Loading participation…")}
          />
        </CounterPanel>
      </PlayFrame>
    );
  if (statusQuery.isError)
    return (
      <PlayFrame centered>
        <div className="w-full max-w-md">
          <h1 className="milon-v8-title mb-4 text-2xl font-extrabold">
            {text("تعذر قراءة المشاركة", "Could not load participation")}
          </h1>
          <ReadError
            message={text(
              "تعذر الاتصال. لا يمكن تأكيد حالة الرابط حالياً.",
              "Connection failed. The link status cannot currently be confirmed."
            )}
            retry={() => {
              void statusQuery.refetch();
            }}
            busy={statusQuery.isFetching}
          />
        </div>
      </PlayFrame>
    );
  if (!statusQuery.data?.enabled)
    return (
      <PlayFrame centered>
        <CounterPanel className="milon-v8-panel w-full max-w-md text-center">
          <Star
            className="mx-auto mb-4 size-10 text-[var(--milon-warning)]"
            aria-hidden="true"
          />
          <h1 className="milon-v8-title mb-3 text-2xl font-extrabold">
            {text("ترقّب!", "Stay tuned!")}
          </h1>
          <p
            dir="auto"
            className="break-words text-lg text-[var(--milon-muted)]"
          >
            {statusQuery.data?.message ||
              text(
                "الرابط غير صالح أو منتهي الصلاحية",
                "The link is invalid or expired"
              )}
          </p>
        </CounterPanel>
      </PlayFrame>
    );
  if (!verified)
    return (
      <PlayFrame centered>
        <CounterPanel className="milon-v8-panel w-full max-w-sm">
          <div className="border-b border-[var(--milon-line)] px-5 py-5 text-center">
            <h1 className="milon-v8-title mb-1 text-2xl font-extrabold">
              {text("جرّب حظك!", "Try your luck!")}
            </h1>
            <p
              id="play-phone-help"
              className="text-base text-[var(--milon-muted)]"
            >
              {text(
                "أدخل رقم هاتفك للمشاركة",
                "Enter your phone number to participate"
              )}
            </p>
          </div>
          <form
            onSubmit={event => {
              event.preventDefault();
              handleVerify();
            }}
            aria-busy={verifyMutation.isPending}
            className="space-y-4 p-5"
          >
            <div className="space-y-2">
              <label htmlFor="play-phone" className="text-base font-bold">
                {text("رقم الهاتف", "Phone number")}
              </label>
              <div className="relative">
                <Phone
                  className="absolute start-3 top-1/2 z-10 size-5 -translate-y-1/2 text-[var(--milon-muted)]"
                  aria-hidden="true"
                />
                <Input
                  id="play-phone"
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  inputMode="tel"
                  placeholder={text("رقم الهاتف", "Phone number")}
                  value={phone}
                  readOnly={verifyMutation.isPending}
                  onChange={event => setPhone(event.target.value)}
                  aria-describedby={`play-phone-help${error ? " play-phone-error" : ""}`}
                  aria-invalid={!!error && !phone.trim() ? true : undefined}
                  className="h-12 ps-11 text-start text-base"
                  dir="ltr"
                />
              </div>
            </div>
            {error && (
              <p
                id="play-phone-error"
                role="alert"
                dir="auto"
                className="milon-v8-status--danger break-words rounded-xl border border-[var(--milon-danger)] bg-[var(--milon-surface)] px-3 py-2 text-base text-[var(--milon-danger)]"
              >
                {error}
              </p>
            )}
            <Button
              type="submit"
              disabled={verifyMutation.isPending}
              className="counter-action-primary min-h-12 w-full text-base"
            >
              {verifyMutation.isPending ? (
                <>
                  <Spinner className="size-5"
                    aria-hidden="true"
                  />
                  {text("جارٍ التحقق…", "Verifying…")}
                </>
              ) : (
                text("تحقق وادخل!", "Verify and enter!")
              )}
            </Button>
          </form>
        </CounterPanel>
      </PlayFrame>
    );

  // The public prize contract supplies Arabic names only; preserve store-authored data.
  const prizes = (prizesQuery.data || []).map(p => ({
    id: p.id,
    name: p.nameAr,
    color: p.color || "#265EDD",
  }));
  const hasPredictions = (predictionsQuery.data || []).length > 0;
  const hasRaffles = (rafflesQuery.data || []).length > 0;
  const tokenType = statusQuery.data?.tokenType || "game";
  const gameTabs = [
    {
      id: "wheel" as GameTab,
      label: text("عجلة الحظ", "Prize wheel"),
      icon: Gift,
      show: tokenType === "game",
    },
    {
      id: "predictions" as GameTab,
      label: text("التوقعات", "Predictions"),
      icon: Target,
      show:
        hasPredictions ||
        predictionsQuery.isLoading ||
        predictionsQuery.isError ||
        tokenType === "prediction",
    },
    {
      id: "raffles" as GameTab,
      label: text("السحوبات", "Raffles"),
      icon: PartyPopper,
      show:
        hasRaffles ||
        rafflesQuery.isLoading ||
        rafflesQuery.isError ||
        tokenType === "raffle",
    },
  ];
  const visibleTabs = gameTabs.filter(tab => tab.show);
  return (
    <PlayFrame>
      {showConfetti && !reducedMotion && <Confetti />}
      <div className="mx-auto max-w-2xl">
        <CounterPageHeader
          eyebrow={text("مشاركة ميلون", "Milon participation")}
          title={text("أهلاً بك، عميل ميلون", "Welcome, Milon customer")}
          subtitle={text(
            "اختر النشاط المتاح ثم أكمل مشاركتك من هنا.",
            "Choose an available activity and complete your participation here."
          )}
          className="milon-v8-title"
        />
      </div>
      {visibleTabs.length > 1 && (
        <div className="mx-auto max-w-2xl">
          <CounterToolbar
            label={text(
              "اختيار نشاط المشاركة",
              "Choose participation activity"
            )}
            className="milon-v8-toolbar justify-center"
          >
            {visibleTabs.map(tab => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={activeGame === tab.id}
                  disabled={isSpinning || spinMutation.isPending}
                  onClick={() => setActiveGame(tab.id)}
                  className={`inline-flex min-h-12 items-center gap-2 rounded-xl border px-4 text-base font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] disabled:opacity-60 ${activeGame === tab.id ? "border-[var(--milon-action)] bg-[var(--milon-selected)] text-[var(--milon-ink)]" : "border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] hover:bg-[var(--milon-hover)]"}`}
                >
                  <Icon className="size-5" aria-hidden="true" />
                  {tab.label}
                </button>
              );
            })}
          </CounterToolbar>
        </div>
      )}
      {activeGame === "wheel" && (
        <div className="mx-auto max-w-md space-y-4">
          <CounterPanel
            title={text("عجلة الحظ", "Prize wheel")}
            className="milon-v8-panel"
          >
            <div className="space-y-4">
              <Button
                type="button"
                variant="outline"
                aria-pressed={soundEnabled}
                className="min-h-11 text-base"
                onClick={() => setSoundEnabled(enabled => !enabled)}
              >
                {soundEnabled ? (
                  <Volume2 className="size-5" aria-hidden="true" />
                ) : (
                  <VolumeX className="size-5" aria-hidden="true" />
                )}
                {soundEnabled
                  ? text("كتم المؤثرات الصوتية", "Mute sound effects")
                  : text("تشغيل المؤثرات الصوتية", "Enable sound effects")}
              </Button>
              {remainingSpinsQuery.isLoading ? (
                <LoadingState
                  label={text(
                    "جارٍ قراءة المحاولات المتبقية…",
                    "Reading remaining attempts…"
                  )}
                />
              ) : remainingSpinsQuery.isError ? (
                <ReadError
                  message={text(
                    "تعذر قراءة المحاولات المتبقية.",
                    "Could not read remaining attempts."
                  )}
                  retry={() => {
                    void remainingSpinsQuery.refetch();
                  }}
                  busy={remainingSpinsQuery.isFetching}
                />
              ) : remainingSpinsQuery.isFetching ? (
                <LoadingState
                  label={text("جارٍ تحديث المحاولات…", "Updating attempts…")}
                />
              ) : (
                spinsReady &&
                spinLimitPerDay !== undefined &&
                spinLimitPerDay > 0 && (
                  <div className="counter-summary flex-wrap justify-center text-base text-[var(--milon-muted)]">
                    <span>
                      {text(
                        "المحاولات المتبقية اليوم",
                        "Attempts remaining today"
                      )}
                    </span>
                    <strong
                      className={`counter-num milon-v8-number text-lg ${(remainingSpins ?? 0) > 0 ? "text-[var(--milon-success)]" : "text-[var(--milon-danger)]"}`}
                    >
                      {remainingSpins} / {spinLimitPerDay}
                    </strong>
                  </div>
                )
              )}
              {error && (
                <p
                  role="alert"
                  dir="auto"
                  className="milon-v8-status--danger break-words rounded-xl border border-[var(--milon-danger)] p-3 text-base text-[var(--milon-danger)]"
                >
                  {error}
                </p>
              )}
              {prizesQuery.isLoading ? (
                <LoadingState
                  label={text("جارٍ تحميل الجوائز…", "Loading prizes…")}
                />
              ) : prizesQuery.isError ? (
                <ReadError
                  message={text(
                    "تعذر قراءة الجوائز.",
                    "Could not read prizes."
                  )}
                  retry={() => {
                    void prizesQuery.refetch();
                  }}
                  busy={prizesQuery.isFetching}
                />
              ) : (
                <SpinWheel
                  prizes={prizes}
                  onSpin={handleSpin}
                  isSpinning={isSpinning}
                  result={spinResult}
                  canSpin={canSpin}
                  soundEnabled={soundEnabled}
                />
              )}
              {!isSpinning && spinsReady && spinResult && canSpin && (
                <Button
                  type="button"
                  onClick={() => {
                    setSpinResult(null);
                    setError("");
                  }}
                  variant="outline"
                  className="counter-action-secondary min-h-12 w-full"
                >
                  {text(
                    uiCopy`العب مرة أخرى (${remainingSpins} متبقية)`,
                    `Play again (${remainingSpins} remaining)`
                  )}
                </Button>
              )}
              {!isSpinning && spinsReady && (remainingSpins ?? 0) === 0 && (
                <div
                  role="status"
                  className="milon-v8-state rounded-xl border border-[var(--milon-line)] p-4 text-center"
                >
                  <p className="text-base font-bold">
                    {text(
                      "استنفدت محاولاتك اليوم",
                      "You have used today's attempts"
                    )}
                  </p>
                  <p className="mt-1 text-base text-[var(--milon-muted)]">
                    {text(
                      "عد غداً لمحاولة جديدة!",
                      "Come back tomorrow for another attempt!"
                    )}
                  </p>
                </div>
              )}
            </div>
          </CounterPanel>
        </div>
      )}
      {activeGame === "predictions" && (
        <div className="mx-auto max-w-md space-y-4">
          <CounterPanel
            title={text("مسابقات التوقع", "Prediction contests")}
            className="milon-v8-panel"
          >
            <p className="text-base text-[var(--milon-muted)]">
              {text(
                "توقع النتيجة الصحيحة واربح!",
                "Predict the correct result and win!"
              )}
            </p>
          </CounterPanel>
          {predictionsQuery.isLoading ? (
            <LoadingState
              label={text(
                "جارٍ تحميل مسابقات التوقع…",
                "Loading prediction contests…"
              )}
            />
          ) : predictionsQuery.isError ? (
            <ReadError
              message={text(
                "تعذر قراءة مسابقات التوقع.",
                "Could not read prediction contests."
              )}
              retry={() => {
                void predictionsQuery.refetch();
              }}
              busy={predictionsQuery.isFetching}
            />
          ) : !hasPredictions ? (
            <CounterPanel className="milon-v8-state py-8 text-center text-[var(--milon-muted)]">
              <p>
                {text(
                  "لا توجد مسابقات نشطة حالياً",
                  "There are no active contests"
                )}
              </p>
            </CounterPanel>
          ) : (
            (predictionsQuery.data || []).map(contest => (
              <PredictionCard
                key={contest.id}
                contest={contest}
                phone={phone.trim()}
                capability={capability}
                token={token}
              />
            ))
          )}
        </div>
      )}
      {activeGame === "raffles" && (
        <div className="mx-auto max-w-md space-y-4">
          <CounterPanel
            title={text("السحوبات النشطة", "Active raffles")}
            className="milon-v8-panel"
          >
            <p className="text-base text-[var(--milon-muted)]">
              {text(
                "أنت مشترك تلقائياً في جميع السحوبات!",
                "You are automatically entered in all raffles!"
              )}
            </p>
          </CounterPanel>
          {rafflesQuery.isLoading ? (
            <LoadingState
              label={text("جارٍ تحميل السحوبات…", "Loading raffles…")}
            />
          ) : rafflesQuery.isError ? (
            <ReadError
              message={text("تعذر قراءة السحوبات.", "Could not read raffles.")}
              retry={() => {
                void rafflesQuery.refetch();
              }}
              busy={rafflesQuery.isFetching}
            />
          ) : !hasRaffles ? (
            <CounterPanel className="milon-v8-state py-8 text-center text-[var(--milon-muted)]">
              <p>
                {text(
                  "لا توجد سحوبات نشطة حالياً",
                  "There are no active raffles"
                )}
              </p>
            </CounterPanel>
          ) : (
            (rafflesQuery.data || []).map(raffle => (
              <section
                key={raffle.id}
                className="counter-panel milon-v8-panel space-y-3 p-4 sm:p-5"
              >
                <div className="flex items-start gap-3">
                  <Trophy
                    className="size-6 shrink-0 text-[var(--milon-success)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <h3 className="break-words text-lg font-extrabold">
                      <bdi dir="auto">{raffle.title}</bdi>
                    </h3>
                    {raffle.prizeDescription && (
                      <p
                        dir="auto"
                        className="break-words text-base text-[var(--milon-muted)]"
                      >
                        {raffle.prizeDescription}
                      </p>
                    )}
                  </div>
                </div>
                {raffle.drawDate && (
                  <div className="flex items-start gap-2 text-base text-[var(--milon-muted)]">
                    <Clock className="size-4 shrink-0" aria-hidden="true" />
                    <span>
                      {text("تاريخ السحب: ", "Draw date: ")}
                      <bdi>{raffle.drawDate}</bdi>
                    </span>
                  </div>
                )}
                <div className="counter-status milon-v8-status--success text-base text-[var(--milon-success)]">
                  <CheckCircle2 className="size-5" aria-hidden="true" />
                  {text("أنت مشترك", "You are entered")}
                </div>
              </section>
            ))
          )}
        </div>
      )}
    </PlayFrame>
  );
}
