import { Link } from "wouter";
import { BRAND_LOGO_URL } from "@shared/brand";

export default function LandingFooter() {
  return (
    <footer className="border-t border-[#e67e22]/10 bg-[#fef9f4]">
      <div className="max-w-[1200px] mx-auto px-6 py-12">
        <div className="flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="text-center md:text-right">
            <div className="flex items-center gap-2 justify-center md:justify-start">
              <img src={BRAND_LOGO_URL} alt="Milon" className="w-8 h-8 object-contain" />
              <span className="text-[16px] font-semibold text-black">Milon</span>
            </div>
            <p className="text-[13px] text-black/40 mt-1">نظام إدارة متاجر الموبايل في العراق</p>
          </div>
          <div className="flex items-center gap-6 text-[13px] text-black/45">
            <Link href="/terms"><span className="hover:text-[#e67e22] transition-colors cursor-pointer">الشروط</span></Link>
            <Link href="/privacy"><span className="hover:text-[#e67e22] transition-colors cursor-pointer">الخصوصية</span></Link>
            <Link href="/about"><span className="hover:text-[#e67e22] transition-colors cursor-pointer">من نحن</span></Link>
            <a href="https://wa.me/9647818853753" target="_blank" rel="noopener noreferrer" className="hover:text-[#e67e22] transition-colors">تواصل معنا</a>
          </div>
        </div>
        <div className="mt-8 pt-6 border-t border-[#e67e22]/10 text-center">
          <p className="text-[12px] text-black/30">&copy; 2026 Milon. جميع الحقوق محفوظة.</p>
        </div>
      </div>
    </footer>
  );
}
