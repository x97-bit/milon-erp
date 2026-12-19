import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Animated SVG illustrations for landing page feature cards
 * Each animation represents a specific feature visually
 */

import { motion } from "framer-motion";

/* ═══════════ SALES ANIMATION ═══════════ */
export function SalesAnimation() {
  const uiCopy = useDisplayCopy();
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      {/* Invoice stack */}
      <motion.div
        className="absolute"
        animate={{ y: [0, -4, 0] }}
        transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
      >
        <svg width="160" height="160" viewBox="0 0 160 160" fill="none">
          {/* Back invoice */}
          <motion.rect
            x="42" y="20" width="76" height="100" rx="8"
            fill="white" stroke="#0f3d2c20" strokeWidth="1.5"
            initial={{ opacity: 0.5 }}
            animate={{ opacity: [0.5, 0.7, 0.5] }}
            transition={{ duration: 2, repeat: Infinity }}
          />
          {/* Front invoice */}
          <rect x="35" y="28" width="76" height="100" rx="8" fill="white" stroke="#0f3d2c30" strokeWidth="1.5" />
          {/* Lines */}
          <rect x="48" y="45" width="40" height="4" rx="2" fill="#0f3d2c" opacity="0.15" />
          <rect x="48" y="57" width="50" height="3" rx="1.5" fill="#0f3d2c" opacity="0.08" />
          <rect x="48" y="66" width="45" height="3" rx="1.5" fill="#0f3d2c" opacity="0.08" />
          <rect x="48" y="75" width="35" height="3" rx="1.5" fill="#0f3d2c" opacity="0.08" />
          {/* Divider */}
          <line x1="48" y1="88" x2="98" y2="88" stroke="#0f3d2c" strokeOpacity="0.1" strokeWidth="1" />
          {/* Total */}
          <rect x="48" y="95" width="30" height="5" rx="2.5" fill="#0f3d2c" opacity="0.7" />
          <rect x="75" y="95" width="20" height="5" rx="2.5" fill="#0f3d2c" opacity="0.3" />
          {/* Checkmark */}
          <motion.circle
            cx="100" cy="40" r="12"
            fill="#0f3d2c" opacity="0.9"
            initial={{ scale: 0 }}
            animate={{ scale: [0, 1.1, 1] }}
            transition={{ duration: 0.6, delay: 0.5, repeat: Infinity, repeatDelay: 4 }}
          />
          <motion.path
            d="M95 40 L99 44 L106 37"
            stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            fill="none"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: [0, 1] }}
            transition={{ duration: 0.4, delay: 0.8, repeat: Infinity, repeatDelay: 4 }}
          />
        </svg>
      </motion.div>
      {/* Floating coins */}
      <motion.div
        className="absolute top-4 right-4"
        animate={{ y: [0, -6, 0], rotate: [0, 10, 0] }}
        transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut", delay: 0.3 }}
      >
        <div className="w-6 h-6 rounded-full bg-[#0f3d2c]/10 flex items-center justify-center text-[0.75rem] font-bold text-[#0f3d2c]/60">$</div>
      </motion.div>
      <motion.div
        className="absolute bottom-8 left-6"
        animate={{ y: [0, -5, 0], rotate: [0, -8, 0] }}
        transition={{ duration: 2, repeat: Infinity, ease: "easeInOut", delay: 0.8 }}
      >
        <div className="w-5 h-5 rounded-full bg-[#0f3d2c]/10 flex items-center justify-center text-[0.75rem] font-bold text-[#0f3d2c]/60">{uiCopy("د")}</div>
      </motion.div>
    </div>
  );
}

