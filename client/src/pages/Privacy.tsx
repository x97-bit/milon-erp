/**
 * Privacy Policy - سياسة الخصوصية
 */
import { useEffect } from "react";
import { Link } from "wouter";
import { ArrowRight } from "lucide-react";

export default function Privacy() {
  useEffect(() => {
    document.title = "سياسة الخصوصية - Milon";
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
          <h1 className="text-lg font-bold">سياسة الخصوصية</h1>
        </div>
      </div>

      {/* Content */}
      <div className="container mx-auto px-6 py-12 max-w-4xl">
        <div className="prose prose-invert prose-lg max-w-none space-y-8">
          <div className="text-center mb-12">
            <h1 className="text-3xl font-bold mb-2">سياسة الخصوصية</h1>
            <p className="text-white/50 text-sm">آخر تحديث: يوليو 2026</p>
          </div>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">1. المعلومات التي نجمعها</h2>
            <p className="text-white/80 leading-relaxed">نجمع المعلومات التالية عند استخدامك للمنصة:</p>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li><strong>معلومات الحساب:</strong> الاسم، اسم المستخدم، رقم الهاتف، اسم المتجر.</li>
              <li><strong>بيانات الأعمال:</strong> المبيعات، المخزون، الفواتير، بيانات العملاء والموردين.</li>
              <li><strong>بيانات الاستخدام:</strong> سجلات الدخول، الإجراءات المتخذة، عنوان IP.</li>
              <li><strong>بيانات الجهاز:</strong> نوع المتصفح، نظام التشغيل، دقة الشاشة.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">2. كيف نستخدم معلوماتك</h2>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li>تقديم وتحسين خدمات المنصة.</li>
              <li>إرسال إشعارات مهمة حول حسابك واشتراكك.</li>
              <li>تحليل أنماط الاستخدام لتحسين تجربة المستخدم.</li>
              <li>حماية أمن الحسابات ومنع الاحتيال.</li>
              <li>الامتثال للمتطلبات القانونية.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">3. حماية البيانات</h2>
            <p className="text-white/80 leading-relaxed">نتخذ إجراءات أمنية صارمة لحماية بياناتك:</p>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li>تشفير البيانات أثناء النقل باستخدام TLS/SSL.</li>
              <li>تشفير كلمات المرور باستخدام bcrypt.</li>
              <li>نسخ احتياطي يومي تلقائي للبيانات.</li>
              <li>فصل بيانات كل متجر عن الآخر (Multi-tenant isolation).</li>
              <li>مراقبة أمنية مستمرة ونظام كشف التسلل.</li>
              <li>تقييد الوصول بناءً على الأدوار والصلاحيات.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">4. مشاركة البيانات</h2>
            <p className="text-white/80 leading-relaxed">
              <strong>لا نبيع بياناتك أبداً.</strong> قد نشارك معلومات محدودة فقط في الحالات التالية:
            </p>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li>بموافقتك الصريحة.</li>
              <li>للامتثال لأمر قضائي أو متطلب قانوني.</li>
              <li>مع مزودي الخدمة الموثوقين (استضافة، تخزين سحابي) بموجب اتفاقيات سرية.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">5. حقوقك</h2>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li><strong>الوصول:</strong> يمكنك طلب نسخة من جميع بياناتك.</li>
              <li><strong>التصدير:</strong> يمكنك تصدير بياناتك في أي وقت عبر ميزة النسخ الاحتياطي.</li>
              <li><strong>الحذف:</strong> يمكنك طلب حذف حسابك وبياناتك بالكامل.</li>
              <li><strong>التصحيح:</strong> يمكنك تعديل معلوماتك الشخصية في أي وقت.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">6. ملفات تعريف الارتباط (Cookies)</h2>
            <p className="text-white/80 leading-relaxed">
              نستخدم ملفات تعريف الارتباط الضرورية فقط لتشغيل الخدمة (جلسة تسجيل الدخول). لا نستخدم ملفات تعريف ارتباط إعلانية أو تتبعية من أطراف ثالثة.
            </p>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">7. الاحتفاظ بالبيانات</h2>
            <ul className="text-white/80 space-y-2 list-disc list-inside">
              <li>نحتفظ ببياناتك طوال فترة اشتراكك النشط.</li>
              <li>بعد إلغاء الاشتراك، نحتفظ بالبيانات لمدة 90 يوماً ثم نحذفها نهائياً.</li>
              <li>سجلات الأمان تُحفظ لمدة 12 شهراً.</li>
            </ul>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">8. التحديثات</h2>
            <p className="text-white/80 leading-relaxed">
              قد نحدّث سياسة الخصوصية هذه من وقت لآخر. سنخطرك بأي تغييرات جوهرية عبر إشعار في النظام أو البريد الإلكتروني.
            </p>
          </section>

          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-[#00bfff]">9. التواصل</h2>
            <p className="text-white/80 leading-relaxed">
              لأي استفسارات حول سياسة الخصوصية أو بياناتك، تواصل معنا عبر قنوات الدعم المتاحة في المنصة.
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
