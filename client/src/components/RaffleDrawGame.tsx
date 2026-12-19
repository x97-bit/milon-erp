/** Raffle presentation: the winner is returned exclusively by onDraw. */
import { Spinner } from "@/components/ui/spinner";
import { useState, useCallback, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Trophy, Sparkles, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

interface RaffleDrawGameProps {
  isOpen: boolean;
  onClose: () => void;
  onDraw: () => Promise<{ winnerName: string; winnerPhone: string; prize: string }>;
  raffleTitle: string;
  participantCount: number;
}

export function RaffleDrawGame({ isOpen, onClose, onDraw, raffleTitle, participantCount }: RaffleDrawGameProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  const reducedMotion = useReducedMotion();
  const [phase, setPhase] = useState<"ready" | "spinning" | "slowing" | "winner">("ready");
  const [winner, setWinner] = useState<{ winnerName: string; winnerPhone: string; prize: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const busy = phase === "spinning" || phase === "slowing";

  const handleDraw = useCallback(async () => {
    if (busy) return;
    setPhase("spinning");
    setError(null);
    try {
      const result = await onDraw();
      // Preserve the existing reveal timing; animation never chooses a winner.
      await new Promise(resolve => setTimeout(resolve, 2500));
      setPhase("slowing");
      await new Promise(resolve => setTimeout(resolve, 1000));
      setWinner(result);
      setPhase("winner");
    } catch (err: any) {
      setError(err?.message || text("حدث خطأ أثناء السحب", "The draw could not be completed"));
      setPhase("ready");
    }
  }, [onDraw, busy, text]);

  const handleClose = () => {
    if (busy) return;
    setPhase("ready");
    setWinner(null);
    setError(null);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) handleClose(); }}>
      <DialogContent
        data-milon-page="Loyalty"
        dir={isRtl ? "rtl" : "ltr"}
        className="max-w-[500px] bg-[var(--milon-surface)] text-[var(--milon-ink)]"
        showCloseButton={!busy}
        onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
        onInteractOutside={(event) => { if (busy) event.preventDefault(); }}
        onOpenAutoFocus={() => { openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
        onCloseAutoFocus={(event) => { if (openerRef.current?.isConnected) { event.preventDefault(); openerRef.current.focus(); } }}
      >
        <DialogHeader>
          <div className="flex items-center gap-3 pe-8">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)]" aria-hidden="true">
              {phase === "winner" ? <Trophy className="h-6 w-6 text-[var(--milon-success)]" /> : <Sparkles className="h-6 w-6 text-[var(--milon-muted)]" />}
            </span>
            <DialogTitle className="break-words leading-relaxed" dir="auto">{raffleTitle}</DialogTitle>
          </div>
          <DialogDescription>
            {text("إجمالي العملاء", "Total customers")}: <bdi>{participantCount}</bdi>. {text("يحدد الخادم أهلية المشاركة والفائز.", "The server determines eligibility and the winner.")}
          </DialogDescription>
        </DialogHeader>

        <div className="milon-v8-dialog-body space-y-4" aria-busy={busy}>
          <div className="milon-v8-state rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] p-6 text-center" role="status" aria-live="polite" aria-atomic="true">
            {busy ? <>
              <Spinner className="mx-auto mb-3 h-6 w-6" aria-hidden="true" />
              <p className="text-lg font-bold">{phase === "spinning" ? text("جارٍ السحب…", "Drawing…") : text("جارٍ عرض نتيجة السحب…", "Revealing the draw result…")}</p>
              <p className="mt-2 text-sm text-[var(--milon-muted)]">{text("هذا مؤشر انتظار، وليس عرضاً لأسماء المشاركين.", "This is a waiting indicator, not a list of participants.")}</p>
            </> : phase === "winner" && winner ? <p className="break-words text-2xl font-bold text-[var(--milon-success)]" dir="auto">{winner.winnerName}</p> : <p className="text-[var(--milon-muted)]">{text("جاهز لبدء السحب", "Ready to draw")}</p>}
          </div>

          {phase === "winner" && winner && (
            <motion.div initial={reducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} className="milon-v8-status--success rounded-xl border border-[var(--milon-line)] p-4 text-center">
              <p className="font-bold text-[var(--milon-success)]">{text("تم تحديد الفائز", "Winner confirmed")}</p>
              <p className="mt-2 text-[var(--milon-muted)]"><bdi>{winner.winnerPhone}</bdi></p>
              {winner.prize && <div className="mt-3 border-t border-[var(--milon-line)] pt-3"><p className="text-sm text-[var(--milon-muted)]">{text("الجائزة", "Prize")}</p><p className="mt-1 break-words font-medium" dir="auto">{winner.prize}</p></div>}
            </motion.div>
          )}
          {error && <div role="alert" className="milon-v8-status--danger rounded-xl border border-[var(--milon-danger)] p-3 text-[var(--milon-danger)]"><p className="break-words" dir="auto">{error}</p></div>}
        </div>

        <DialogFooter className="milon-v8-dialog-footer">
          {phase === "ready" && <Button onClick={handleDraw} className="counter-action-primary min-h-12 w-full gap-2"><Play className="h-5 w-5" aria-hidden="true" />{text("ابدأ السحب", "Start draw")}</Button>}
          {busy && <Button disabled className="counter-action-primary min-h-12 w-full">{text("جارٍ السحب…", "Drawing…")}</Button>}
          {phase === "winner" && <Button onClick={handleClose} variant="outline" className="counter-action-secondary min-h-12 w-full">{text("إغلاق", "Close")}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
