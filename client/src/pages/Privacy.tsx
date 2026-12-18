import * as React from "react";
import { useEffect } from "react";
import {
  PublicFooter,
  PublicHeader,
  PublicShell,
} from "@/components/public/PublicShell";
import { PublicLocaleProvider, usePublicLocale } from "@/components/public/PublicLocale";
import {
  LegalPageLayout,
  type LegalSection,
} from "@/components/landing/LegalPageLayout";
import "@/styles/public-secondary.css";

const sections: LegalSection[] = [
  {
    id: "collection",
    title: "المعلومات التي نجمعها",
    content: (
      <>
        <p>نجمع المعلومات التالية عند استخدامك للمنصة:</p>
        <ul>
          <li>
            <strong style={{ color: "var(--milon-ink, var(--public-ink))" }}>معلومات الحساب:</strong> الاسم،
            اسم المستخدم، رقم الهاتف، اسم المتجر.
          </li>
          <li>
            <strong style={{ color: "var(--milon-ink, var(--public-ink))" }}>بيانات الأعمال:</strong>{" "}
            المبيعات، المخزون، الفواتير، بيانات العملاء والموردين.
          </li>
          <li>
            <strong style={{ color: "var(--milon-ink, var(--public-ink))" }}>بيانات الاستخدام:</strong> سجلات
            الدخول، الإجراءات المتخذة، عنوان <bdi dir="ltr">IP</bdi>.
          </li>
          <li>
            <strong style={{ color: "var(--milon-ink, var(--public-ink))" }}>بيانات الجهاز:</strong> نوع
            المتصفح، نظام التشغيل، دقة الشاشة.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "usage",
    title: "كيف نستخدم معلوماتك",
    content: (
      <ul>
        <li>تقديم وتحسين خدمات المنصة.</li>
        <li>إرسال إشعارات مهمة حول حسابك واشتراكك.</li>
        <li>تحليل أنماط الاستخدام لتحسين تجربة المستخدم.</li>
        <li>حماية أمن الحسابات ومنع الاحتيال.</li>
        <li>الامتثال للمتطلبات القانونية.</li>
      </ul>
    ),
  },
  {
    id: "protection",
    title: "حماية البيانات",
    content: (
      <>
        <p>نتخذ إجراءات أمنية صارمة لحماية بياناتك:</p>
        <ul>
          <li>تشفير البيانات أثناء النقل باستخدام <bdi dir="ltr">TLS/SSL</bdi>.</li>
          <li>تشفير كلمات المرور باستخدام <bdi dir="ltr">bcrypt</bdi>.</li>
          <li>نسخ احتياطي يومي تلقائي للبيانات.</li>
          <li>فصل بيانات كل متجر عن الآخر (<bdi dir="ltr">Multi-tenant isolation</bdi>).</li>
          <li>مراقبة أمنية مستمرة ونظام كشف التسلل.</li>
          <li>تقييد الوصول بناءً على الأدوار والصلاحيات.</li>
        </ul>
      </>
    ),
  },
  {
    id: "sharing",
    title: "مشاركة البيانات",
    content: (
      <>
        <p>
          <strong style={{ color: "var(--milon-ink, var(--public-ink))" }}>لا نبيع بياناتك أبداً.</strong> قد
          نشارك معلومات محدودة فقط في الحالات التالية:
        </p>
        <ul>
          <li>بموافقتك الصريحة.</li>
          <li>للامتثال لأمر قضائي أو متطلب قانوني.</li>
          <li>
            مع مزودي الخدمة الموثوقين (استضافة، تخزين سحابي) بموجب اتفاقيات
            سرية.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "rights",
    title: "حقوقك",
    content: (
      <ul>
        <li>
          <strong style={{ color: "var(--milon-ink, var(--public-ink))" }}>الوصول:</strong> يمكنك طلب نسخة من
          جميع بياناتك.
        </li>
        <li>
          <strong style={{ color: "var(--milon-ink, var(--public-ink))" }}>التصدير:</strong> يمكنك تصدير
          بياناتك في أي وقت عبر ميزة النسخ الاحتياطي.
        </li>
        <li>
          <strong style={{ color: "var(--milon-ink, var(--public-ink))" }}>الحذف:</strong> يمكنك طلب حذف حسابك
          وبياناتك بالكامل.
        </li>
        <li>
          <strong style={{ color: "var(--milon-ink, var(--public-ink))" }}>التصحيح:</strong> يمكنك تعديل
          معلوماتك الشخصية في أي وقت.
        </li>
      </ul>
    ),
  },
  {
    id: "cookies",
    title: "ملفات تعريف الارتباط (Cookies)",
    content: (
      <p>
        نستخدم ملفات تعريف الارتباط الضرورية فقط لتشغيل الخدمة (جلسة تسجيل
        الدخول). لا نستخدم ملفات تعريف ارتباط إعلانية أو تتبعية من أطراف ثالثة.
      </p>
    ),
  },
  {
    id: "retention",
    title: "الاحتفاظ بالبيانات",
    content: (
      <ul>
        <li>نحتفظ ببياناتك طوال فترة اشتراكك النشط.</li>
        <li>
          بعد إلغاء الاشتراك، نحتفظ بالبيانات لمدة 90 يوماً ثم نحذفها نهائياً.
        </li>
        <li>سجلات الأمان تُحفظ لمدة 12 شهراً.</li>
      </ul>
    ),
  },
  {
    id: "updates",
    title: "التحديثات",
    content: (
      <p>
        قد نحدّث سياسة الخصوصية هذه من وقت لآخر. سنخطرك بأي تغييرات جوهرية عبر
        إشعار في النظام أو البريد الإلكتروني.
      </p>
    ),
  },
  {
    id: "contact",
    title: "التواصل",
    content: (
      <p>
        لأي استفسارات حول سياسة الخصوصية أو بياناتك، تواصل معنا عبر قنوات الدعم
        المتاحة في المنصة.
      </p>
    ),
  },
];

export function PrivacyDocument() {
  const { locale, text } = usePublicLocale();

  return (
    <div data-milon-page="Privacy">
      {locale !== "ar" && (
        <p className="secondary-container milon-v8-state" lang={locale} dir={locale === "ckb" ? "rtl" : "ltr"} role="note">
          {text("هذه الوثيقة القانونية متاحة باللغة العربية فقط.", "This legal document is available in Arabic only.")}
        </p>
      )}
      <LegalPageLayout
        kind="privacy"
        title="سياسة الخصوصية"
        eyebrow="حماية البيانات · Milon"
        description="كيف تجمع Milon البيانات الضرورية وتحميها وتمنحك السيطرة عليها."
        lastUpdated="يوليو 2026"
        sections={sections}
      />
    </div>
  );
}

export default function Privacy() {
  useEffect(() => {
    document.title = "سياسة الخصوصية - Milon";
    if (!window.location.hash) window.scrollTo(0, 0);
  }, []);

  return (
    <PublicLocaleProvider>
      <PublicShell page="privacy" className="secondary-site milon-v8-page">
        <PublicHeader mode="secondary" activePath="/privacy" />
        <PrivacyDocument />
        <PublicFooter />
      </PublicShell>
    </PublicLocaleProvider>
  );
}
