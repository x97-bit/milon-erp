import * as React from "react";
import { useEffect } from "react";
import {
  PublicFooter,
  PublicHeader,
  PublicShell,
} from "@/components/public/PublicShell";
import {
  PublicLocaleProvider,
  usePublicLocale,
} from "@/components/public/PublicLocale";
import {
  LegalPageLayout,
  type LegalSection,
} from "@/components/landing/LegalPageLayout";
import "@/styles/public-secondary.css";

function TrialClause() {
  const { language, locale, text } = usePublicLocale();
  return (
    <li lang={locale} dir={language === "ar" ? "rtl" : "ltr"}>
      {text(
        "تبدأ الخدمة بفترة تجريبية مجانية مدتها 3 أيام (72 ساعة).",
        "The service starts with a free trial lasting 3 days (72 hours)."
      )}
    </li>
  );
}

const sections: LegalSection[] = [
  {
    id: "introduction",
    title: "مقدمة",
    content: (
      <p>
        مرحباً بك في منصة Milon لإدارة متاجر الموبايل. باستخدامك لهذه المنصة،
        فإنك توافق على الالتزام بشروط الخدمة التالية. يرجى قراءتها بعناية قبل
        استخدام الخدمة.
      </p>
    ),
  },
  {
    id: "service",
    title: "وصف الخدمة",
    content: (
      <p>
        Milon هو نظام إدارة موارد المؤسسات (ERP) مصمم خصيصاً لمتاجر وشركات
        الموبايل. يشمل النظام إدارة المبيعات، المخزون، الموردين،
        الصيانة، الأقساط، الموارد البشرية، والتقارير المالية.
      </p>
    ),
  },
  {
    id: "account",
    title: "التسجيل والحساب",
    content: (
      <ul className="list-inside list-disc space-y-2">
        <li>يجب أن تكون بعمر 18 سنة أو أكثر لاستخدام الخدمة.</li>
        <li>أنت مسؤول عن الحفاظ على سرية بيانات تسجيل الدخول الخاصة بك.</li>
        <li>يجب تقديم معلومات صحيحة ودقيقة عند التسجيل.</li>
        <li>يحق لنا إيقاف أو حذف حسابك في حال مخالفة هذه الشروط.</li>
      </ul>
    ),
  },
  {
    id: "subscription",
    title: "الاشتراك والدفع",
    content: (
      <ul className="list-inside list-disc space-y-2">
        <TrialClause />
        <li>الاشتراك غير قابل للاسترداد بعد 14 يوماً من تاريخ الدفع.</li>
      </ul>
    ),
  },
  {
    id: "usage",
    title: "استخدام الخدمة",
    content: (
      <>
        <p>يُحظر عليك:</p>
        <ul className="list-inside list-disc space-y-2">
          <li>استخدام الخدمة لأي غرض غير قانوني.</li>
          <li>محاولة اختراق أو تعطيل النظام أو خوادمه.</li>
          <li>مشاركة حسابك مع أطراف غير مصرح لها.</li>
          <li>نسخ أو إعادة توزيع أي جزء من البرنامج.</li>
          <li>إدخال بيانات مزيفة أو مضللة بشكل متعمد.</li>
        </ul>
      </>
    ),
  },
  {
    id: "data",
    title: "البيانات والملكية",
    content: (
      <ul className="list-inside list-disc space-y-2">
        <li>بياناتك التجارية تبقى ملكاً لك بالكامل.</li>
        <li>يحق لك تصدير بياناتك في أي وقت عبر ميزة النسخ الاحتياطي.</li>
        <li>نحتفظ بحق حذف البيانات بعد 90 يوماً من إلغاء الاشتراك.</li>
        <li>لا نبيع أو نشارك بياناتك مع أطراف ثالثة.</li>
      </ul>
    ),
  },
  {
    id: "liability",
    title: "حدود المسؤولية",
    content: (
      <>
        <p>
          نبذل قصارى جهدنا لتوفير خدمة مستقرة وآمنة، لكننا لا نتحمل المسؤولية
          عن:
        </p>
        <ul className="list-inside list-disc space-y-2">
          <li>أي خسائر ناتجة عن انقطاع الخدمة المؤقت.</li>
          <li>أخطاء في إدخال البيانات من قبل المستخدم.</li>
          <li>أي أضرار غير مباشرة ناتجة عن استخدام الخدمة.</li>
        </ul>
      </>
    ),
  },
  {
    id: "changes",
    title: "التعديلات",
    content: (
      <p>
        يحق لنا تعديل هذه الشروط في أي وقت. سيتم إشعارك بأي تغييرات جوهرية عبر
        البريد الإلكتروني أو إشعار داخل النظام قبل 15 يوماً من تطبيقها.
      </p>
    ),
  },
  {
    id: "contact",
    title: "التواصل",
    content: (
      <p>
        للاستفسارات حول شروط الخدمة، يمكنك التواصل معنا عبر صفحة &quot;<a
          href="/about"
          className="rounded-sm text-[var(--milon-action)] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--milon-focus)]"
        >من نحن</a>&quot; أو من خلال قنوات الدعم المتاحة في النظام.
      </p>
    ),
  },
];

export function TermsDocument() {
  const { locale, text } = usePublicLocale();
  return <>
        {locale !== "ar" ? (
          <div className="secondary-container mt-6" lang={locale} dir={locale === "ckb" ? "rtl" : "ltr"}>
            <p
              role="note"
              className="milon-v8-state rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4 text-base leading-relaxed text-[var(--milon-ink)]"
            >
              {text(
                "هذه الوثيقة متاحة باللغة العربية فقط.",
                "The trial clause is available in English. The rest of this document is available in Arabic only."
              )}
            </p>
          </div>
        ) : null}
        <LegalPageLayout
          kind="terms"
          title="شروط الخدمة"
          eyebrow="وثيقة قانونية · Milon"
          description="الإطار الواضح والمنظم لاستخدام منصة Milon وخدماتها."
          lastUpdated="يوليو 2026"
          sections={sections}
        />
  </>;
}

function TermsContent() {
  const { text } = usePublicLocale();

  useEffect(() => {
    document.title = "شروط الخدمة - Milon";
    // Keep native legal-section anchors intact on direct entry.
    if (!window.location.hash) window.scrollTo(0, 0);
  }, []);

  return (
    <PublicShell page="terms" className="secondary-site">
      <PublicHeader mode="secondary" activePath="/terms" />
      <div data-milon-page="Terms" className="milon-v8-page min-w-0">
        <TermsDocument />
      </div>
      <PublicFooter />
    </PublicShell>
  );
}

export default function Terms() {
  return (
    <PublicLocaleProvider>
      <TermsContent />
    </PublicLocaleProvider>
  );
}