/* ═══════════ INVENTORY ANIMATION ═══════════ */
export function InventoryAnimation() {
  const uiCopy = useDisplayCopy();
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg width="160" height="160" viewBox="0 0 160 160" fill="none">
        {/* Phone outline */}
        <motion.rect
          x="50" y="25" width="60" height="110" rx="12"
          fill="white" stroke="#0f3d2c30" strokeWidth="2"
          animate={{ y: [25, 22, 25] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        />
        {/* Screen */}
        <motion.rect
          x="55" y="38" width="50" height="82" rx="4"
          fill="#f0f0ed"
          animate={{ y: [38, 35, 38] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        />
        {/* Notch */}
        <motion.rect
          x="70" y="28" width="20" height="5" rx="2.5"
          fill="#0f3d2c20"
          animate={{ y: [28, 25, 28] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        />
        {/* IMEI barcode lines */}
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => (
          <motion.rect
            key={i}
            x={60 + i * 3.5}
            y="85"
            width={i % 3 === 0 ? 2.5 : 1.5}
            height={i % 2 === 0 ? 20 : 16}
            fill="#0f3d2c"
            opacity={0.6}
            initial={{ scaleY: 0 }}
            animate={{ scaleY: [0, 1] }}
            transition={{ duration: 0.3, delay: i * 0.08, repeat: Infinity, repeatDelay: 4 }}
          />
        ))}
        {/* Scan line */}
        <motion.rect
          x="55" y="80" width="50" height="2" rx="1"
          fill="#0f3d2c" opacity="0.6"
          animate={{ y: [80, 110, 80] }}
          transition={{ duration: 2, repeat: Infinity, ease: "easeInOut", delay: 1.5 }}
        />
      </svg>
      {/* Status badge */}
      <motion.div
        className="absolute top-6 left-4 px-2 py-1 rounded-full bg-[#0f3d2c]/10 text-[0.75rem] font-semibold text-[#0f3d2c]/70"
        animate={{ opacity: [0, 1, 1, 0], x: [10, 0, 0, -10] }}
        transition={{ duration: 3, repeat: Infinity, repeatDelay: 1 }}
      >{uiCopy("متوفر")}</motion.div>
    </div>
  );
}

/* ═══════════ SUPPLIERS ANIMATION ═══════════ */
export function SuppliersAnimation() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg width="160" height="160" viewBox="0 0 160 160" fill="none">
        {/* Handshake / connection */}
        <motion.circle
          cx="55" cy="70" r="20"
          fill="#f0f0ed" stroke="#0f3d2c30" strokeWidth="1.5"
          animate={{ x: [0, 3, 0] }}
          transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.circle
          cx="105" cy="70" r="20"
          fill="#f0f0ed" stroke="#0f3d2c30" strokeWidth="1.5"
          animate={{ x: [0, -3, 0] }}
          transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
        />
        {/* Person icons */}
        <motion.g animate={{ x: [0, 3, 0] }} transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}>
          <circle cx="55" cy="63" r="6" fill="#0f3d2c" opacity="0.3" />
          <path d="M45 82 Q55 76 65 82" stroke="#0f3d2c" strokeWidth="2" opacity="0.3" fill="none" />
        </motion.g>
        <motion.g animate={{ x: [0, -3, 0] }} transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}>
          <circle cx="105" cy="63" r="6" fill="#0f3d2c" opacity="0.5" />
          <path d="M95 82 Q105 76 115 82" stroke="#0f3d2c" strokeWidth="2" opacity="0.5" fill="none" />
        </motion.g>
        {/* Connection line */}
        <motion.line
          x1="75" y1="70" x2="85" y2="70"
          stroke="#0f3d2c" strokeWidth="2" strokeDasharray="4 2"
          animate={{ strokeDashoffset: [0, -12] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }}
        />
        {/* Money flow */}
        <motion.g
          animate={{ x: [0, 30, 30], opacity: [1, 1, 0] }}
          transition={{ duration: 2, repeat: Infinity, repeatDelay: 1 }}
        >
          <rect x="60" y="95" width="18" height="10" rx="3" fill="#0f3d2c" opacity="0.15" />
          <text x="64" y="103" fontSize="7" fill="#0f3d2c" opacity="0.6" fontWeight="bold">USD</text>
        </motion.g>
        <motion.g
          animate={{ x: [0, -30, -30], opacity: [1, 1, 0] }}
          transition={{ duration: 2, repeat: Infinity, repeatDelay: 1, delay: 1 }}
        >
          <rect x="82" y="95" width="18" height="10" rx="3" fill="#0f3d2c" opacity="0.15" />
          <text x="84" y="103" fontSize="7" fill="#0f3d2c" opacity="0.6" fontWeight="bold">IQD</text>
        </motion.g>
      </svg>
    </div>
  );
}

