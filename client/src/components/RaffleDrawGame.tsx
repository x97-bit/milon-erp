/**
 * RaffleDrawGame - Fun lottery-style animation for drawing raffle winners
 * Shows shuffling names/cards and reveals the winner with celebration effects
 */

import { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Trophy, Sparkles, X, Play, PartyPopper } from "lucide-react";
import { Button } from "@/components/ui/button";

interface RaffleDrawGameProps {
  isOpen: boolean;
  onClose: () => void;
  onDraw: () => Promise<{ winnerName: string; winnerPhone: string; prize: string }>;
  raffleTitle: string;
  participantCount: number;
}

// Confetti particle
function Confetti() {
  const particles = Array.from({ length: 60 }, (_, i) => ({
    id: i,
    x: Math.random() * 100,
    delay: Math.random() * 0.5,
    duration: 1.5 + Math.random() * 2,
    color: ["#FFD700", "#FF6B6B", "#4ECDC4", "#A855F7", "#F97316", "#22C55E", "#3B82F6"][Math.floor(Math.random() * 7)],
    size: 4 + Math.random() * 8,
    rotation: Math.random() * 360,
  }));

  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden z-50">
      {particles.map((p) => (
        <motion.div
          key={p.id}
          initial={{ y: -20, x: `${p.x}%`, opacity: 1, rotate: 0 }}
          animate={{ y: "120%", opacity: [1, 1, 0], rotate: p.rotation + 360 }}
          transition={{ duration: p.duration, delay: p.delay, ease: "easeOut" }}
          className="absolute"
          style={{ left: `${p.x}%` }}
        >
          <div
            style={{
              width: p.size,
              height: p.size * 0.6,
              backgroundColor: p.color,
              borderRadius: "2px",
            }}
          />
        </motion.div>
      ))}
    </div>
  );
}

