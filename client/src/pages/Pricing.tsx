/**
 * Pricing Page — Apple/Notion Clean Minimal
 * Single annual subscription plan at 75,000 IQD
 */

import { useEffect } from "react";
import { Link } from "wouter";
import { Check, ArrowRight } from "lucide-react";
import { BRAND_LOGO_URL } from "@shared/brand";

function usePricingMeta() {
  useEffect(() => {
    document.title = "الأسعار - Milon | اشتراك سنوي 75,000 دينار";
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute("content", "اشترك في Milon بسعر 75,000 دينار عراقي سنوياً واحصل على نظام إدارة متكامل لمحل الموبايل.");
    return () => { document.title = "Milon - نظام إدارة شركات الموبايل"; };
  }, []);
}

const features = [
  "إدارة المبيعات والفواتير",
  "تتبع المخزون وIMEI",
  "إدارة الموردين والمشتريات",
  "نظام الصيانة الداخلية والخارجية",
  "الأقساط والديون",
  "إدارة الموظفين والرواتب",
  "الضمانات وتتبعها",
  "التقارير المالية الشاملة",
  "القاصة ودفتر اليومية",
  "كشوفات حساب العملاء والموردين",
  "نظام التوصيل وتسوية الحسابات",
  "نسخ احتياطي تلقائي يومي",
  "دعم فني عبر واتساب",
  "تحديثات مجانية مستمرة",
];

const faqs = [
  { q: "هل يوجد فترة تجريبية؟", a: "نعم، 14 يوم مجاناً بكل الميزات بدون بطاقة ائتمان." },
  { q: "ما هي طرق الدفع المتاحة؟", a: "نقد، تحويل مصرفي، أو زين كاش." },
  { q: "هل يمكنني إلغاء الاشتراك؟", a: "نعم، يمكنك إلغاء الاشتراك في أي وقت بدون رسوم إضافية." },
  { q: "هل البيانات آمنة؟", a: "نعم، جميع البيانات مشفرة بتشفير AES-256 مع نسخ احتياطي يومي." },
  { q: "هل يعمل على الموبايل؟", a: "نعم، النظام متجاوب ويعمل على جميع الأجهزة بدون تطبيق." },
];

export default function Pricing() {
  usePricingMeta();

  return (
    <div className="min-h-screen bg-white" dir="rtl">
      {/* Header */}
      <header className="border-b border-black/[0.04]">
        <div className="max-w-[1200px] mx-auto px-6 h-14 flex items-center justify-between">
          <Link href="/"><span className="flex items-center gap-2 cursor-pointer"><img src={BRAND_LOGO_URL} alt="Milon" className="w-8 h-8 object-contain" /><span className="text-[18px] font-semibold text-black">Milon</span></span></Link>
          <Link href="/login"><span className="text-[14px] text-black/50 hover:text-black cursor-pointer">تسجيل الدخول</span></Link>
        </div>
      </header>

      {/* Hero */}
      <section className="pt-16 pb-20 md:pt-24 md:pb-28">
        <div className="max-w-[600px] mx-auto px-6 text-center">
          <h1 className="text-[32px] md:text-[42px] font-bold text-black tracking-tight mb-4">سعر بسيط وشفاف</h1>
          <p className="text-[16px] text-black/45 mb-12">كل الميزات في اشتراك واحد — بدون رسوم مخفية</p>

          {/* Price Card */}
          <div className="border border-black/[0.08] rounded-2xl p-8 md:p-10 text-center">
            <div className="mb-6">
              <div className="text-[48px] md:text-[56px] font-bold text-black leading-none">75,000</div>
              <div className="text-[15px] text-black/40 mt-2">دينار عراقي / سنوياً</div>
            </div>

            <Link href="/register">
              <button className="w-full bg-[#e67e22] text-white text-[15px] font-medium py-3.5 rounded-lg hover:bg-[#d35400] transition-colors inline-flex items-center justify-center gap-2 mb-4">
                ابدأ تجربة مجانية — 14 يوم
                <ArrowRight className="w-4 h-4" />
              </button>
            </Link>
            <p className="text-[12px] text-black/30">بدون بطاقة ائتمان • إلغاء في أي وقت</p>

            {/* Features List */}
            <div className="mt-8 pt-8 border-t border-black/[0.04] text-right">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {features.map((f) => (
                  <div key={f} className="flex items-center gap-2.5">
                    <Check className="w-4 h-4 text-[#e67e22] flex-shrink-0" />
                    <span className="text-[13px] text-black/60">{f}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-16 md:py-20 bg-[#fafafa] border-t border-black/[0.04]">
        <div className="max-w-[600px] mx-auto px-6">
          <h2 className="text-[24px] font-bold text-black text-center mb-10">أسئلة شائعة</h2>
          <div className="space-y-4">
            {faqs.map(({ q, a }) => (
              <div key={q} className="p-5 rounded-xl bg-white border border-black/[0.04]">
                <h3 className="text-[14px] font-semibold text-black mb-1.5">{q}</h3>
                <p className="text-[13px] text-black/45 leading-relaxed">{a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-black/[0.04] py-8">
        <div className="max-w-[1200px] mx-auto px-6 text-center">
          <p className="text-[12px] text-black/30">&copy; 2024 Milon. جميع الحقوق محفوظة.</p>
        </div>
      </footer>
    </div>
  );
}
