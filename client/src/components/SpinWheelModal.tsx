import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Spin Wheel Modal - Fun, game-like prize wheel experience
 * Features: SVG wheel, smooth CSS animation, confetti particles, sound effects feel
 */

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Gift, X, Star, PartyPopper, Sparkles, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

interface Prize {
  id: number;
  name: string;
  color: string | null;
}

interface SpinResult {
  prize: {
    id: number;
    name: string;
    type: string;
    value: string | null;
    color: string;
  };
  allPrizes: Prize[];
}

interface SpinWheelModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSpin: () => Promise<SpinResult>;
  customerName?: string;
  invoiceTotal: number;
}

// Confetti particle component
function ConfettiParticle({ delay, color }: { delay: number; color: string }) {
  const randomX = Math.random() * 100;
  const randomDuration = 2 + Math.random() * 2;
  const randomSize = 4 + Math.random() * 8;

  return (
    <motion.div
      initial={{ opacity: 1, y: -20, x: `${randomX}vw`, rotate: 0 }}
      animate={{
        opacity: [1, 1, 0],
        y: ["0%", "100vh"],
        rotate: [0, 360 * (Math.random() > 0.5 ? 1 : -1)],
      }}
      transition={{ duration: randomDuration, delay, ease: "linear" }}
      className="fixed top-0 pointer-events-none z-[200]"
      style={{ left: `${randomX}%` }}
    >
      <div
        style={{
          width: randomSize,
          height: randomSize * 0.6,
          backgroundColor: color,
          borderRadius: "2px",
        }}
      />
    </motion.div>
  );
}