// Slot machine style name shuffler
function NameSlot({ names, isSpinning, winner }: { names: string[]; isSpinning: boolean; winner: string | null }) {
  const [displayIndex, setDisplayIndex] = useState(0);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (isSpinning && names.length > 0) {
      let speed = 50;
      let currentIndex = 0;
      
      const spin = () => {
        currentIndex = (currentIndex + 1) % names.length;
        setDisplayIndex(currentIndex);
        
        intervalRef.current = setTimeout(spin, speed);
        // Gradually slow down after 2 seconds
        if (speed < 300) speed += 2;
      };
      
      intervalRef.current = setTimeout(spin, speed);
      
      return () => {
        if (intervalRef.current) clearTimeout(intervalRef.current);
      };
    }
  }, [isSpinning, names]);

  const displayName = winner || (names.length > 0 ? names[displayIndex % names.length] : "...");

  return (
    <div className="relative overflow-hidden rounded-lg bg-card border-2 border-amber-500/30 p-6 min-h-[100px] flex items-center justify-center">
      {/* Glow effect */}
      <div className="absolute inset-0 bg-gradient-to-b from-amber-500/5 via-transparent to-amber-500/5" />
      
      {/* Slot lines */}
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-amber-500/50 to-transparent" />
      <div className="absolute bottom-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-amber-500/50 to-transparent" />
      
      <AnimatePresence mode="wait">
        <motion.div
          key={displayName}
          initial={{ y: isSpinning ? 30 : 0, opacity: isSpinning ? 0.5 : 1 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -30, opacity: 0 }}
          transition={{ duration: isSpinning ? 0.05 : 0.3 }}
          className={`text-center ${winner ? "text-amber-300" : "text-white/80"}`}
        >
          <p className={`font-bold ${winner ? "text-3xl" : "text-2xl"} ${isSpinning ? "blur-[0.5px]" : ""}`}>
            {displayName}
          </p>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

export function RaffleDrawGame({
  isOpen,
  onClose,
  onDraw,
  raffleTitle,
  participantCount,
}: RaffleDrawGameProps) {
  const [phase, setPhase] = useState<"ready" | "spinning" | "slowing" | "winner">("ready");
  const [winner, setWinner] = useState<{ winnerName: string; winnerPhone: string; prize: string } | null>(null);
  const [showConfetti, setShowConfetti] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Generate fake names for the slot animation
  const fakeNames = useRef(
    Array.from({ length: 20 }, (_, i) => {
      const names = ["أحمد", "محمد", "علي", "حسن", "حسين", "عمر", "خالد", "سعد", "يوسف", "إبراهيم", "فاطمة", "زينب", "مريم", "نور", "سارة", "هدى", "رقية", "آمنة", "ليلى", "دعاء"];
      return names[i % names.length];
    })
  ).current;

  const handleDraw = useCallback(async () => {
    setPhase("spinning");
    setError(null);
    
    try {
      // Start the draw on server
      const result = await onDraw();
      
      // Let it spin for dramatic effect (2.5 seconds)
      await new Promise(resolve => setTimeout(resolve, 2500));
      
      // Slow down phase
      setPhase("slowing");
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      // Reveal winner
      setWinner(result);
      setPhase("winner");
      setShowConfetti(true);
      
      // Stop confetti after 4 seconds
      setTimeout(() => setShowConfetti(false), 4000);
    } catch (err: any) {
      setError(err?.message || "حدث خطأ أثناء السحب");
      setPhase("ready");
    }
  }, [onDraw]);

  const handleClose = () => {
    setPhase("ready");
    setWinner(null);
    setShowConfetti(false);
    setError(null);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 backdrop-blur-md"
        onClick={(e) => { if (e.target === e.currentTarget && phase !== "spinning") handleClose(); }}
      >
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.8, opacity: 0 }}
          transition={{ type: "spring", damping: 20, stiffness: 300 }}
          className="relative bg-card rounded-lg p-8 max-w-[500px] w-full mx-4 shadow-lg border border-border overflow-hidden"
          dir="rtl"
        >
          {/* Confetti */}
          {showConfetti && <Confetti />}

          {/* Background decoration */}
          <div className="absolute inset-0 opacity-10">
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[300px] h-[300px] bg-amber-500 rounded-full blur-[100px]" />
          </div>

          {/* Close button */}
          {phase !== "spinning" && (
            <button
              onClick={handleClose}
              className="absolute top-4 left-4 w-8 h-8 rounded-full bg-white/10 flex items-center justify-center hover:bg-white/20 transition-colors z-50"
            >
              <X className="w-4 h-4 text-white/70" />
            </button>
          )}

          {/* Header */}
          <div className="text-center mb-6 relative z-10">
            <motion.div
              animate={phase === "spinning" ? { rotate: [0, 10, -10, 0] } : {}}
              transition={{ duration: 0.5, repeat: phase === "spinning" ? Infinity : 0 }}
              className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-gradient-to-br from-amber-500/30 to-orange-500/30 border border-amber-500/40 mb-4"
            >
              {phase === "winner" ? (
                <Trophy className="w-8 h-8 text-amber-400" />
              ) : (
                <Sparkles className="w-8 h-8 text-amber-400" />
              )}
            </motion.div>
            <h2 className="text-white text-xl font-bold">{raffleTitle}</h2>
            <p className="text-white/50 text-sm mt-1">
              {participantCount} مشارك مؤهل
            </p>
          </div>

          {/* Slot Machine */}
          <div className="relative z-10 mb-6">
            <NameSlot
              names={fakeNames}
              isSpinning={phase === "spinning" || phase === "slowing"}
              winner={phase === "winner" ? winner?.winnerName || null : null}
            />
          </div>

          {/* Winner details */}
          {phase === "winner" && winner && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 }}
              className="relative z-10 mb-6"
            >
              <div className="bg-gradient-to-r from-amber-500/10 to-orange-500/10 border border-amber-500/20 rounded-xl p-4 text-center">
                <div className="flex items-center justify-center gap-2 mb-2">
                  <PartyPopper className="w-5 h-5 text-amber-400" />
                  <span className="text-amber-300 font-bold text-lg">مبروك!</span>
                  <PartyPopper className="w-5 h-5 text-amber-400" />
                </div>
                <p className="text-white text-lg font-bold mb-1">{winner.winnerName}</p>
                <p className="text-white/50 text-sm">{winner.winnerPhone}</p>
                {winner.prize && (
                  <div className="mt-3 bg-white/5 rounded-lg p-2">
                    <p className="text-white/60 text-xs">الجائزة</p>
                    <p className="text-amber-300 font-medium">{winner.prize}</p>
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* Error */}
          {error && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="relative z-10 mb-4 bg-red-500/10 border border-red-500/20 rounded-xl p-3 text-center"
            >
              <p className="text-red-300 text-sm">{error}</p>
            </motion.div>
          )}

          {/* Action buttons */}
          <div className="relative z-10 flex gap-3">
            {phase === "ready" && (
              <Button
                onClick={handleDraw}
                className="flex-1 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white font-bold h-12 rounded-xl text-lg shadow-lg shadow-amber-500/20"
              >
                <Play className="w-5 h-5 ml-2" />
                ابدأ السحب!
              </Button>
            )}
            
            {phase === "spinning" && (
              <div className="flex-1 flex items-center justify-center h-12">
                <motion.div
                  animate={{ scale: [1, 1.1, 1] }}
                  transition={{ duration: 0.8, repeat: Infinity }}
                  className="text-amber-300 font-bold text-lg"
                >
                  جاري السحب...
                </motion.div>
              </div>
            )}

            {phase === "slowing" && (
              <div className="flex-1 flex items-center justify-center h-12">
                <motion.div
                  animate={{ opacity: [1, 0.5, 1] }}
                  transition={{ duration: 0.5, repeat: Infinity }}
                  className="text-amber-300 font-bold text-lg"
                >
                  والفائز هو...
                </motion.div>
              </div>
            )}

            {phase === "winner" && (
              <Button
                onClick={handleClose}
                variant="outline"
                className="flex-1 border-white/20 text-white hover:bg-white/10 h-12 rounded-xl"
              >
                إغلاق
              </Button>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