/* ═══════════ MAINTENANCE ANIMATION ═══════════ */
export function MaintenanceAnimation() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg width="160" height="160" viewBox="0 0 160 160" fill="none">
        {/* Wrench */}
        <motion.g
          animate={{ rotate: [0, -15, 0, 15, 0] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
          style={{ transformOrigin: "80px 80px" }}
        >
          <path
            d="M70 55 L60 45 Q55 40 50 45 L45 50 Q40 55 45 60 L55 70 L70 55Z"
            fill="#0f3d2c" opacity="0.2"
          />
          <rect x="68" y="68" width="6" height="35" rx="3" fill="#0f3d2c" opacity="0.3" transform="rotate(-45 71 85)" />
        </motion.g>
        {/* Gear */}
        <motion.g
          animate={{ rotate: [0, 360] }}
          transition={{ duration: 8, repeat: Infinity, ease: "linear" }}
          style={{ transformOrigin: "105px 50px" }}
        >
          <circle cx="105" cy="50" r="12" fill="none" stroke="#0f3d2c" strokeWidth="3" opacity="0.3" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
            <rect
              key={angle}
              x="103" y="35" width="4" height="8" rx="2"
              fill="#0f3d2c" opacity="0.3"
              transform={`rotate(${angle} 105 50)`}
            />
          ))}
          <circle cx="105" cy="50" r="4" fill="#0f3d2c" opacity="0.2" />
        </motion.g>
        {/* Phone being repaired */}
        <motion.rect
          x="75" y="75" width="30" height="50" rx="6"
          fill="white" stroke="#0f3d2c30" strokeWidth="1.5"
          animate={{ y: [75, 72, 75] }}
          transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
        />
        {/* Crack on screen */}
        <motion.path
          d="M85 85 L92 95 L88 100 L95 110"
          stroke="#ffffff" strokeWidth="1" opacity="0.4"
          fill="none"
          animate={{ opacity: [0.4, 0.1, 0.4] }}
          transition={{ duration: 2, repeat: Infinity }}
        />
        {/* Sparkle (repair done) */}
        <motion.g
          animate={{ opacity: [0, 1, 0], scale: [0.5, 1, 0.5] }}
          transition={{ duration: 2, repeat: Infinity, repeatDelay: 2 }}
          style={{ transformOrigin: "110px 90px" }}
        >
          <path d="M110 85 L111 89 L115 90 L111 91 L110 95 L109 91 L105 90 L109 89 Z" fill="#0f3d2c" opacity="0.6" />
        </motion.g>
      </svg>
    </div>
  );
}

/* ═══════════ REPORTS ANIMATION ═══════════ */
export function ReportsAnimation() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg width="140" height="140" viewBox="0 0 140 140" fill="none">
        {/* Chart background */}
        <rect x="20" y="20" width="100" height="100" rx="12" fill="white" stroke="#0f3d2c20" strokeWidth="1" />
        {/* Grid lines */}
        <line x1="35" y1="40" x2="105" y2="40" stroke="#f0f0ed" strokeWidth="1" />
        <line x1="35" y1="60" x2="105" y2="60" stroke="#f0f0ed" strokeWidth="1" />
        <line x1="35" y1="80" x2="105" y2="80" stroke="#f0f0ed" strokeWidth="1" />
        {/* Bars */}
        {[
          { x: 38, h: 35, delay: 0 },
          { x: 52, h: 50, delay: 0.1 },
          { x: 66, h: 30, delay: 0.2 },
          { x: 80, h: 55, delay: 0.3 },
          { x: 94, h: 45, delay: 0.4 },
        ].map((bar, i) => (
          <motion.rect
            key={i}
            x={bar.x}
            y={100 - bar.h}
            width="10"
            height={bar.h}
            rx="3"
            fill="#0f3d2c"
            opacity={0.2 + i * 0.12}
            initial={{ scaleY: 0 }}
            animate={{ scaleY: [0, 1] }}
            transition={{ duration: 0.6, delay: bar.delay, repeat: Infinity, repeatDelay: 4 }}
            style={{ transformOrigin: `${bar.x + 5}px 100px` }}
          />
        ))}
        {/* Trend line */}
        <motion.path
          d="M40 85 L55 60 L70 72 L85 45 L100 50"
          stroke="#0f3d2c" strokeWidth="2" fill="none" strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: [0, 1] }}
          transition={{ duration: 1.5, delay: 0.5, repeat: Infinity, repeatDelay: 3.5 }}
        />
        {/* Dot at end */}
        <motion.circle
          cx="100" cy="50" r="3"
          fill="#0f3d2c"
          initial={{ opacity: 0, scale: 0 }}
          animate={{ opacity: [0, 1], scale: [0, 1] }}
          transition={{ duration: 0.3, delay: 2, repeat: Infinity, repeatDelay: 4.7 }}
        />
      </svg>
    </div>
  );
}

