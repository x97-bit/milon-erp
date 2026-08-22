/**
 * Terms of Service - شروط الخدمة
 */
import { useEffect } from "react";
import { Link } from "wouter";
import { ArrowRight } from "lucide-react";

export default function Terms() {
  useEffect(() => {
    document.title = "شروط الخدمة - Milon";
    window.scrollTo(0, 0);
  }, []);

  return (
    <div className="min-h-screen bg-[#0a0e1a] text-white">
      {/* Header */}
      <div className="border-b border-white/10 bg-[#0a0e1a]/80 backdrop-blur-xl sticky top-0 z-40">
        <div className="container mx-auto px-6 py-4 flex items-center justify-between">
          <Link href="/">
            <button className="flex items-center gap-2 text-white/70 hover:text-white transition-colors text-sm">
              <ArrowRight className="w-4 h-4" />
              العودة للرئيسية
            </button>
          </Link>
          <h1 className="text-lg font-bold">شروط الخدمة</h1>
        </div>
      </div>

      {/* Content */}
      <div className="container mx-auto px-6 py-12 max-w-4xl">
        <div className="prose prose-invert prose-lg max-w-none space-y-8">
          <div className="text-center mb-12">
            <h1 className="text-3xl font-bold mb-2">شروط الخدمة</h1>
            <p className="text-white/50 text-sm">آخر تحديث: يوليو 2026</p>
          </div>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">1. مقدمة</h2>
            <p className="text-white/80 leading-relaxed">
              مرحباً بك في منصة Milon لإدارة متاجر الموبايل. باستخدامك لهذه المنصة، فإنك توافق على الالتزام بشروط الخدمة التالية. يرجى قراءتها بعناية قبل استخدام الخدمة.
            </p>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">2. وصف الخدمة</h2>
            <p className="text-white/80 leading-relaxed">
              Milon هو نظام إدارة موارد المؤسسات (ERP) مصمم خصيصاً لمتاجر وشركات الموبايل في العراق. يشمل النظام إدارة المبيعات، المخزون، الموردين، الصيانة، الأقساط، الموارد البشرية، والتقارير المالية.
            </p>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">3. التسجيل والحساب</h2>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li>يجب أن تكون بعمر 18 سنة أو أكثر لاستخدام الخدمة.</li>
              <li>أنت مسؤول عن الحفاظ على سرية بيانات تسجيل الدخول الخاصة بك.</li>
              <li>يجب تقديم معلومات صحيحة ودقيقة عند التسجيل.</li>
              <li>يحق لنا إيقاف أو حذف حسابك في حال مخالفة هذه الشروط.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">4. الاشتراك والدفع</h2>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li>تبدأ الخدمة بفترة تجريبية مجانية مدتها 7 أيام.</li>
              <li>بعد انتهاء الفترة التجريبية، يتطلب الاستمرار اشتراكاً سنوياً بقيمة 75,000 دينار عراقي.</li>
              <li>الاشتراك غير قابل للاسترداد بعد 14 يوماً من تاريخ الدفع.</li>
              <li>يحق لنا تعديل أسعار الاشتراك مع إشعار مسبق قبل 30 يوماً.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">5. استخدام الخدمة</h2>
            <p className="text-white/80 leading-relaxed">يُحظر عليك:</p>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li>استخدام الخدمة لأي غرض غير قانوني.</li>
              <li>محاولة اختراق أو تعطيل النظام أو خوادمه.</li>
              <li>مشاركة حسابك مع أطراف غير مصرح لها.</li>
              <li>نسخ أو إعادة توزيع أي جزء من البرنامج.</li>
              <li>إدخال بيانات مزيفة أو مضللة بشكل متعمد.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">6. البيانات والملكية</h2>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li>بياناتك التجارية تبقى ملكاً لك بالكامل.</li>
              <li>يحق لك تصدير بياناتك في أي وقت عبر ميزة النسخ الاحتياطي.</li>
              <li>نحتفظ بحق حذف البيانات بعد 90 يوماً من إلغاء الاشتراك.</li>
              <li>لا نبيع أو نشارك بياناتك مع أطراف ثالثة.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">7. حدود المسؤولية</h2>
            <p className="text-white/80 leading-relaxed">
              نبذل قصارى جهدنا لتوفير خدمة مستقرة وآمنة، لكننا لا نتحمل المسؤولية عن:
            </p>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li>أي خسائر ناتجة عن انقطاع الخدمة المؤقت.</li>
              <li>أخطاء في إدخال البيانات من قبل المستخدم.</li>
              <li>أي أضرار غير مباشرة ناتجة عن استخدام الخدمة.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">8. التعديلات</h2>
            <p className="text-white/80 leading-relaxed">
              يحق لنا تعديل هذه الشروط في أي وقت. سيتم إشعارك بأي تغييرات جوهرية عبر البريد الإلكتروني أو إشعار داخل النظام قبل 15 يوماً من تطبيقها.
            </p>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">9. التواصل</h2>
            <p className="text-white/80 leading-relaxed">
              للاستفسارات حول شروط الخدمة، يمكنك التواصل معنا عبر صفحة "من نحن" أو من خلال قنوات الدعم المتاحة في النظام.
            </p>
          </section>

          <div className="border-t border-white/10 pt-8 mt-12 text-center">
            <p className="text-white/40 text-sm">
              © 2026 Milon. جميع الحقوق محفوظة.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
