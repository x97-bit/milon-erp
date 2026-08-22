import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { motion, AnimatePresence } from "framer-motion";
import { useParams } from "wouter";
import {
  Phone,
  Sparkles,
  Trophy,
  Gift,
  Star,
  PartyPopper,
  Loader2,
  Target,
  Clock,
  CheckCircle2,
  XCircle,
} from "lucide-react";

// ===== SOUND EFFECTS (Web Audio API) =====
const audioCtxRef = { current: null as AudioContext | null };

function getAudioCtx() {
  if (!audioCtxRef.current) {
    audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
  }
  if (audioCtxRef.current.state === "suspended") {
    audioCtxRef.current.resume();
  }
  return audioCtxRef.current;
}

function playTickSound() {
  try {
    const ctx = getAudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    osc.frequency.setValueAtTime(800 + Math.random() * 400, ctx.currentTime);
    gain.gain.setValueAtTime(0.1, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.05);
  } catch (e) { /* silent fail */ }
}

function playCelebrationSound() {
  try {
    const ctx = getAudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.50];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.12);
      gain.gain.setValueAtTime(0.2, ctx.currentTime + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.4);
      osc.start(ctx.currentTime + i * 0.12);
      osc.stop(ctx.currentTime + i * 0.12 + 0.4);
    });
  } catch (e) { /* silent fail */ }
}

function playLoseSound() {
  try {
    const ctx = getAudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    osc.frequency.setValueAtTime(300, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(150, ctx.currentTime + 0.4);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.4);
  } catch (e) { /* silent fail */ }
}

// ===== CONFETTI EFFECT =====
function Confetti() {
  const colors = ["#ff6b6b", "#ffd93d", "#6bcb77", "#4d96ff", "#ff8cc8", "#a855f7"];
  const pieces = Array.from({ length: 60 }, (_, i) => ({
    id: i,
    x: Math.random() * 100,
    delay: Math.random() * 0.5,
    duration: 2 + Math.random() * 2,
    color: colors[Math.floor(Math.random() * colors.length)],
    size: 6 + Math.random() * 8,
    rotation: Math.random() * 360,
  }));

  return (
    <div className="fixed inset-0 pointer-events-none z-[100]">
      {pieces.map((p) => (
        <motion.div
          key={p.id}
          initial={{ y: -20, x: `${p.x}vw`, opacity: 1, rotate: 0 }}
          animate={{ y: "110vh", opacity: 0, rotate: p.rotation + 720 }}
          transition={{ duration: p.duration, delay: p.delay, ease: "easeIn" }}
          className="absolute"
          style={{
            width: p.size,
            height: p.size,
            backgroundColor: p.color,
            borderRadius: Math.random() > 0.5 ? "50%" : "2px",
          }}
        />
      ))}
    </div>
  );
}

