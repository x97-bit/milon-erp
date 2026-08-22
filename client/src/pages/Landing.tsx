/**
 * Landing Page — Apple/Notion Clean Minimal
 * White background, generous spacing, simple typography, no effects
 */

import { lazy, Suspense, useState, useEffect } from "react";
import { Link } from "wouter";
import { Menu, X, MessageCircle, BarChart3, Package, Shield, Smartphone, Users, Zap } from "lucide-react";

function TypewriterTitle() {
  const line1 = "أدِر متجرك";
  const line2 = "باحترافية";
  const [displayedLine1, setDisplayedLine1] = useState("");
  const [displayedLine2, setDisplayedLine2] = useState("");
  const [showCursor, setShowCursor] = useState(true);
  const [phase, setPhase] = useState<"line1" | "line2" | "done">("line1");

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    if (phase === "line1") {
      if (displayedLine1.length < line1.length) {
        timeout = setTimeout(() => {
          setDisplayedLine1(line1.slice(0, displayedLine1.length + 1));
        }, 80);
      } else {
        timeout = setTimeout(() => setPhase("line2"), 300);
      }
    } else if (phase === "line2") {
      if (displayedLine2.length < line2.length) {
        timeout = setTimeout(() => {
          setDisplayedLine2(line2.slice(0, displayedLine2.length + 1));
        }, 80);
      } else {
        timeout = setTimeout(() => {
          setPhase("done");
          setShowCursor(false);
        }, 500);
      }
    }
    return () => clearTimeout(timeout);
  }, [displayedLine1, displayedLine2, phase]);

  // Blinking cursor
  useEffect(() => {
    if (phase === "done") return;
    const interval = setInterval(() => setShowCursor(prev => !prev), 530);
    return () => clearInterval(interval);
  }, [phase]);

  const cursorClass = showCursor ? "opacity-100" : "opacity-0";

  return (
    <h1 className="text-[36px] sm:text-[46px] md:text-[56px] lg:text-[64px] font-bold leading-[1.1] tracking-tight text-black mb-3 min-h-[1.1em]" dir="rtl">
      <span>{displayedLine1}</span>
      {phase === "line1" && <span className={`inline-block w-[3px] h-[0.85em] bg-black align-middle mr-1 transition-opacity duration-100 ${cursorClass}`} />}
      {displayedLine1.length === line1.length && (
        <>
          <br />
          <span className="text-[#e67e22]">{displayedLine2}</span>
          {phase !== "done" && phase === "line2" && <span className={`inline-block w-[3px] h-[0.85em] bg-[#e67e22] align-middle mr-1 transition-opacity duration-100 ${cursorClass}`} />}
        </>
      )}
    </h1>
  );
}

const LandingFeatures = lazy(() => import("@/components/landing/LandingFeatures"));
const LandingHighlights = lazy(() => import("@/components/landing/LandingHighlights"));
const LandingTrial = lazy(() => import("@/components/landing/LandingTrial"));
const LandingFooter = lazy(() => import("@/components/landing/LandingFooter"));

function SectionLoader() {
  return (
    <div className="min-h-[20vh] flex items-center justify-center">
      <div className="w-4 h-4 border-2 border-black/10 border-t-black/60 rounded-full animate-spin" />
    </div>
  );
}

function WhatsAppButton() {
  return (
    <a
      href="https://wa.me/9647818853753"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="تواصل معنا عبر واتساب"
      className="fixed bottom-6 left-6 z-[60] w-12 h-12 rounded-full bg-[#25D366] flex items-center justify-center shadow-md hover:scale-105 transition-transform"
    >
      <MessageCircle size={20} color="white" fill="white" />
    </a>
  );
}