/* ═══════════ INSTALLMENTS ANIMATION ═══════════ */
export function InstallmentsAnimation() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg width="140" height="140" viewBox="0 0 140 140" fill="none">
        {/* Calendar/schedule */}
        <rect x="25" y="30" width="90" height="85" rx="10" fill="white" stroke="#0f3d2c30" strokeWidth="1.5" />
        <rect x="25" y="30" width="90" height="20" rx="10" fill="#0f3d2c" opacity="0.1" />
        {/* Calendar dots */}
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => {
          const row = Math.floor(i / 3);
          const col = i % 3;
          const isChecked = i < 4;
          return (
            <motion.circle
              key={i}
              cx={50 + col * 25}
              cy={65 + row * 20}
              r="6"
              fill={isChecked ? "#0f3d2c" : "#f0f0ed"}
              stroke={isChecked ? "#0f3d2c" : "#0f3d2c30"}
              strokeWidth="1"
              opacity={isChecked ? 0.7 : 1}
              animate={i === 4 ? { fill: ["#f0f0ed", "#0f3d2c", "#0f3d2c"], opacity: [1, 0.7, 0.7] } : {}}
              transition={i === 4 ? { duration: 1, delay: 2, repeat: Infinity, repeatDelay: 3 } : {}}
            />
          );
        })}
        {/* Checkmarks on paid installments */}
        {[0, 1, 2, 3].map((i) => {
          const row = Math.floor(i / 3);
          const col = i % 3;
          return (
            <motion.path
              key={`check-${i}`}
              d={`M${47 + col * 25} ${65 + row * 20} L${50 + col * 25} ${68 + row * 20} L${54 + col * 25} ${62 + row * 20}`}
              stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.3, delay: i * 0.2 }}
            />
          );
        })}
      </svg>
      {/* Progress indicator */}
      <motion.div
        className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-1"
        animate={{ opacity: [0.5, 1, 0.5] }}
        transition={{ duration: 2, repeat: Infinity }}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className={`w-4 h-1.5 rounded-full ${i < 3 ? 'bg-[#0f3d2c]/50' : 'bg-[#0f3d2c]/10'}`} />
        ))}
      </motion.div>
    </div>
  );
}