// Generate confetti
function Confetti({ show }: { show: boolean }) {
  const colors = ["#f59e0b", "#ef4444", "#3b82f6", "#10b981", "#8b5cf6", "#ec4899", "#06b6d4"];
  const particles = useMemo(() => {
    if (!show) return [];
    return Array.from({ length: 60 }, (_, i) => ({
      id: i,
      delay: Math.random() * 0.5,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
  }, [show]);

  if (!show) return null;

  return (
    <div className="fixed inset-0 pointer-events-none z-[200] overflow-hidden">
      {particles.map((p) => (
        <ConfettiParticle key={p.id} delay={p.delay} color={p.color} />
      ))}
    </div>
  );
}

// SVG Wheel component
function WheelSVG({ prizes, size = 300 }: { prizes: Prize[]; size?: number }) {
  const center = size / 2;
  const radius = center - 15;
  const sliceAngle = 360 / prizes.length;

  const getSlicePath = (index: number) => {
    const startAngle = (index * sliceAngle - 90) * (Math.PI / 180);
    const endAngle = ((index + 1) * sliceAngle - 90) * (Math.PI / 180);
    const x1 = center + radius * Math.cos(startAngle);
    const y1 = center + radius * Math.sin(startAngle);
    const x2 = center + radius * Math.cos(endAngle);
    const y2 = center + radius * Math.sin(endAngle);
    const largeArc = sliceAngle > 180 ? 1 : 0;

    return `M ${center} ${center} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
  };

  const getTextPosition = (index: number) => {
    const angle = ((index + 0.5) * sliceAngle - 90) * (Math.PI / 180);
    const textRadius = radius * 0.65;
    return {
      x: center + textRadius * Math.cos(angle),
      y: center + textRadius * Math.sin(angle),
      rotation: (index + 0.5) * sliceAngle,
    };
  };

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      {/* Outer ring glow */}
      <defs>
        <filter id="glow">
          <feGaussianBlur stdDeviation="3" result="coloredBlur" />
          <feMerge>
            <feMergeNode in="coloredBlur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <radialGradient id="centerGrad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#d97706" />
        </radialGradient>
      </defs>

      {/* Outer decorative ring */}
      <circle cx={center} cy={center} r={radius + 8} fill="none" stroke="#fbbf24" strokeWidth="3" opacity="0.4" filter="url(#glow)" />
      <circle cx={center} cy={center} r={radius + 4} fill="none" stroke="#fbbf24" strokeWidth="1" opacity="0.6" />

      {/* Slices */}
      {prizes.map((prize, i) => (
        <path
          key={prize.id}
          d={getSlicePath(i)}
          fill={prize.color || "#3b82f6"}
          stroke="rgba(255,255,255,0.2)"
          strokeWidth="1.5"
        />
      ))}

      {/* Text labels */}
      {prizes.map((prize, i) => {
        const pos = getTextPosition(i);
        const text = prize.name.length > 10 ? prize.name.slice(0, 9) + "…" : prize.name;
        return (
          <text
            key={`text-${prize.id}`}
            x={pos.x}
            y={pos.y}
            textAnchor="middle"
            dominantBaseline="middle"
            transform={`rotate(${pos.rotation}, ${pos.x}, ${pos.y})`}
            fill="white"
            fontSize="11"
            fontWeight="bold"
            style={{ textShadow: "0 1px 3px rgba(0,0,0,0.5)" }}
          >
            {text}
          </text>
        );
      })}

      {/* Center circle */}
      <circle cx={center} cy={center} r={28} fill="url(#centerGrad)" stroke="#92400e" strokeWidth="3" />
      <text x={center} y={center} textAnchor="middle" dominantBaseline="middle" fill="#92400e" fontSize="20" fontWeight="bold">
        ★
      </text>

      {/* Dot markers on outer edge */}
      {prizes.map((_, i) => {
        const angle = (i * sliceAngle - 90) * (Math.PI / 180);
        const dotX = center + (radius + 6) * Math.cos(angle);
        const dotY = center + (radius + 6) * Math.sin(angle);
        return <circle key={`dot-${i}`} cx={dotX} cy={dotY} r="3" fill="#fbbf24" opacity="0.8" />;
      })}
    </svg>
  );
}

export function SpinWheelModal({
  isOpen,
  onClose,
  onSpin,
  customerName,
  invoiceTotal,
}: SpinWheelModalProps) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const utils = trpc.useUtils();
  const spinLock = useRef(false);
  const [error, setError] = useState("");
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState<SpinResult | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [pulsePointer, setPulsePointer] = useState(true);

  // Default prizes for display before spin
  const defaultPrizes: Prize[] = [
    { id: 1, name: "حظ أوفر", color: "#6b7280" },
    { id: 2, name: "نقاط إضافية", color: "#3b82f6" },
    { id: 3, name: "خصم", color: "#f59e0b" },
    { id: 4, name: "حظ أوفر", color: "#8b5cf6" },
    { id: 5, name: "هدية", color: "#10b981" },
    { id: 6, name: "نقاط", color: "#ef4444" },
  ];

  const displayPrizes = prizes.length > 0 ? prizes : defaultPrizes;

  // Pulse pointer animation
  useEffect(() => {
    if (spinning) setPulsePointer(false);
    else setPulsePointer(true);
  }, [spinning]);

  const handleSpin = useCallback(async () => {
    if (spinLock.current || spinning || error) return;
    spinLock.current = true;
    setSpinning(true);
    setShowResult(false);
    setShowConfetti(false);

    try {
      const spinResult = await onSpin();
      setResult(spinResult);
      if (spinResult.allPrizes.length > 0) {
        setPrizes(spinResult.allPrizes);
      }

      // Calculate target rotation to land on winning prize
      const prizeList = spinResult.allPrizes.length > 0 ? spinResult.allPrizes : displayPrizes;
      const prizeIndex = prizeList.findIndex(p => p.id === spinResult.prize.id);
      const sliceAngle = 360 / prizeList.length;
      // Target: the pointer is at top (12 o'clock), so we need to rotate the winning slice to top
      const targetAngle = 360 - (prizeIndex * sliceAngle + sliceAngle / 2);

      // Multiple full rotations + target + small random offset
      const fullRotations = 6 * 360 + Math.random() * 360;
      const finalRotation = rotation + fullRotations + targetAngle;
      setRotation(finalRotation);

      // Show result after animation
      setTimeout(() => {
        setSpinning(false);
        setShowResult(true);
        if (spinResult.prize.type !== "nothing") {
          setShowConfetti(true);
          // Stop confetti after a few seconds
          setTimeout(() => setShowConfetti(false), 4000);
        }
      }, 5000);
    } catch (err: any) {
      setResult(null);
      setError(err?.message || text("تعذر تأكيد نتيجة الدوران", "Could not confirm the spin result"));
      try {
        // Reconcile reads, not mutations. Invoice eligibility cannot be verified
        // by this modal, so a rejected invoice must not offer a stale retry.
        const [freshPrizes] = await Promise.all([
          utils.loyalty.wheel.prizes.fetch(),
          utils.sales.invalidate(),
          utils.inventory.invalidate(),
        ]);
        setPrizes(freshPrizes.map(prize => ({ id: prize.id, name: prize.nameAr, color: prize.color })));
      } catch {
        setError(`${err?.message || text("تعذر تأكيد نتيجة الدوران", "Could not confirm the spin result")} ${text("تعذر تحديث البيانات.", "Could not refresh the data.")}`);
      } finally {
        setSpinning(false);
      }
    }
  }, [spinning, error, rotation, displayPrizes, onSpin, utils, text]);

  useEffect(() => {
    if (!isOpen) {
      spinLock.current = false;
      setError("");
    }
  }, [isOpen]);

  const handleClose = () => {
    if (spinning) return;
    setResult(null);
    setShowResult(false);
    setShowConfetti(false);
    setRotation(0);
    setPrizes([]);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md"
        onClick={(e) => { if (e.target === e.currentTarget && !spinning) handleClose(); }}
      >
        {/* Confetti */}
        <Confetti show={showConfetti} />

        <motion.div
          initial={{ scale: 0.7, opacity: 0, y: 30 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.7, opacity: 0, y: 30 }}
          transition={{ type: "spring", damping: 20, stiffness: 300 }}
          className="relative bg-card rounded-lg p-6 max-w-[400px] w-full mx-4 shadow-lg border border-border"
          dir="rtl"
        >
          {/* Background decorative elements */}
          <div className="absolute inset-0 rounded-3xl overflow-hidden pointer-events-none">
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[200%] h-32 bg-gradient-to-b from-amber-500/5 to-transparent" />
            <div className="absolute -top-20 -right-20 w-40 h-40 bg-amber-500/5 rounded-full blur-3xl" />
            <div className="absolute -bottom-20 -left-20 w-40 h-40 bg-primary/5 rounded-full blur-3xl" />
          </div>

          {/* Close button */}
          {!spinning && (
            <button
              onClick={handleClose}
              className="absolute top-4 left-4 w-8 h-8 rounded-full bg-white/10 flex items-center justify-center hover:bg-white/20 transition-colors z-10"
            >
              <X className="w-4 h-4 text-white/70" />
            </button>
          )}

          {/* Header */}
          <div className="text-center mb-3 relative z-10">
            <motion.div
              animate={{ scale: [1, 1.05, 1] }}
              transition={{ duration: 2, repeat: Infinity }}
              className="inline-flex items-center gap-2 px-4 py-1.5 bg-gradient-to-r from-amber-500/20 to-orange-500/20 rounded-full mb-2 border border-amber-500/30"
            >
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span className="text-amber-300 text-xs font-bold tracking-wide">{uiCopy("عجلة الحظ")}</span>
              <Sparkles className="w-4 h-4 text-amber-400" />
            </motion.div>
            <h3 className="text-white text-lg font-bold">
              {customerName ? uiCopy`مبروك ${customerName}!` : uiCopy("مبروك! لديك فرصة")}
            </h3>
            <p className="text-white/50 text-xs mt-1">{uiCopy("فاتورة ")}<span className="text-amber-400 font-semibold">{invoiceTotal.toLocaleString("en-US")}</span>{uiCopy(" IQD تؤهلك لتدوير العجلة")}</p>
          </div>

          {/* Wheel Section */}
          <div className="relative flex items-center justify-center my-3">
            {/* Pointer */}
            <div className="absolute top-0 left-1/2 -translate-x-1/2 z-20">
              <motion.div
                animate={pulsePointer ? { y: [0, 4, 0] } : {}}
                transition={{ duration: 1, repeat: Infinity }}
              >
                <div className="relative">
                  <div className="w-0 h-0 border-l-[12px] border-l-transparent border-r-[12px] border-r-transparent border-t-[24px] border-t-amber-400 drop-shadow-[0_2px_8px_rgba(245,158,11,0.6)]" />
                  <div className="absolute top-0 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[12px] border-t-amber-200 opacity-50" />
                </div>
              </motion.div>
            </div>

            {/* Wheel container with rotation */}
            <div
              className="relative"
              style={{
                transform: `rotate(${rotation}deg)`,
                transition: spinning ? "transform 5s cubic-bezier(0.15, 0.6, 0.1, 1)" : "none",
              }}
            >
              <WheelSVG prizes={displayPrizes} size={300} />
            </div>

            {/* Outer glow ring */}
            {spinning && (
              <motion.div
                animate={{ opacity: [0.3, 0.7, 0.3] }}
                transition={{ duration: 0.5, repeat: Infinity }}
                className="absolute inset-0 rounded-full pointer-events-none"
                style={{ boxShadow: "0 0 40px 10px rgba(245,158,11,0.2)" }}
              />
            )}
          </div>

          {/* Action Area */}
          <div className="relative z-10 mt-2">
            {error && <div role="alert" className="mb-3 rounded-lg border border-destructive p-3 text-destructive">
              <p dir="auto">{error}</p>
              <p>{text("لم تُؤكد أي جائزة. أغلق النافذة وتحقق من الفاتورة والمخزون قبل محاولة جديدة. لن يُعاد إرسال الدوران تلقائياً.", "No prize was confirmed. Close this window and verify the invoice and stock before a new attempt. The spin will not be resent automatically.")}</p>
            </div>}
            {!showResult ? (
              <motion.div whileTap={{ scale: 0.97 }}>
                <Button
                  onClick={handleSpin}
                  disabled={spinning || !!error}
                  aria-busy={spinning}
                  className="w-full h-14 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-500 hover:from-amber-600 hover:via-orange-600 hover:to-amber-600 text-white font-bold text-lg rounded-2xl shadow-[0_4px_20px_rgba(245,158,11,0.4)] disabled:opacity-50 disabled:shadow-none transition-all border border-amber-400/30"
                >
                  {spinning ? (
                    <motion.span
                      animate={{ opacity: [1, 0.5, 1] }}
                      transition={{ duration: 1, repeat: Infinity }}
                      className="flex items-center gap-2"
                    >
                      <RotatingIcon />{uiCopy("جاري التدوير...")}</motion.span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <Gift className="w-5 h-5" />{uiCopy("دوّر العجلة!")}</span>
                  )}
                </Button>
              </motion.div>
            ) : (
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ type: "spring", damping: 15 }}
                className="text-center space-y-3"
              >
                {result?.prize.type !== "nothing" ? (
                  <>
                    <motion.div
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ type: "spring", delay: 0.1 }}
                      className="flex items-center justify-center gap-2"
                    >
                      <PartyPopper className="w-6 h-6 text-amber-400" />
                      <span className="text-white text-xl font-bold">{uiCopy("مبروك!")}</span>
                      <PartyPopper className="w-6 h-6 text-amber-400" />
                    </motion.div>
                    <motion.div
                      initial={{ opacity: 0, scale: 0.8 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ delay: 0.2 }}
                      className="bg-gradient-to-br from-amber-500/20 to-orange-500/10 rounded-2xl p-5 border border-amber-500/30 shadow-inner"
                    >
                      <Trophy className="w-8 h-8 text-amber-400 mx-auto mb-2" />
                      <p className="text-amber-300 text-sm font-medium mb-1">{uiCopy("ربحت")}</p>
                      <p className="text-white text-2xl font-bold">{result?.prize.name}</p>
                      {result?.prize.value && (
                        <p className="text-white/60 text-sm mt-2 bg-white/5 rounded-lg px-3 py-1 inline-block">
                          {result.prize.type === "bonus_points" ? uiCopy`${result.prize.value} نقطة` :
                           result.prize.type === "discount_next" ? uiCopy`خصم ${result.prize.value}%` :
                           result.prize.type === "discount_fixed" ? uiCopy`خصم ${parseInt(result.prize.value).toLocaleString("en-US")} IQD` :
                           result.prize.value}
                        </p>
                      )}
                    </motion.div>
                  </>
                ) : (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="py-2"
                  >
                    <div className="text-4xl mb-2">🍀</div>
                    <p className="text-white/80 text-lg font-medium">{uiCopy("حظ أوفر!")}</p>
                    <p className="text-white/40 text-sm mt-1">{uiCopy("جرّب حظك المرة القادمة")}</p>
                  </motion.div>
                )}
                <Button
                  onClick={handleClose}
                  variant="outline"
                  className="w-full mt-3 border-white/20 text-white hover:bg-white/10 rounded-xl h-11"
                >{uiCopy("إغلاق")}</Button>
              </motion.div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

// Small rotating icon for loading state
function RotatingIcon() {
  return (
    <motion.div animate={{ rotate: 360 }} transition={{ duration: 1, repeat: Infinity, ease: "linear" }}>
      <Star className="w-5 h-5" />
    </motion.div>
  );
}
