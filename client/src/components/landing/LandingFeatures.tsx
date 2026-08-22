import { BarChart3, Package, Wrench, Users, CreditCard, Shield, Truck, FileText } from "lucide-react";

const features = [
  { icon: BarChart3, title: "المبيعات", desc: "تتبع كل عملية بيع مع فواتير احترافية وتقارير فورية" },
  { icon: Package, title: "المخزون", desc: "إدارة كاملة للأجهزة والإكسسوارات مع تنبيهات النقص" },
  { icon: Wrench, title: "الصيانة", desc: "تتبع طلبات الصيانة الداخلية والخارجية بكل تفاصيلها" },
  { icon: Users, title: "الموظفين", desc: "إدارة الرواتب والحضور والسلف والمكافآت" },
  { icon: CreditCard, title: "الأقساط والديون", desc: "نظام أقساط متكامل مع تتبع الدفعات والتنبيهات" },
  { icon: Shield, title: "الضمانات", desc: "تسجيل وتتبع ضمانات الأجهزة مع تنبيهات الانتهاء" },
  { icon: Truck, title: "التوصيل", desc: "إدارة شركات التوصيل وتسوية الحسابات المعلّقة" },
  { icon: FileText, title: "التقارير", desc: "تقارير مالية شاملة: أرباح، تدفق نقدي، ذمم مدينة" },
];

export default function LandingFeatures() {
  return (
    <div className="py-20 md:py-28 bg-white">
      <div className="max-w-[1200px] mx-auto px-6">
        <div className="text-center mb-14">
          <h2 className="text-[28px] md:text-[36px] font-bold text-black tracking-tight mb-3">كل ما تحتاجه في مكان واحد</h2>
          <p className="text-[15px] text-black/45 max-w-[440px] mx-auto">أدوات مصممة خصيصاً لمتاجر الموبايل في العراق</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {features.map(({ icon: Icon, title, desc }) => (
            <div key={title} className="group p-5 rounded-xl border border-black/[0.04] hover:border-[#e67e22]/20 hover:bg-[#fef9f4] transition-all duration-200">
              <div className="w-9 h-9 rounded-lg bg-[#e67e22]/[0.07] flex items-center justify-center mb-3 group-hover:bg-[#e67e22]/[0.14] transition-colors">
                <Icon className="w-[18px] h-[18px] text-[#e67e22]" />
              </div>
              <h3 className="text-[15px] font-semibold text-black mb-1.5">{title}</h3>
              <p className="text-[13px] text-black/40 leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
