export default function LandingHighlights() {
  return (
    <div className="py-20 md:py-28 bg-[#fafafa] border-y border-black/[0.04]">
      <div className="max-w-[1200px] mx-auto px-6">
        <div className="text-center mb-14">
          <h2 className="text-[28px] md:text-[36px] font-bold text-black tracking-tight mb-3">لماذا Milon؟</h2>
          <p className="text-[15px] text-black/45 max-w-[440px] mx-auto">مصمم للسوق العراقي بفهم عميق لاحتياجات المتاجر</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-12">
          <div className="text-center">
            <div className="text-[42px] font-bold text-[#e67e22] mb-2">30</div>
            <div className="text-[13px] text-black/40 font-medium">ثانية لتسجيل بيعة كاملة</div>
          </div>
          <div className="text-center">
            <div className="text-[42px] font-bold text-[#e67e22] mb-2">100%</div>
            <div className="text-[13px] text-black/40 font-medium">عربي بالكامل — مصمم لك</div>
          </div>
          <div className="text-center">
            <div className="text-[42px] font-bold text-[#e67e22] mb-2">24/7</div>
            <div className="text-[13px] text-black/40 font-medium">متاح من أي مكان وأي جهاز</div>
          </div>
        </div>
        <div className="mt-16 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="p-6 rounded-xl bg-white border border-black/[0.04]">
            <h3 className="text-[16px] font-semibold text-black mb-2">سهل الاستخدام</h3>
            <p className="text-[14px] text-black/40 leading-relaxed">واجهة بسيطة وواضحة — لا تحتاج تدريب. ابدأ العمل من أول يوم.</p>
          </div>
          <div className="p-6 rounded-xl bg-white border border-black/[0.04]">
            <h3 className="text-[16px] font-semibold text-black mb-2">آمن وموثوق</h3>
            <p className="text-[14px] text-black/40 leading-relaxed">بياناتك مشفرة ومحمية. نسخ احتياطي تلقائي يومياً.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
