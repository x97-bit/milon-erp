/**
 * About Us Page - من نحن
 * Professional page with company info, mission, team, and E-E-A-T signals for SEO
 */

import { useEffect } from "react";
import { motion } from "framer-motion";
import { Link } from "wouter";
import {
  Shield,
  Target,
  Users,
  Zap,
  Heart,
  Globe,
  Award,
  ArrowLeft,
  Mail,
  Phone,
  MapPin,
} from "lucide-react";

// SEO meta injection
function useAboutMeta() {
  useEffect(() => {
    document.title = "من نحن - Milon | نظام إدارة شركات الموبايل";
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute("content", "تعرّف على فريق Milon ورؤيتنا في تطوير أفضل نظام إدارة لشركات الموبايل في العراق. خبرة عملية في قطاع الاتصالات والتكنولوجيا.");
    }
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute("content", "من نحن - Milon | نظام إدارة شركات الموبايل");
    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute("content", "تعرّف على فريق Milon ورؤيتنا في تطوير أفضل نظام إدارة لشركات الموبايل في العراق.");
    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) ogUrl.setAttribute("content", "https://x-milon.com/about");

    return () => {
      document.title = "Milon - نظام إدارة شركات الموبايل";
    };
  }, []);
}

// JSON-LD structured data for the organization
function useOrganizationSchema() {
  useEffect(() => {
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.id = "about-jsonld";
    script.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Organization",
      "name": "Milon",
      "alternateName": "ميلون",
      "url": "https://x-milon.com",
      "logo": "https://x-milon.com/manus-storage/logo_option_2_7b12dd74.png",
      "description": "نظام إدارة متكامل لشركات ومحلات الموبايل في العراق",
      "foundingDate": "2026",
      "areaServed": {
        "@type": "Country",
        "name": "Iraq"
      },
      "knowsLanguage": ["ar", "en"],
      "sameAs": [],
      "contactPoint": {
        "@type": "ContactPoint",
        "contactType": "customer support",
        "availableLanguage": ["Arabic", "English"]
      }
    });
    document.head.appendChild(script);
    return () => {
      const el = document.getElementById("about-jsonld");
      if (el) el.remove();
    };
  }, []);
}

const fadeIn = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.5, ease: [0.25, 0.1, 0.25, 1] as [number, number, number, number] },
};

const values = [
  {
    icon: Shield,
    title: "الأمان والموثوقية",
    description: "نحمي بيانات عملائنا بأعلى معايير الأمان. نسخ احتياطية يومية وتشفير كامل للبيانات.",
  },
  {
    icon: Zap,
    title: "السرعة والكفاءة",
    description: "نظام سريع وسلس يوفر وقتك ويزيد إنتاجيتك. واجهة بسيطة بدون تعقيد.",
  },
  {
    icon: Heart,
    title: "الدعم المستمر",
    description: "فريق دعم متاح دائماً لمساعدتك. نستمع لملاحظاتك ونطوّر النظام بناءً على احتياجاتك.",
  },
  {
    icon: Globe,
    title: "مصمم للعراق",
    description: "مبني خصيصاً لسوق الموبايل العراقي. يدعم الدينار العراقي والدولار، ومصمم بالعربية أولاً.",
  },
];

const milestones = [
  { year: "2026", event: "تأسيس Milon وإطلاق النسخة الأولى" },
  { year: "2026", event: "إضافة نظام الصيانة والموردين" },
  { year: "2026", event: "إطلاق نظام الأقساط والإشعارات الذكية" },
  { year: "قريباً", event: "تطبيق الموبايل وتوسع إقليمي" },
];

