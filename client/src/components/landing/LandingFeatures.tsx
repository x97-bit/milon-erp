import { useDisplayCopy } from "@/lib/displayCopy";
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
  const uiCopy = useDisplayCopy();
  return (
    <div className="bg-[#fbfaf8] py-20 md:py-28">
      <div className="max-w-[1200px] mx-auto px-6">
        <div className="text-center mb-14">
          <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-[#e67e22]" aria-hidden="true" />
          <h2 className="mb-3 text-[30px] font-black tracking-[-0.035em] text-[#112b4f] md:text-[40px]">{uiCopy("كل ما تحتاجه في مكان واحد")}</h2>
          <p className="mx-auto max-w-[470px] text-[15px] font-medium leading-7 text-[#607083]">{uiCopy("أدوات مصممة خصيصاً لمتاجر الموبايل")}</p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {features.map(({ icon: Icon, title, desc }) => (
            <div key={title} className="group rounded-[24px] border border-[#112b4f]/[0.06] bg-white/90 p-5 shadow-[0_10px_28px_rgba(17,43,79,0.045)] transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-1 hover:border-[#e67e22]/20 hover:shadow-[0_18px_38px_rgba(17,43,79,0.08)]">
              <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#fff0e4] text-[#d96d16] ring-1 ring-[#e67e22]/[0.08] transition-transform duration-200 group-hover:scale-[1.04]">
                <Icon className="h-5 w-5" />
              </div>
              <h3 className="mb-2 text-[16px] font-extrabold text-[#112b4f]">{title}</h3>
              <p className="text-[13px] font-medium leading-6 text-[#667588]">{desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
