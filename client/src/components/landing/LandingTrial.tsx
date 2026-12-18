import { useDisplayCopy } from "@/lib/displayCopy";
import { ArrowLeft, Check, Clock3, CreditCard, ShieldCheck } from "lucide-react";
import { Link } from "wouter";

const benefits = [
  { icon: Clock3, label: "3 خطوات قصيرة" },
  { icon: CreditCard, label: "بدون بطاقة دفع" },
  { icon: ShieldCheck, label: "دخول مباشر وآمن" },
];

export default function LandingTrial() {
  const uiCopy = useDisplayCopy();
  return (
    <div className="bg-[linear-gradient(180deg,#fbfaf8,#f6f1e9)] px-5 py-20 md:py-28">
      <div className="mx-auto max-w-[1040px] overflow-hidden rounded-[34px] border border-[#112b4f]/[0.07] bg-white shadow-[0_28px_90px_rgba(17,43,79,0.10)]">
        <div className="grid items-stretch lg:grid-cols-[1.1fr_0.9fr]">
          <div className="p-7 sm:p-10 lg:p-12">
            <div className="mb-5 inline-flex items-center gap-2 text-xs font-black text-[#d96d16]">
              <span className="h-2 w-2 rounded-full bg-[#e67e22]" aria-hidden="true" />{uiCopy("ابدأ دون انتظار موافقة")}</div>
            <h2 className="max-w-[560px] text-[30px] font-black leading-[1.35] tracking-[-0.04em] text-[#112b4f] sm:text-[40px]">{uiCopy("أنشئ حسابك ومتجرك خلال دقائق")}</h2>
            <p className="mt-4 max-w-[570px] text-sm font-medium leading-7 text-[#657386] sm:text-base">{uiCopy("فصلنا التسجيل إلى خطوات كبيرة وواضحة. اكتب معلوماتك، عرّف متجرك، ثم اختر البريد وكلمة المرور للدخول مباشرة.")}</p>

            <div className="mt-7 grid gap-3 sm:grid-cols-3">
              {benefits.map(({ icon: Icon, label }) => (
                <div key={label} className="flex items-center gap-3 rounded-2xl bg-[#f8f5f0] p-4 text-sm font-extrabold text-[#112b4f]">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#d96d16] shadow-sm">
                    <Icon className="h-4 w-4" />
                  </span>
                  {label}
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col justify-center bg-[#112b4f] p-7 text-white sm:p-10 lg:p-12">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e67e22] shadow-[0_12px_28px_rgba(230,126,34,0.28)]">
              <Check className="h-6 w-6" strokeWidth={2.4} />
            </div>
            <p className="mt-5 text-xs font-extrabold text-[#f2a560]">{uiCopy("3 أيام مجاناً (72 ساعة)")}</p>
            <h3 className="mt-2 text-2xl font-black tracking-[-0.03em]">{uiCopy("جرّب Milon بكامل وضوحه")}</h3>
            <p className="mt-3 text-sm font-medium leading-7 text-white/60">{uiCopy("لا نطلب معلومات دفع. حسابك يصبح جاهزاً فور اكتمال التسجيل.")}</p>
            <Link href="/register" className="mt-7 inline-flex min-h-13 items-center justify-center gap-2 rounded-2xl bg-white px-6 py-3 text-sm font-extrabold text-[#112b4f] shadow-[0_14px_30px_rgba(0,0,0,0.14)] outline-none transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[0_18px_38px_rgba(0,0,0,0.19)] focus-visible:ring-2 focus-visible:ring-[#f2a560] focus-visible:ring-offset-2 focus-visible:ring-offset-[#112b4f] active:scale-[0.98]">{uiCopy("ابدأ إنشاء الحساب")}<ArrowLeft className="h-4 w-4" />
            </Link>
            <p className="mt-4 text-center text-xs font-medium text-white/45">{uiCopy("لديك حساب؟ ")}<Link href="/login" className="font-extrabold text-white underline underline-offset-4">{uiCopy("سجّل دخول")}</Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