/* ═══════════ WARRANTY ANIMATION ═══════════ */
export function WarrantyAnimation() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg width="140" height="140" viewBox="0 0 140 140" fill="none">
        {/* Shield */}
        <motion.path
          d="M70 20 L105 35 L105 70 Q105 100 70 120 Q35 100 35 70 L35 35 Z"
          fill="#0f3d2c" opacity="0.08"
          stroke="#0f3d2c" strokeWidth="2" strokeOpacity="0.3"
          animate={{ scale: [1, 1.02, 1] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
          style={{ transformOrigin: "70px 70px" }}
        />
        {/* Inner shield */}
        <motion.path
          d="M70 35 L95 46 L95 68 Q95 90 70 105 Q45 90 45 68 L45 46 Z"
          fill="#0f3d2c" opacity="0.05"
          animate={{ opacity: [0.05, 0.12, 0.05] }}
          transition={{ duration: 2, repeat: Infinity }}
        />
        {/* Checkmark */}
        <motion.path
          d="M55 70 L65 80 L85 55"
          stroke="#0f3d2c" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: [0, 1] }}
          transition={{ duration: 1, repeat: Infinity, repeatDelay: 3 }}
        />
        {/* QR code hint */}
        <motion.g
          animate={{ opacity: [0, 1, 1, 0] }}
          transition={{ duration: 3, repeat: Infinity, repeatDelay: 1 }}
        >
          <rect x="95" y="95" width="25" height="25" rx="4" fill="white" stroke="#0f3d2c30" strokeWidth="1" />
          <rect x="99" y="99" width="4" height="4" fill="#0f3d2c" opacity="0.4" />
          <rect x="105" y="99" width="4" height="4" fill="#0f3d2c" opacity="0.4" />
          <rect x="99" y="105" width="4" height="4" fill="#0f3d2c" opacity="0.4" />
          <rect x="111" y="99" width="4" height="4" fill="#0f3d2c" opacity="0.4" />
          <rect x="111" y="111" width="4" height="4" fill="#0f3d2c" opacity="0.4" />
          <rect x="105" y="111" width="4" height="4" fill="#0f3d2c" opacity="0.4" />
        </motion.g>
      </svg>
    </div>
  );
}

/* ═══════════ EMPLOYEES ANIMATION ═══════════ */
export function EmployeesAnimation() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg width="140" height="140" viewBox="0 0 140 140" fill="none">
        {/* Main person */}
        <circle cx="70" cy="45" r="14" fill="#0f3d2c" opacity="0.2" />
        <path d="M50 85 Q70 72 90 85" stroke="#0f3d2c" strokeWidth="3" opacity="0.2" fill="none" />
        {/* Left person */}
        <motion.g
          animate={{ x: [0, -3, 0] }}
          transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
        >
          <circle cx="40" cy="65" r="9" fill="#0f3d2c" opacity="0.12" />
          <path d="M28 90 Q40 82 52 90" stroke="#0f3d2c" strokeWidth="2" opacity="0.12" fill="none" />
        </motion.g>
        {/* Right person */}
        <motion.g
          animate={{ x: [0, 3, 0] }}
          transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut", delay: 0.5 }}
        >
          <circle cx="100" cy="65" r="9" fill="#0f3d2c" opacity="0.12" />
          <path d="M88 90 Q100 82 112 90" stroke="#0f3d2c" strokeWidth="2" opacity="0.12" fill="none" />
        </motion.g>
        {/* Permission badges */}
        <motion.rect
          x="55" y="100" width="30" height="8" rx="4"
          fill="#0f3d2c" opacity="0.3"
          animate={{ width: [30, 35, 30] }}
          transition={{ duration: 2, repeat: Infinity }}
        />
        <motion.rect
          x="25" y="105" width="20" height="6" rx="3"
          fill="#0f3d2c" opacity="0.1"
          animate={{ opacity: [0.1, 0.2, 0.1] }}
          transition={{ duration: 2, repeat: Infinity, delay: 0.5 }}
        />
        <motion.rect
          x="95" y="105" width="20" height="6" rx="3"
          fill="#0f3d2c" opacity="0.1"
          animate={{ opacity: [0.1, 0.2, 0.1] }}
          transition={{ duration: 2, repeat: Infinity, delay: 1 }}
        />
        {/* Connection lines */}
        <motion.line
          x1="60" y1="55" x2="45" y2="60"
          stroke="#0f3d2c" strokeWidth="1" strokeDasharray="3 2"
          animate={{ strokeDashoffset: [0, -10] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }}
          opacity="0.3"
        />
        <motion.line
          x1="80" y1="55" x2="95" y2="60"
          stroke="#0f3d2c" strokeWidth="1" strokeDasharray="3 2"
          animate={{ strokeDashoffset: [0, -10] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }}
          opacity="0.3"
        />
      </svg>
    </div>
  );
}

