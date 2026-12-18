import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * PostSaleNotification - Shows after a successful sale what the customer is eligible for
 * Displays: spin wheel eligibility, raffle entry, discount availability
 */

import { motion, AnimatePresence } from "framer-motion";
import { Gift, Ticket, Percent, Star, X, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PostSaleNotificationProps {
  isOpen: boolean;
  onClose: () => void;
  customerName: string;
  invoiceNumber: string;
  loyaltyPointsEarned: number;
  spinEligible: boolean;
  discountEligible: boolean;
  discountPoints: number;
  activeRaffleTitle: string | null;
  customerTotalPoints: number;
  onSpinWheel: () => void;
}

export function PostSaleNotification({
  isOpen,
  onClose,
  customerName,
  invoiceNumber,
  loyaltyPointsEarned,
  spinEligible,
  discountEligible,
  discountPoints,
  activeRaffleTitle,
  customerTotalPoints,
  onSpinWheel,
}: PostSaleNotificationProps) {
  const uiCopy = useDisplayCopy();
  if (!isOpen) return null;

  const hasAnyEligibility = spinEligible || discountEligible || activeRaffleTitle;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 backdrop-blur-sm"
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        <motion.div
          initial={{ scale: 0.85, opacity: 0, y: 20 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.85, opacity: 0, y: 20 }}
          transition={{ type: "spring", damping: 20, stiffness: 300 }}
          className="relative bg-card rounded-lg p-6 max-w-[420px] w-full mx-4 shadow-lg border border-border"
          dir="rtl"
        >
          {/* Close button */}
          <button type="button" aria-label={uiCopy("إغلاق")}
            onClick={onClose}
            className="absolute top-4 left-4 w-8 h-8 rounded-full bg-muted flex items-center justify-center hover:bg-accent transition-colors"
          >
            <X className="w-4 h-4 text-muted-foreground" />
          </button>

          {/* Header */}
          <div className="text-center mb-5">
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", delay: 0.1 }}
              className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-gradient-to-br from-green-500/20 to-emerald-500/20 border border-green-500/30 mb-3"
            >
              <Star className="w-7 h-7 text-green-400" />
            </motion.div>
            <h3 className="text-white text-lg font-bold">{uiCopy("تم البيع بنجاح!")}</h3>
            <p className="text-white/50 text-sm mt-1">{uiCopy("الفاتورة: ")}<span className="text-white/70 font-mono">{invoiceNumber}</span>
            </p>
            {customerName && (
              <p className="text-white/60 text-sm mt-0.5">{uiCopy("العميل: ")}<span className="text-white/80 font-medium">{customerName}</span>
              </p>
            )}
          </div>

          {/* Points earned */}
          {loyaltyPointsEarned > 0 && (
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.15 }}
              className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 mb-4 flex items-center gap-3"
            >
              <div className="w-10 h-10 rounded-full bg-amber-500/20 flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <p className="text-amber-300 text-sm font-medium">
                  +{loyaltyPointsEarned}{uiCopy(" نقطة مكتسبة")}</p>
                <p className="text-white/40 text-xs">{uiCopy("الرصيد الحالي: ")}{customerTotalPoints}{uiCopy(" نقطة")}</p>
              </div>
            </motion.div>
          )}

          {/* Eligibility Cards */}
          {hasAnyEligibility && (
            <div className="space-y-3 mb-4">
              <p className="text-white/60 text-xs font-medium uppercase tracking-wide">{uiCopy("العميل يستحق:")}</p>

              {/* Spin Wheel */}
              {spinEligible && (
                <motion.div
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.2 }}
                  className="bg-gradient-to-l from-emerald-500/10 to-teal-500/10 border border-primary/20 rounded-xl p-3 flex items-center gap-3"
                >
                  <div className="w-10 h-10 rounded-full bg-primary/50/20 flex items-center justify-center shrink-0">
                    <Gift className="w-5 h-5 text-teal-400" />
                  </div>
                  <div className="flex-1">
                    <p className="text-teal-300 text-sm font-bold">{uiCopy("تدوير عجلة الحظ! 🎡")}</p>
                    <p className="text-white/40 text-xs">{uiCopy("فرصة للفوز بجائزة")}</p>
                  </div>
                  <Button
                    onClick={() => {
                      onClose();
                      onSpinWheel();
                    }}
                    size="sm"
                    className="bg-teal-600 hover:bg-teal-700 text-white text-xs px-3 h-8 rounded-lg"
                  >{uiCopy("دوّر!")}</Button>
                </motion.div>
              )}

              {/* Active Raffle */}
              {activeRaffleTitle && (
                <motion.div
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.3 }}
                  className="bg-gradient-to-l from-amber-500/10 to-yellow-500/10 border border-amber-500/20 rounded-xl p-3 flex items-center gap-3"
                >
                  <div className="w-10 h-10 rounded-full bg-primary/20 flex items-center justify-center shrink-0">
                    <Ticket className="w-5 h-5 text-primary" />
                  </div>
                  <div className="flex-1">
                    <p className="text-emerald-300 text-sm font-bold">{uiCopy("مؤهل للسحب! 🎟️")}</p>
                    <p className="text-white/40 text-xs">{uiCopy("سحب: ")}{activeRaffleTitle}
                    </p>
                  </div>
                  <div className="bg-primary/20 rounded-lg px-2 py-1">
                    <span className="text-emerald-300 text-xs font-medium">{uiCopy("مسجّل")}</span>
                  </div>
                </motion.div>
              )}

              {/* Discount Available */}
              {discountEligible && (
                <motion.div
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.4 }}
                  className="bg-gradient-to-l from-green-500/10 to-emerald-500/10 border border-green-500/20 rounded-xl p-3 flex items-center gap-3"
                >
                  <div className="w-10 h-10 rounded-full bg-green-500/20 flex items-center justify-center shrink-0">
                    <Percent className="w-5 h-5 text-green-400" />
                  </div>
                  <div className="flex-1">
                    <p className="text-green-300 text-sm font-bold">{uiCopy("يستحق خصم! 💰")}</p>
                    <p className="text-white/40 text-xs">{uiCopy("لديه ")}{discountPoints}{uiCopy(" نقطة يمكن استبدالها بخصم")}</p>
                  </div>
                  <div className="bg-green-500/20 rounded-lg px-2 py-1">
                    <span className="text-green-300 text-xs font-medium">{uiCopy("متاح")}</span>
                  </div>
                </motion.div>
              )}
            </div>
          )}

          {/* No eligibility message */}
          {!hasAnyEligibility && loyaltyPointsEarned === 0 && (
            <div className="text-center py-3">
              <p className="text-white/40 text-sm">{uiCopy("لا توجد مكافآت متاحة حالياً")}</p>
              <p className="text-white/30 text-xs mt-1">{uiCopy("أضف رقم هاتف العميل لتفعيل نظام الولاء")}</p>
            </div>
          )}

          {/* Close button */}
          <Button
            onClick={onClose}
            variant="outline"
            className="w-full border-white/20 text-white hover:bg-white/10 rounded-xl h-10 mt-2"
          >{uiCopy("حسناً")}</Button>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
