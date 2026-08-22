import { useState } from "react";
import { Link } from "wouter";
import { Check, Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";

export default function LandingTrial() {
  const [formData, setFormData] = useState({ fullName: "", username: "", password: "", confirmPassword: "", storeName: "", phone: "", email: "", city: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.fullName || !formData.username || !formData.password || !formData.storeName || !formData.phone) { toast.error("يرجى ملء جميع الحقول المطلوبة"); return; }
    if (formData.password !== formData.confirmPassword) { toast.error("كلمة المرور غير متطابقة"); return; }
    if (formData.password.length < 6) { toast.error("كلمة المرور يجب أن تكون 6 أحرف على الأقل"); return; }
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/trpc/trial.register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ json: formData }) });
      const data = await res.json();
      if (data.result?.data?.json?.success) { setSubmitted(true); toast.success("تم إنشاء حسابك بنجاح!"); }
      else { toast.error(data.error?.json?.message || "حدث خطأ، حاول مرة أخرى"); }
    } catch { toast.error("حدث خطأ في الاتصال"); }
    finally { setIsSubmitting(false); }
  };

  if (submitted) {
    return (
      <div className="py-20 md:py-28 bg-white">
        <div className="max-w-[400px] mx-auto px-6 text-center">
          <div className="w-12 h-12 rounded-full bg-black/[0.04] flex items-center justify-center mx-auto mb-4"><Check className="w-5 h-5 text-black" /></div>
          <h3 className="text-[20px] font-semibold text-black mb-2">تم إنشاء حسابك بنجاح</h3>
          <p className="text-[14px] text-black/45 mb-6">يمكنك الآن تسجيل الدخول</p>
          <Link href="/login"><span className="inline-block bg-black text-white text-[14px] font-medium px-6 py-3 rounded-lg cursor-pointer">تسجيل الدخول</span></Link>
        </div>
      </div>
    );
  }

  const inputCls = "w-full px-4 py-3 rounded-lg border border-black/10 text-[14px] text-black placeholder:text-black/30 focus:outline-none focus:border-black/25 transition-colors bg-white";

  return (
    <div className="py-20 md:py-28 bg-white">
      <div className="max-w-[460px] mx-auto px-6">
        <div className="text-center mb-8">
          <h2 className="text-[24px] md:text-[28px] font-bold text-black tracking-tight mb-2">ابدأ تجربتك المجانية</h2>
          <p className="text-[14px] text-black/45">14 يوم مجاناً — بدون بطاقة ائتمان</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <input id="trial-fullname" name="fullName" type="text" placeholder="الاسم الكامل *" value={formData.fullName} onChange={(e) => setFormData({...formData, fullName: e.target.value})} className={inputCls} />
          <input id="trial-username" name="username" type="text" placeholder="اسم المستخدم * (للدخول)" value={formData.username} onChange={(e) => setFormData({...formData, username: e.target.value})} className={inputCls} dir="ltr" />
          <div className="grid grid-cols-2 gap-3">
            <div className="relative">
              <input id="trial-password" name="password" type={showPassword ? "text" : "password"} placeholder="كلمة المرور *" value={formData.password} onChange={(e) => setFormData({...formData, password: e.target.value})} className={inputCls} dir="ltr" />
              <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute left-3 top-1/2 -translate-y-1/2 text-black/25">{showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
            </div>
            <input id="trial-confirm-password" name="confirmPassword" type={showPassword ? "text" : "password"} placeholder="تأكيد كلمة المرور *" value={formData.confirmPassword} onChange={(e) => setFormData({...formData, confirmPassword: e.target.value})} className={inputCls} dir="ltr" />
          </div>
          <input id="trial-storename" name="storeName" type="text" placeholder="اسم المتجر *" value={formData.storeName} onChange={(e) => setFormData({...formData, storeName: e.target.value})} className={inputCls} />
          <input id="trial-phone" name="phone" type="tel" placeholder="رقم الهاتف *" value={formData.phone} onChange={(e) => setFormData({...formData, phone: e.target.value})} className={inputCls} />
          <div className="grid grid-cols-2 gap-3">
            <input id="trial-email" name="email" type="email" placeholder="البريد الإلكتروني" value={formData.email} onChange={(e) => setFormData({...formData, email: e.target.value})} className={inputCls} />
            <input id="trial-city" name="city" type="text" placeholder="المدينة" value={formData.city} onChange={(e) => setFormData({...formData, city: e.target.value})} className={inputCls} />
          </div>
          <button type="submit" disabled={isSubmitting} className="w-full bg-[#e67e22] text-white text-[14px] font-medium py-3 rounded-lg hover:bg-[#d35400] transition-colors disabled:opacity-50 mt-1">
            {isSubmitting ? "جاري إنشاء الحساب..." : "إنشاء حساب مجاني"}
          </button>
          <p className="text-center text-[12px] text-black/30 mt-2">لديك حساب؟ <Link href="/login"><span className="text-black/60 underline cursor-pointer">سجّل دخول</span></Link></p>
        </form>
      </div>
    </div>
  );
}