/* ═══════════ DARK VARIANTS (for dark sections) ═══════════ */

export function SalesAnimationDark() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <motion.div
        className="absolute"
        animate={{ y: [0, -4, 0] }}
        transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
      >
        <svg width="180" height="180" viewBox="0 0 160 160" fill="none">
          <motion.rect
            x="42" y="20" width="76" height="100" rx="8"
            fill="white" fillOpacity="0.05" stroke="white" strokeOpacity="0.1" strokeWidth="1.5"
            initial={{ opacity: 0.5 }}
            animate={{ opacity: [0.5, 0.7, 0.5] }}
            transition={{ duration: 2, repeat: Infinity }}
          />
          <rect x="35" y="28" width="76" height="100" rx="8" fill="white" fillOpacity="0.08" stroke="white" strokeOpacity="0.15" strokeWidth="1.5" />
          <rect x="48" y="45" width="40" height="4" rx="2" fill="white" opacity="0.3" />
          <rect x="48" y="57" width="50" height="3" rx="1.5" fill="white" opacity="0.15" />
          <rect x="48" y="66" width="45" height="3" rx="1.5" fill="white" opacity="0.15" />
          <rect x="48" y="75" width="35" height="3" rx="1.5" fill="white" opacity="0.15" />
          <line x1="48" y1="88" x2="98" y2="88" stroke="white" strokeOpacity="0.1" strokeWidth="1" />
          <rect x="48" y="95" width="30" height="5" rx="2.5" fill="white" opacity="0.5" />
          <rect x="75" y="95" width="20" height="5" rx="2.5" fill="white" opacity="0.2" />
          <motion.circle
            cx="100" cy="40" r="12"
            fill="white" opacity="0.2"
            initial={{ scale: 0 }}
            animate={{ scale: [0, 1.1, 1] }}
            transition={{ duration: 0.6, delay: 0.5, repeat: Infinity, repeatDelay: 4 }}
          />
          <motion.path
            d="M95 40 L99 44 L106 37"
            stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            fill="none"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: [0, 1] }}
            transition={{ duration: 0.4, delay: 0.8, repeat: Infinity, repeatDelay: 4 }}
          />
        </svg>
      </motion.div>
    </div>
  );
}

