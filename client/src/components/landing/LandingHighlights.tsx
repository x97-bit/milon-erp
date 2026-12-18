import { useDisplayCopy } from "@/lib/displayCopy";
export default function LandingHighlights() {
  const uiCopy = useDisplayCopy();
  return (
    <div className="border-y border-white/[0.06] bg-[#112b4f] py-20 text-white md:py-28">
      <div className="max-w-[1200px] mx-auto px-6">
        <div className="text-center mb-14">
          <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-[#e67e22]" aria-hidden="true" />
          <h2 className="mb-3 text-[30px] font-black tracking-[-0.035em] text-white md:text-[40px]">{uiCopy("لماذا Milon؟")}</h2>
          <p className="mx-auto max-w-[470px] text-[15px] font-medium leading-7 text-white/55">{uiCopy("مصمم للسوق العراقي بفهم عميق لاحتياجات المتاجر")}</p>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-[24px] border border-white/[0.08] bg-white/[0.04] p-7 text-center">
            <div className="mb-2 text-[44px] font-black tracking-[-0.04em] text-[#f0a15a]">30</div>
            <div className="text-[13px] font-bold text-white/55">{uiCopy("ثانية لتسجيل بيعة كاملة")}</div>
          </div>
          <div className="rounded-[24px] border border-white/[0.08] bg-white/[0.04] p-7 text-center">
            <div className="mb-2 text-[44px] font-black tracking-[-0.04em] text-[#f0a15a]">100%</div>
            <div className="text-[13px] font-bold text-white/55">{uiCopy("عربي بالكامل — مصمم لك")}</div>
          </div>
          <div className="rounded-[24px] border border-white/[0.08] bg-white/[0.04] p-7 text-center">
            <div className="mb-2 text-[44px] font-black tracking-[-0.04em] text-[#f0a15a]">24/7</div>
            <div className="text-[13px] font-bold text-white/55">{uiCopy("متاح من أي مكان وأي جهاز")}</div>
          </div>
        </div>
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-[24px] border border-white/[0.08] bg-white/[0.06] p-6">
            <h3 className="mb-2 text-[17px] font-extrabold text-white">{uiCopy("سهل الاستخدام")}</h3>
            <p className="text-[14px] font-medium leading-7 text-white/55">{uiCopy("واجهة بسيطة وواضحة — لا تحتاج تدريب. ابدأ العمل من أول يوم.")}</p>
          </div>
          <div className="rounded-[24px] border border-white/[0.08] bg-white/[0.06] p-6">
            <h3 className="mb-2 text-[17px] font-extrabold text-white">{uiCopy("آمن وموثوق")}</h3>
            <p className="text-[14px] font-medium leading-7 text-white/55">{uiCopy("بياناتك مشفرة ومحمية. نسخ احتياطي تلقائي يومياً.")}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