// ===== SPIN WHEEL COMPONENT =====
function SpinWheel({
  prizes,
  onSpin,
  isSpinning,
  result,
  canSpin = true,
}: {
  prizes: { id: number; name: string; color: string }[];
  onSpin: () => void;
  isSpinning: boolean;
  result: { name: string; type: string } | null;
  canSpin?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rotation, setRotation] = useState(0);
  const [showResult, setShowResult] = useState(false);

  // Draw wheel
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || prizes.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const size = canvas.width;
    const center = size / 2;
    const radius = center - 10;
    const sliceAngle = (2 * Math.PI) / prizes.length;

    ctx.clearRect(0, 0, size, size);

    prizes.forEach((prize, i) => {
      const startAngle = i * sliceAngle;
      const endAngle = startAngle + sliceAngle;

      ctx.beginPath();
      ctx.moveTo(center, center);
      ctx.arc(center, center, radius, startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = prize.color || `hsl(${(i * 360) / prizes.length}, 70%, 55%)`;
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.save();
      ctx.translate(center, center);
      ctx.rotate(startAngle + sliceAngle / 2);
      ctx.textAlign = "right";
      ctx.fillStyle = "#fff";
      ctx.font = "bold 11px sans-serif";
      ctx.shadowColor = "rgba(0,0,0,0.5)";
      ctx.shadowBlur = 3;
      const text = prize.name.length > 12 ? prize.name.slice(0, 12) + "..." : prize.name;
      ctx.fillText(text, radius - 20, 5);
      ctx.restore();
    });

    // Center circle
    ctx.beginPath();
    ctx.arc(center, center, 25, 0, 2 * Math.PI);
    ctx.fillStyle = "#1a1a2e";
    ctx.fill();
    ctx.strokeStyle = "#ffd700";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "#ffd700";
    ctx.font = "bold 14px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("🎯", center, center);
  }, [prizes]);

  // Animate spin with tick sounds
  useEffect(() => {
    if (isSpinning) {
      setShowResult(false);
      const targetRotation = rotation + 1440 + Math.random() * 720;
      setRotation(targetRotation);

      const tickIntervals: NodeJS.Timeout[] = [];
      let delay = 80;
      let elapsed = 0;
      const scheduleTick = () => {
        if (elapsed < 3800) {
          tickIntervals.push(setTimeout(() => playTickSound(), elapsed));
          elapsed += delay;
          delay = Math.min(delay * 1.08, 400);
          scheduleTick();
        }
      };
      scheduleTick();

      setTimeout(() => {
        setShowResult(true);
        if (result?.type !== "nothing") {
          playCelebrationSound();
        } else {
          playLoseSound();
        }
      }, 4000);

      return () => tickIntervals.forEach(clearTimeout);
    }
  }, [isSpinning]);

  useEffect(() => {
    if (showResult && result) {
      if (result.type !== "nothing") playCelebrationSound();
      else playLoseSound();
    }
  }, [showResult, result]);

  if (prizes.length === 0) {
    return (
      <div className="text-center py-10 text-muted-foreground">
        <Gift className="w-12 h-12 mx-auto mb-3 opacity-50" />
        <p>لا توجد جوائز متاحة حالياً</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-5">
      <div className="relative">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-2 z-10">
          <div className="w-0 h-0 border-l-[12px] border-r-[12px] border-t-[24px] border-l-transparent border-r-transparent border-t-red-500 drop-shadow-lg" />
        </div>
        <motion.div
          animate={{ rotate: rotation }}
          transition={{ duration: 4, ease: [0.2, 0.8, 0.3, 1] }}
          className="rounded-full shadow-[0_0_40px_rgba(255,215,0,0.3)]"
        >
          <canvas ref={canvasRef} width={300} height={300} className="rounded-full" />
        </motion.div>
        <div className="absolute inset-0 rounded-full border-4 border-yellow-400/30 animate-pulse" />
      </div>

      {!result && canSpin && (
        <Button
          onClick={onSpin}
          disabled={isSpinning}
          className="bg-gradient-to-r from-yellow-500 to-orange-500 hover:from-yellow-400 hover:to-orange-400 text-black font-bold text-lg px-10 py-6 rounded-full shadow-[0_0_30px_rgba(255,215,0,0.4)] transition-all hover:shadow-[0_0_50px_rgba(255,215,0,0.6)] disabled:opacity-50"
        >
          {isSpinning ? (
            <Loader2 className="w-6 h-6 animate-spin" />
          ) : (
            <>
              <Sparkles className="w-5 h-5 mr-2" />
              دوّر العجلة!
            </>
          )}
        </Button>
      )}

      <AnimatePresence>
        {showResult && result && (
          <motion.div
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="text-center bg-gradient-to-br from-yellow-500/20 to-orange-500/20 border border-yellow-500/30 rounded-2xl p-6 backdrop-blur-sm"
          >
            {result.type === "nothing" ? (
              <>
                <p className="text-xl text-white/80 mb-2">حظ أوفر!</p>
                <p className="text-white/60">جرب مرة أخرى في المرة القادمة 💪</p>
              </>
            ) : (
              <>
                <Trophy className="w-10 h-10 text-yellow-400 mx-auto mb-2" />
                <p className="text-2xl font-bold text-yellow-400 mb-1">مبروك! 🎉</p>
                <p className="text-xl text-white">{result.name}</p>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ===== PREDICTION CONTEST CARD =====
function PredictionCard({
  contest,
  phone,
  storeId,
}: {
  contest: { id: number; title: string; description: string | null; options: string[]; prizeDescription: string; deadline: number };
  phone: string;
  storeId: string;
}) {
  const [selected, setSelected] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [myChoice, setMyChoice] = useState("");

  // Check if already submitted
  const myPrediction = trpc.game.getMyPrediction.useQuery(
    { storeId, contestId: contest.id, phone },
    { enabled: !!phone && !!storeId }
  );

  useEffect(() => {
    if (myPrediction.data?.submitted) {
      setSubmitted(true);
      setMyChoice(myPrediction.data.selectedOption || "");
    }
  }, [myPrediction.data]);

  const submitMutation = trpc.game.submitPrediction.useMutation({
    onSuccess: () => {
      setSubmitted(true);
      setMyChoice(selected);
      playCelebrationSound();
    },
    onError: (err) => {
      // show inline error
    },
  });

  const timeLeft = contest.deadline - Date.now();
  const hoursLeft = Math.max(0, Math.floor(timeLeft / (1000 * 60 * 60)));
  const minutesLeft = Math.max(0, Math.floor((timeLeft % (1000 * 60 * 60)) / (1000 * 60)));
  const isExpired = timeLeft <= 0;

  return (
    <motion.div
      initial={{ y: 20, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      className="bg-card border border-border rounded-2xl p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <h3 className="text-lg font-bold text-foreground">{contest.title}</h3>
          {contest.description && (
            <p className="text-muted-foreground text-sm mt-1">{contest.description}</p>
          )}
        </div>
        <div className="flex items-center gap-1 text-xs text-amber-400 bg-amber-500/10 px-2 py-1 rounded-full">
          <Clock className="w-3 h-3" />
          {isExpired ? "انتهى" : `${hoursLeft}س ${minutesLeft}د`}
        </div>
      </div>

      {/* Prize */}
      <div className="flex items-center gap-2 bg-yellow-500/10 border border-yellow-500/20 rounded-xl px-3 py-2">
        <Trophy className="w-4 h-4 text-yellow-400" />
        <span className="text-sm text-yellow-300">الجائزة: {contest.prizeDescription}</span>
      </div>

      {/* Options */}
      {submitted ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-green-500 text-sm">
            <CheckCircle2 className="w-4 h-4" />
            <span>تم تسجيل توقعك: <strong>{myChoice}</strong></span>
          </div>
          {myPrediction.data?.isWinner === true && (
            <div className="bg-green-500/20 border border-green-500/30 rounded-xl p-3 text-center">
              <Trophy className="w-6 h-6 text-green-400 mx-auto mb-1" />
              <p className="text-green-400 font-bold">مبروك! توقعك صحيح 🎉</p>
            </div>
          )}
          {myPrediction.data?.isWinner === false && (
            <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 text-center">
              <XCircle className="w-5 h-5 text-red-400 mx-auto mb-1" />
              <p className="text-red-400 text-sm">للأسف توقعك لم يكن صحيحاً - حظ أوفر!</p>
            </div>
          )}
        </div>
      ) : isExpired ? (
        <p className="text-muted-foreground text-sm text-center">انتهى وقت المشاركة</p>
      ) : (
        <div className="space-y-3">
          <p className="text-muted-foreground text-sm">اختر توقعك:</p>
          <div className="grid grid-cols-2 gap-2">
            {contest.options.map((option) => (
              <button
                key={option}
                onClick={() => setSelected(option)}
                className={`px-4 py-3 rounded-xl text-sm font-medium transition-all border ${
                  selected === option
                    ? "bg-primary/15 border-primary text-primary"
                    : "bg-muted/30 border-border text-muted-foreground hover:bg-muted/50 hover:border-border"
                }`}
              >
                {option}
              </button>
            ))}
          </div>
          <Button
            onClick={() => submitMutation.mutate({ storeId, contestId: contest.id, phone, selectedOption: selected })}
            disabled={!selected || submitMutation.isPending}
            className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-xl"
          >
            {submitMutation.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <>
                <Target className="w-4 h-4 mr-2" />
                تأكيد التوقع
              </>
            )}
          </Button>
          {submitMutation.error && (
            <p className="text-red-400 text-xs text-center">{submitMutation.error.message}</p>
          )}
        </div>
      )}
    </motion.div>
  );
}

// ===== GAME TAB SELECTOR =====
type GameTab = "wheel" | "predictions" | "raffles";

// ===== MAIN PLAY PAGE =====
export default function Play() {
  const params = useParams<{ token?: string }>();
  const [phone, setPhone] = useState("");
  const [storeId, setStoreId] = useState("");
  const [verified, setVerified] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPoints, setCustomerPoints] = useState(0);
  const [isSpinning, setIsSpinning] = useState(false);
  const [spinResult, setSpinResult] = useState<{ name: string; type: string } | null>(null);
  const [showConfetti, setShowConfetti] = useState(false);
  const [error, setError] = useState("");
  const [activeGame, setActiveGame] = useState<GameTab>("wheel");

  // Get token from URL path or query params (backwards compatible)
  const token = useMemo(() => {
    const pathToken = params.token;
    if (pathToken) return pathToken;
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get("token") || urlParams.get("t") || "";
  }, [params.token]);

  // Legacy: also support ?store= for backwards compatibility
  const legacyStoreId = useMemo(() => {
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get("store") || urlParams.get("s") || "";
  }, []);

  // Check game status (by token or legacy storeId)
  const statusQuery = trpc.game.checkStatus.useQuery(
    { token: token || undefined, storeId: legacyStoreId || undefined },
    { enabled: !!(token || legacyStoreId) }
  );

  // Set storeId from status response and auto-select correct tab based on token type
  useEffect(() => {
    if (statusQuery.data?.storeId) {
      setStoreId(statusQuery.data.storeId);
    }
    // Auto-select the correct game tab based on token type
    if (statusQuery.data?.tokenType === "prediction") {
      setActiveGame("predictions");
    } else if (statusQuery.data?.tokenType === "raffle") {
      setActiveGame("raffles");
    }
  }, [statusQuery.data]);

  // Get wheel prizes for display
  const prizesQuery = trpc.game.getWheelPrizes.useQuery(
    { storeId },
    { enabled: !!storeId && verified }
  );

  // Get active raffles
  const rafflesQuery = trpc.game.getActiveRaffles.useQuery(
    { storeId, phone: phone.trim() },
    { enabled: !!storeId && verified && !!phone.trim() }
  );

  // Get prediction contests
  const predictionsQuery = trpc.game.getActivePredictions.useQuery(
    { storeId },
    { enabled: !!storeId && verified }
  );

  // Get remaining spins
  const remainingSpinsQuery = trpc.game.getRemainingSpins.useQuery(
    { storeId, phone: phone.trim() },
    { enabled: !!storeId && verified && !!phone.trim() }
  );

  // Verify customer mutation
  const verifyMutation = trpc.game.verifyCustomer.useMutation({
    onSuccess: (data) => {
      if (data.verified && data.customer) {
        setVerified(true);
        setCustomerName(data.customer.name);
        setCustomerPoints(data.customer.points);
        setError("");
      } else {
        setError(data.reason || "غير مؤهل");
      }
    },
    onError: (err) => setError(err.message),
  });

  // Spin mutation
  const spinMutation = trpc.game.spin.useMutation({
    onSuccess: (data) => {
      setSpinResult({ name: data.prize.name, type: data.prize.type });
      if (data.prize.type !== "nothing") {
        setTimeout(() => setShowConfetti(true), 3500);
        setTimeout(() => setShowConfetti(false), 7000);
      }
      setTimeout(() => {
        setIsSpinning(false);
        remainingSpinsQuery.refetch();
      }, 4000);
    },
    onError: (err) => {
      setError(err.message);
      setIsSpinning(false);
    },
  });

  const remainingSpins = remainingSpinsQuery.data?.remaining ?? 1;
  const spinLimitPerDay = remainingSpinsQuery.data?.limit ?? 1;
  const canSpin = remainingSpins > 0;

  const handleVerify = () => {
    if (!phone.trim()) {
      setError("أدخل رقم الهاتف");
      return;
    }
    setError("");
    verifyMutation.mutate({ storeId, phone: phone.trim() });
  };

  const handleSpin = () => {
    setIsSpinning(true);
    setSpinResult(null);
    spinMutation.mutate({ storeId, phone: phone.trim() });
  };

  // No token and no store ID
  if (!token && !legacyStoreId) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="text-center text-muted-foreground">
          <Gift className="w-16 h-16 mx-auto mb-4 opacity-50" />
          <p className="text-xl">رابط غير صالح</p>
          <p className="text-sm mt-2">تأكد من الرابط الذي حصلت عليه من المتجر</p>
        </div>
      </div>
    );
  }

  // Loading
  if (statusQuery.isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-10 h-10 text-primary animate-spin" />
      </div>
    );
  }

  // Game disabled or invalid token
  if (!statusQuery.data?.enabled) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="text-center max-w-md"
        >
          <div className="w-24 h-24 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-6 border border-primary/30">
            <Star className="w-12 h-12 text-primary" />
          </div>
          <h1 className="text-2xl font-bold text-foreground mb-3">ترقّب!</h1>
          <p className="text-muted-foreground text-lg">
            {statusQuery.data?.message || "الرابط غير صالح أو منتهي الصلاحية"}
          </p>
        </motion.div>
      </div>
    );
  }

  // Phone verification screen
  if (!verified) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <motion.div
          initial={{ y: 30, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          className="w-full max-w-sm"
        >
          <div className="text-center mb-8">
            <motion.div
              animate={{ rotate: [0, 10, -10, 0] }}
              transition={{ duration: 2, repeat: Infinity }}
              className="inline-block mb-4"
            >
              <div className="w-20 h-20 bg-gradient-to-br from-primary to-primary/70 rounded-full flex items-center justify-center shadow-[0_0_40px_hsl(var(--primary)/0.3)]">
                <Gift className="w-10 h-10 text-primary-foreground" />
              </div>
            </motion.div>
            <h1 className="text-3xl font-bold text-foreground mb-2">جرّب حظك! 🎉</h1>
            <p className="text-muted-foreground">أدخل رقم هاتفك للمشاركة</p>
          </div>

          <div className="bg-card border border-border rounded-2xl p-6 space-y-4">
            <div className="relative">
              <Phone className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
              <Input
                type="tel"
                placeholder="رقم الهاتف"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleVerify()}
                className="pr-11 h-12 text-lg rounded-xl text-right"
                dir="rtl"
              />
            </div>

            {error && (
              <motion.p
                initial={{ opacity: 0, y: -5 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-destructive text-sm text-center"
              >
                {error}
              </motion.p>
            )}

            <Button
              onClick={handleVerify}
              disabled={verifyMutation.isPending}
              className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-bold h-12 text-lg rounded-xl"
            >
              {verifyMutation.isPending ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                "تحقق وادخل! ✨"
              )}
            </Button>
          </div>
        </motion.div>
      </div>
    );
  }

  // ===== GAME HUB (verified customer) =====
  const prizes = (prizesQuery.data || []).map((p) => ({
    id: p.id,
    name: p.nameAr,
    color: p.color || "#3b82f6",
  }));

  const hasPredictions = (predictionsQuery.data || []).length > 0;
  const hasRaffles = (rafflesQuery.data || []).length > 0;
  const tokenType = statusQuery.data?.tokenType || "game";

  const gameTabs: { id: GameTab; label: string; icon: React.ElementType; show: boolean }[] = [
    { id: "wheel", label: "عجلة الحظ", icon: Gift, show: tokenType === "game" },
    { id: "predictions", label: "التوقعات", icon: Target, show: hasPredictions || tokenType === "prediction" },
    { id: "raffles", label: "السحوبات", icon: PartyPopper, show: hasRaffles || tokenType === "raffle" },
  ];

  const visibleTabs = gameTabs.filter(t => t.show);

  return (
    <div className="min-h-screen bg-background p-4 pb-20 overflow-hidden">
      {showConfetti && <Confetti />}

      {/* Welcome header */}
      <motion.div
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        className="text-center mb-4 pt-4"
      >
        <p className="text-muted-foreground text-sm">أهلاً بك</p>
        <h1 className="text-2xl font-bold text-foreground">{customerName} 👋</h1>
        <div className="flex items-center justify-center gap-2 mt-1">
          <Star className="w-4 h-4 text-yellow-400" />
          <span className="text-primary font-medium text-sm">{customerPoints.toLocaleString()} نقطة</span>
        </div>
      </motion.div>

      {/* Game Tabs */}
      {visibleTabs.length > 1 && (
        <motion.div
          initial={{ y: 10, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.1 }}
          className="flex justify-center gap-2 mb-6"
        >
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveGame(tab.id)}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium transition-all ${
                  activeGame === tab.id
                    ? "bg-primary/15 text-primary border border-primary/30"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </motion.div>
      )}

      {/* ===== WHEEL TAB ===== */}
      {activeGame === "wheel" && (
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: 0.15 }}
          className="max-w-sm mx-auto"
        >
          {spinLimitPerDay > 0 && (
            <div className="text-center mb-4 text-xs text-muted-foreground">
              المحاولات المتبقية اليوم: <span className={`font-bold ${remainingSpins > 0 ? 'text-green-500' : 'text-destructive'}`}>{remainingSpins}</span> / {spinLimitPerDay}
            </div>
          )}

          <SpinWheel
            prizes={prizes}
            onSpin={handleSpin}
            isSpinning={isSpinning}
            result={spinResult}
            canSpin={canSpin}
          />

          {/* Play again / limit reached */}
          {spinResult && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 5 }}
              className="text-center mt-6"
            >
              {canSpin ? (
                <Button
                  onClick={() => { setSpinResult(null); setIsSpinning(false); }}
                  variant="outline"
                  className="border-border text-foreground hover:bg-muted/50"
                >
                  العب مرة أخرى ({remainingSpins} متبقية)
                </Button>
              ) : (
                <div className="bg-card border border-border rounded-xl p-4">
                  <p className="text-foreground text-sm">استنفدت محاولاتك اليوم 🌟</p>
                  <p className="text-muted-foreground text-xs mt-1">عد غداً لمحاولة جديدة!</p>
                </div>
              )}
            </motion.div>
          )}

          {!spinResult && !canSpin && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-center mt-6"
            >
              <div className="bg-card border border-border rounded-xl p-5 max-w-xs mx-auto">
                <p className="text-primary font-medium">استنفدت محاولاتك اليوم 🌟</p>
                <p className="text-muted-foreground text-xs mt-2">عد غداً لمحاولة جديدة!</p>
              </div>
            </motion.div>
          )}
        </motion.div>
      )}

      {/* ===== PREDICTIONS TAB ===== */}
      {activeGame === "predictions" && (
        <motion.div
          initial={{ x: 20, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          className="max-w-md mx-auto space-y-4"
        >
          <div className="text-center mb-4">
            <Target className="w-8 h-8 text-primary mx-auto mb-2" />
            <h2 className="text-lg font-bold text-foreground">مسابقات التوقع</h2>
            <p className="text-muted-foreground text-xs">توقع النتيجة الصحيحة واربح!</p>
          </div>

          {predictionsQuery.isLoading ? (
            <div className="text-center py-8">
              <Loader2 className="w-6 h-6 text-muted-foreground animate-spin mx-auto" />
            </div>
          ) : (predictionsQuery.data || []).length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Target className="w-10 h-10 mx-auto mb-2 opacity-30" />
              <p>لا توجد مسابقات نشطة حالياً</p>
            </div>
          ) : (
            (predictionsQuery.data || []).map((contest) => (
              <PredictionCard
                key={contest.id}
                contest={contest}
                phone={phone.trim()}
                storeId={storeId}
              />
            ))
          )}
        </motion.div>
      )}

      {/* ===== RAFFLES TAB ===== */}
      {activeGame === "raffles" && (
        <motion.div
          initial={{ x: 20, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          className="max-w-md mx-auto space-y-4"
        >
          <div className="text-center mb-4">
            <PartyPopper className="w-8 h-8 text-green-500 mx-auto mb-2" />
            <h2 className="text-lg font-bold text-foreground">السحوبات النشطة</h2>
            <p className="text-muted-foreground text-xs">أنت مشترك تلقائياً في جميع السحوبات!</p>
          </div>

          {rafflesQuery.isLoading ? (
            <div className="text-center py-8">
              <Loader2 className="w-6 h-6 text-muted-foreground animate-spin mx-auto" />
            </div>
          ) : (rafflesQuery.data || []).length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <PartyPopper className="w-10 h-10 mx-auto mb-2 opacity-30" />
              <p>لا توجد سحوبات نشطة حالياً</p>
            </div>
          ) : (
            (rafflesQuery.data || []).map((raffle) => (
              <motion.div
                key={raffle.id}
                initial={{ y: 10, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                className="bg-card border border-border rounded-2xl p-5"
              >
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-10 h-10 bg-gradient-to-br from-green-500 to-emerald-500 rounded-xl flex items-center justify-center">
                    <Trophy className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <h3 className="font-bold text-foreground">{raffle.title}</h3>
                    {raffle.prizeDescription && (
                      <p className="text-muted-foreground text-xs">{raffle.prizeDescription}</p>
                    )}
                  </div>
                </div>
                {raffle.drawDate && (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock className="w-3 h-3" />
                    <span>تاريخ السحب: {raffle.drawDate}</span>
                  </div>
                )}
                <div className="mt-3 px-3 py-1.5 bg-green-500/20 text-green-400 text-xs rounded-full inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  أنت مشترك ✓
                </div>
              </motion.div>
            ))
          )}
        </motion.div>
      )}
    </div>
  );
}