export function InventoryAnimationDark() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg width="180" height="180" viewBox="0 0 160 160" fill="none">
        <motion.rect
          x="50" y="25" width="60" height="110" rx="12"
          fill="white" fillOpacity="0.05" stroke="white" strokeOpacity="0.2" strokeWidth="2"
          animate={{ y: [25, 22, 25] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.rect
          x="55" y="38" width="50" height="82" rx="4"
          fill="white" fillOpacity="0.03"
          animate={{ y: [38, 35, 38] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.rect
          x="70" y="28" width="20" height="5" rx="2.5"
          fill="white" fillOpacity="0.15"
          animate={{ y: [28, 25, 28] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        />
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => (
          <motion.rect
            key={i}
            x={60 + i * 3.5}
            y="85"
            width={i % 3 === 0 ? 2.5 : 1.5}
            height={i % 2 === 0 ? 20 : 16}
            fill="white"
            opacity={0.5}
            initial={{ scaleY: 0 }}
            animate={{ scaleY: [0, 1] }}
            transition={{ duration: 0.3, delay: i * 0.08, repeat: Infinity, repeatDelay: 4 }}
          />
        ))}
        <motion.rect
          x="55" y="80" width="50" height="2" rx="1"
          fill="#ffffff" opacity="0.6"
          animate={{ y: [80, 110, 80] }}
          transition={{ duration: 2, repeat: Infinity, ease: "easeInOut", delay: 1.5 }}
        />
      </svg>
    </div>
  );
}

export function SuppliersAnimationDark() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg width="180" height="180" viewBox="0 0 160 160" fill="none">
        <motion.circle
          cx="55" cy="70" r="20"
          fill="white" fillOpacity="0.05" stroke="white" strokeOpacity="0.15" strokeWidth="1.5"
          animate={{ x: [0, 3, 0] }}
          transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.circle
          cx="105" cy="70" r="20"
          fill="white" fillOpacity="0.05" stroke="white" strokeOpacity="0.15" strokeWidth="1.5"
          animate={{ x: [0, -3, 0] }}
          transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.g animate={{ x: [0, 3, 0] }} transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}>
          <circle cx="55" cy="63" r="6" fill="white" opacity="0.3" />
          <path d="M45 82 Q55 76 65 82" stroke="white" strokeWidth="2" opacity="0.3" fill="none" />
        </motion.g>
        <motion.g animate={{ x: [0, -3, 0] }} transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}>
          <circle cx="105" cy="63" r="6" fill="white" opacity="0.5" />
          <path d="M95 82 Q105 76 115 82" stroke="white" strokeWidth="2" opacity="0.5" fill="none" />
        </motion.g>
        <motion.line
          x1="75" y1="70" x2="85" y2="70"
          stroke="white" strokeWidth="2" strokeDasharray="4 2"
          animate={{ strokeDashoffset: [0, -12] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }}
          opacity="0.4"
        />
        <motion.g
          animate={{ x: [0, 30, 30], opacity: [0.6, 0.6, 0] }}
          transition={{ duration: 2, repeat: Infinity, repeatDelay: 1 }}
        >
          <rect x="60" y="100" width="18" height="10" rx="3" fill="white" opacity="0.15" />
          <text x="64" y="108" fontSize="7" fill="white" opacity="0.5" fontWeight="bold">USD</text>
        </motion.g>
        <motion.g
          animate={{ x: [0, -30, -30], opacity: [0.6, 0.6, 0] }}
          transition={{ duration: 2, repeat: Infinity, repeatDelay: 1, delay: 1 }}
        >
          <rect x="82" y="100" width="18" height="10" rx="3" fill="white" opacity="0.15" />
          <text x="84" y="108" fontSize="7" fill="white" opacity="0.5" fontWeight="bold">IQD</text>
        </motion.g>
      </svg>
    </div>
  );
}

export function MaintenanceAnimationDark() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg width="180" height="180" viewBox="0 0 160 160" fill="none">
        <motion.g
          animate={{ rotate: [0, -15, 0, 15, 0] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
          style={{ transformOrigin: "80px 80px" }}
        >
          <path d="M70 55 L60 45 Q55 40 50 45 L45 50 Q40 55 45 60 L55 70 L70 55Z" fill="white" opacity="0.2" />
          <rect x="68" y="68" width="6" height="35" rx="3" fill="white" opacity="0.25" transform="rotate(-45 71 85)" />
        </motion.g>
        <motion.g
          animate={{ rotate: [0, 360] }}
          transition={{ duration: 8, repeat: Infinity, ease: "linear" }}
          style={{ transformOrigin: "105px 50px" }}
        >
          <circle cx="105" cy="50" r="12" fill="none" stroke="white" strokeWidth="3" opacity="0.25" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
            <rect key={angle} x="103" y="35" width="4" height="8" rx="2" fill="white" opacity="0.25" transform={`rotate(${angle} 105 50)`} />
          ))}
          <circle cx="105" cy="50" r="4" fill="white" opacity="0.15" />
        </motion.g>
        <motion.rect
          x="75" y="75" width="30" height="50" rx="6"
          fill="white" fillOpacity="0.08" stroke="white" strokeOpacity="0.2" strokeWidth="1.5"
          animate={{ y: [75, 72, 75] }}
          transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.g
          animate={{ opacity: [0, 1, 0], scale: [0.5, 1, 0.5] }}
          transition={{ duration: 2, repeat: Infinity, repeatDelay: 2 }}
          style={{ transformOrigin: "110px 90px" }}
        >
          <path d="M110 85 L111 89 L115 90 L111 91 L110 95 L109 91 L105 90 L109 89 Z" fill="#ffffff" opacity="0.7" />
        </motion.g>
      </svg>
    </div>
  );
}