export default function Landing() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 10);
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const scrollTo = (id: string) => {
    setMobileMenuOpen(false);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className="min-h-screen bg-white" dir="rtl">
      {/* ===== NAVBAR ===== */}
      <header className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
        scrolled ? "bg-white/80 backdrop-blur-lg border-b border-black/[0.04]" : "bg-transparent"
      }`}>
        <div className="max-w-[1200px] mx-auto px-6 h-14 flex items-center justify-between">
          <Link href="/">
            <span className="text-[20px] font-bold text-black cursor-pointer tracking-tight">Milon</span>
          </Link>

          <nav className="hidden md:flex items-center gap-8">
            <button onClick={() => scrollTo("features")} className="text-[14px] text-black/50 hover:text-black transition-colors">المميزات</button>
            <button onClick={() => scrollTo("highlights")} className="text-[14px] text-black/50 hover:text-black transition-colors">لماذا Milon</button>
            <Link href="/pricing"><span className="text-[14px] text-black/50 hover:text-black transition-colors cursor-pointer">الأسعار</span></Link>
          </nav>

          <div className="hidden md:flex items-center gap-3">
            <Link href="/login"><span className="text-[14px] font-medium text-[#e67e22] border border-[#e67e22]/30 px-5 py-2 rounded-full hover:bg-[#e67e22] hover:text-white transition-all duration-200 cursor-pointer">تسجيل الدخول</span></Link>
          </div>

          <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)} className="md:hidden text-black/70 p-1">
            {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </header>

      {/* ===== MOBILE MENU ===== */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[55] bg-white flex flex-col items-center justify-center gap-6">
          <button onClick={() => { scrollTo("features"); }} className="text-xl text-black/70">المميزات</button>
          <button onClick={() => { scrollTo("highlights"); }} className="text-xl text-black/70">لماذا Milon</button>
          <Link href="/pricing"><span className="text-xl text-black/70 cursor-pointer">الأسعار</span></Link>
          <Link href="/login"><span className="text-xl text-black/70 cursor-pointer">تسجيل الدخول</span></Link>
          <Link href="/register">
            <button className="mt-4 bg-black text-white text-base font-medium px-6 py-3 rounded-lg">ابدأ مجاناً</button>
          </Link>
        </div>
      )}

      {/* ===== HERO ===== */}
      <section className="pt-24 pb-4 md:pt-32 md:pb-6 overflow-hidden">
        <div className="max-w-[1200px] mx-auto px-6 text-center">
          <TypewriterTitle />

          <p className="text-[15px] md:text-[17px] text-black/50 max-w-[520px] mx-auto leading-relaxed mb-5 animate-[fadeUp_0.8s_ease-out_0.2s_both]">
            نظام متكامل لإدارة المبيعات، المخزون، والحسابات لمتاجر الموبايل في العراق. بسيط، سريع، وموثوق.
          </p>

          <div className="flex items-center justify-center gap-3 animate-[fadeUp_0.8s_ease-out_0.4s_both]">
            <Link href="/register">
              <button className="bg-black text-white text-[15px] font-medium px-6 py-3 rounded-lg hover:bg-black/85 transition-colors inline-flex items-center gap-2">
                ابدأ مجاناً ←
              </button>
            </Link>
            <button onClick={() => scrollTo("features")} className="text-[15px] text-black/50 font-medium px-6 py-3 rounded-xl border border-black/[0.06] hover:border-black/15 hover:text-black/70 hover:bg-black/[0.02] transition-all">
              تعرّف أكثر
            </button>
          </div>
        </div>
      </section>

      {/* ===== PRODUCT HERO ===== */}
      <section className="pb-14 px-6 animate-[fadeUp_1s_ease-out_0.6s_both] group">
        <div className="max-w-[680px] mx-auto">
          <div className="overflow-hidden rounded-2xl">
            <img
              src="/manus-storage/preview-hd_fb1eaa05.png"
              alt="أحدث الأجهزة"
              className="w-full h-auto object-contain transition-transform duration-500 ease-out group-hover:scale-[1.03]"
              loading="eager"
            />
          </div>
        </div>
      </section>

      {/* ===== CAPABILITIES STRIP ===== */}
      <section className="border-y border-black/[0.04] bg-[#fafafa]">
        <div className="max-w-[1200px] mx-auto px-6 py-5">
          <div className="flex items-center justify-center gap-8 md:gap-14 flex-wrap">
            {[
              { icon: BarChart3, label: "المبيعات" },
              { icon: Package, label: "المخزون" },
              { icon: Smartphone, label: "الصيانة" },
              { icon: Users, label: "الموظفين" },
              { icon: Shield, label: "الضمانات" },
              { icon: Zap, label: "التقارير" },
            ].map(({ icon: Icon, label }) => (
              <div key={label} className="flex items-center gap-2 text-black/40">
                <Icon className="w-4 h-4" />
                <span className="text-[13px] font-medium">{label}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== FEATURES ===== */}
      <section id="features">
        <Suspense fallback={<SectionLoader />}>
          <LandingFeatures />
        </Suspense>
      </section>

      {/* ===== HIGHLIGHTS ===== */}
      <section id="highlights">
        <Suspense fallback={<SectionLoader />}>
          <LandingHighlights />
        </Suspense>
      </section>

      {/* ===== TRIAL ===== */}
      <section id="trial">
        <Suspense fallback={<SectionLoader />}>
          <LandingTrial />
        </Suspense>
      </section>

      {/* ===== FOOTER ===== */}
      <Suspense fallback={<SectionLoader />}>
        <LandingFooter />
      </Suspense>

      <WhatsAppButton />
    </div>
  );
}