export default function About() {
  useAboutMeta();
  useOrganizationSchema();

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white scroll-smooth" dir="rtl">
      {/* Navigation */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-[#0a0a0a]/90 backdrop-blur-xl border-b border-white/[0.06]">
        <div className="max-w-7xl mx-auto px-6 sm:px-10 h-16 flex items-center justify-between">
          <Link href="/">
            <div className="flex items-center gap-3 cursor-pointer">
              <img
                src="/manus-storage/logo_option_2_7b12dd74.png"
                alt="Milon - نظام إدارة شركات الموبايل"
                className="w-11 h-11 object-contain"
              />
              <span className="text-lg font-bold tracking-tight text-white">Milon</span>
            </div>
          </Link>

          <div className="hidden md:flex items-center gap-8">
            <Link href="/">
              <span className="text-sm text-white/60 hover:text-white transition-colors font-medium cursor-pointer">الرئيسية</span>
            </Link>
            <Link href="/blog">
              <span className="text-sm text-white/60 hover:text-white transition-colors font-medium cursor-pointer">المدونة</span>
            </Link>
            <span className="text-sm text-white font-semibold">من نحن</span>
          </div>

          <Link href="/login">
            <button className="px-5 py-2.5 text-sm font-medium bg-white text-[#0a0a0a] rounded-full hover:bg-[#f0f0f0] transition-all duration-300 shadow-[0_4px_15px_-4px_rgba(255,255,255,0.3)]">
              تسجيل الدخول
            </button>
          </Link>
        </div>
      </nav>

      {/* Hero Section */}
      <section className="pt-32 pb-20 px-6 relative overflow-hidden">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-20 right-1/4 w-[400px] h-[400px] bg-white/[0.02] rounded-full blur-[120px]" />
        </div>
        <div className="max-w-4xl mx-auto text-center relative z-10">
          <motion.div {...fadeIn}>
            {/* Breadcrumb */}
            <nav className="flex items-center justify-center gap-2 text-sm text-white/40 mb-8">
              <Link href="/">
                <span className="hover:text-white cursor-pointer transition-colors">الرئيسية</span>
              </Link>
              <ArrowLeft className="w-3 h-3" />
              <span className="text-white font-medium">من نحن</span>
            </nav>

            <h1 className="text-4xl sm:text-5xl md:text-6xl font-extrabold leading-[1.15] mb-6 tracking-tight">
              نبني <span className="text-white">مستقبل</span> إدارة
              <br />
              <span className="bg-gradient-to-l from-[white] to-[#e0e0e0] bg-clip-text text-transparent">شركات الموبايل</span>
            </h1>

            <p className="text-lg sm:text-xl text-white/50 max-w-2xl mx-auto leading-relaxed">
              فريق عراقي متخصص يفهم تحديات سوق الموبايل المحلي.
              نطوّر أدوات ذكية تساعد أصحاب المحلات على النمو والنجاح.
            </p>
          </motion.div>
        </div>
      </section>

      {/* Mission Section */}
      <section className="py-20 px-6 bg-[#0d0d0d] border-t border-white/[0.06]">
        <div className="max-w-5xl mx-auto">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5 }}
            className="grid md:grid-cols-2 gap-12 items-center"
          >
            <div>
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center">
                  <Target className="w-5 h-5 text-white" />
                </div>
                <h2 className="text-2xl sm:text-3xl font-bold">رؤيتنا</h2>
              </div>
              <p className="text-white/70 text-lg leading-relaxed mb-6">
                أن يكون Milon المنصة الأولى لإدارة شركات الموبايل في العراق والمنطقة.
                نسعى لتحويل كل محل موبايل من الإدارة الورقية إلى الإدارة الرقمية الذكية.
              </p>
              <p className="text-white/45 leading-relaxed">
                نؤمن أن التكنولوجيا يجب أن تكون سهلة ومتاحة للجميع.
                لذلك نصمم نظامنا ليكون بسيطاً وقوياً في نفس الوقت.
              </p>
            </div>

            <div>
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center">
                  <Award className="w-5 h-5 text-white" />
                </div>
                <h2 className="text-2xl sm:text-3xl font-bold">مهمتنا</h2>
              </div>
              <p className="text-white/70 text-lg leading-relaxed mb-6">
                تمكين أصحاب محلات الموبايل من إدارة أعمالهم بكفاءة عالية
                من خلال أدوات رقمية متكاملة مصممة خصيصاً لاحتياجاتهم.
              </p>
              <p className="text-white/45 leading-relaxed">
                من المبيعات والمخزون إلى الصيانة والأقساط والموردين -
                كل شيء في مكان واحد، بلغتك، وبالعملة التي تتعامل بها.
              </p>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Values Section */}
      <section className="py-20 px-6 bg-[#0a0a0a]">
        <div className="max-w-5xl mx-auto">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5 }}
            className="text-center mb-14"
          >
            <h2 className="text-3xl sm:text-4xl font-bold mb-4 text-white">قيمنا</h2>
            <p className="text-white/40 text-lg max-w-xl mx-auto">
              المبادئ التي نبني عليها كل ميزة وكل قرار
            </p>
          </motion.div>

          <div className="grid sm:grid-cols-2 gap-6">
            {values.map((value, i) => (
              <motion.div
                key={value.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.4, delay: i * 0.1 }}
                className="p-6 rounded-2xl bg-white/[0.03] border border-white/[0.08] hover:border-white/20 transition-all duration-300"
              >
                <div className="w-12 h-12 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center mb-4">
                  <value.icon className="w-6 h-6 text-white" />
                </div>
                <h3 className="text-lg font-bold mb-2 text-white">{value.title}</h3>
                <p className="text-white/50 leading-relaxed">{value.description}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Timeline / Milestones */}
      <section className="py-20 px-6 bg-[#0d0d0d] border-t border-white/[0.06]">
        <div className="max-w-3xl mx-auto">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5 }}
            className="text-center mb-14"
          >
            <h2 className="text-3xl sm:text-4xl font-bold mb-4 text-white">رحلتنا</h2>
            <p className="text-white/40 text-lg">
              من الفكرة إلى المنصة المتكاملة
            </p>
          </motion.div>

          <div className="relative">
            {/* Timeline line */}
            <div className="absolute right-6 top-0 bottom-0 w-[2px] bg-gradient-to-b from-[white] to-[white]/10" />

            <div className="space-y-8">
              {milestones.map((milestone, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, x: 20 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.4, delay: i * 0.1 }}
                  className="flex items-start gap-6 pr-2"
                >
                  {/* Dot */}
                  <div className="relative z-10 w-12 h-12 rounded-full bg-[#0d0d0d] border-2 border-white flex items-center justify-center shrink-0 shadow-[0_0_15px_-4px_rgba(255,255,255,0.3)]">
                    <span className="text-xs font-bold text-white">{milestone.year}</span>
                  </div>
                  {/* Content */}
                  <div className="pt-2.5">
                    <p className="text-white/70 font-medium">{milestone.event}</p>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Why Milon Section */}
      <section className="py-20 px-6 bg-[#0a0a0a]">
        <div className="max-w-5xl mx-auto">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5 }}
            className="text-center mb-14"
          >
            <h2 className="text-3xl sm:text-4xl font-bold mb-4 text-white">لماذا Milon؟</h2>
            <p className="text-white/40 text-lg max-w-xl mx-auto">
              ما يميزنا عن الحلول الأخرى
            </p>
          </motion.div>

          <div className="grid sm:grid-cols-3 gap-6">
            {[
              {
                title: "مبني للعراق",
                desc: "ليس نظام مترجم من لغة أخرى. مصمم من الصفر لسوق الموبايل العراقي بكل تفاصيله.",
                icon: MapPin,
              },
              {
                title: "فريق محلي",
                desc: "فريق عراقي يفهم تحدياتك اليومية ويتحدث لغتك. دعم سريع ومباشر.",
                icon: Users,
              },
              {
                title: "تطوير مستمر",
                desc: "نضيف ميزات جديدة كل أسبوع بناءً على ملاحظات عملائنا الفعلية.",
                icon: Zap,
              },
            ].map((item, i) => (
              <motion.div
                key={item.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.4, delay: i * 0.1 }}
                className="text-center p-8 rounded-2xl bg-white/[0.03] border border-white/[0.08] hover:border-white/20 transition-all duration-300"
              >
                <div className="w-14 h-14 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center mx-auto mb-5">
                  <item.icon className="w-7 h-7 text-white" />
                </div>
                <h3 className="text-lg font-bold mb-3 text-white">{item.title}</h3>
                <p className="text-white/50 leading-relaxed text-sm">{item.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Contact / CTA Section */}
      <section className="py-20 px-6 bg-[#0d0d0d] border-t border-white/[0.06]">
        <div className="max-w-4xl mx-auto text-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5 }}
          >
            <h2 className="text-3xl sm:text-4xl font-bold mb-6 text-white">تواصل معنا</h2>
            <p className="text-white/50 text-lg mb-10 max-w-xl mx-auto">
              لديك سؤال أو اقتراح؟ نحن هنا لمساعدتك. تواصل معنا في أي وقت.
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-6 mb-10">
              <div className="flex items-center gap-3 text-white/60">
                <div className="w-10 h-10 rounded-full bg-white/10 border border-white/15 flex items-center justify-center">
                  <Mail className="w-5 h-5 text-white" />
                </div>
                <span className="text-sm">support@x-milon.com</span>
              </div>
              <div className="flex items-center gap-3 text-white/60">
                <div className="w-10 h-10 rounded-full bg-white/10 border border-white/15 flex items-center justify-center">
                  <MapPin className="w-5 h-5 text-white" />
                </div>
                <span className="text-sm">العراق - السليمانية</span>
              </div>
            </div>

            <Link href="/">
              <button className="px-8 py-3.5 text-base font-semibold bg-white text-[#0a0a0a] rounded-full hover:bg-[#f0f0f0] hover:shadow-[0_10px_25px_-6px_rgba(255,255,255,0.4)] transition-all duration-300">
                ابدأ التجربة المجانية
              </button>
            </Link>
          </motion.div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/[0.06] py-10 px-6 bg-[#080808]">
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-6">
            <Link href="/">
              <div className="flex items-center gap-3 cursor-pointer">
                <img
                  src="/manus-storage/logo_option_2_7b12dd74.png"
                  alt="Milon"
                  className="w-8 h-8 object-contain"
                />
                <span className="text-sm font-semibold text-white/70">Milon</span>
              </div>
            </Link>
            <div className="flex items-center gap-8">
              <Link href="/">
                <span className="text-sm text-white/40 hover:text-white transition-colors cursor-pointer">الرئيسية</span>
              </Link>
              <Link href="/blog">
                <span className="text-sm text-white/40 hover:text-white transition-colors cursor-pointer">المدونة</span>
              </Link>
              <Link href="/login">
                <span className="text-sm text-white/40 hover:text-white transition-colors cursor-pointer">تسجيل الدخول</span>
              </Link>
            </div>
          </div>
          <div className="mt-8 pt-6 border-t border-white/[0.05] text-center">
            <p className="text-xs text-white/25">&copy; 2026 Milon. جميع الحقوق محفوظة.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
