import { useDisplayCopy } from "@/lib/displayCopy";
import { Link } from "wouter";

import { MilonBrand } from "@/components/branding/MilonBrand";

export default function LandingFooter() {
  const uiCopy = useDisplayCopy();
  return (
    <footer className="border-t border-white/[0.06] bg-[#0d2340] text-white">
      <div className="max-w-[1200px] mx-auto px-6 py-12">
        <div className="flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="text-center md:text-right">
            <div className="flex justify-center md:justify-start">
              <MilonBrand inverted compact />
            </div>
            <p className="mt-3 text-[13px] font-medium text-white/45">{uiCopy("نظام إدارة متاجر الموبايل")}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-[13px] font-bold text-white/50">
            <Link href="/terms"><span className="cursor-pointer transition-colors hover:text-[#f0a15a]">{uiCopy("الشروط")}</span></Link>
            <Link href="/privacy"><span className="cursor-pointer transition-colors hover:text-[#f0a15a]">{uiCopy("الخصوصية")}</span></Link>
            <Link href="/about"><span className="cursor-pointer transition-colors hover:text-[#f0a15a]">{uiCopy("من نحن")}</span></Link>
            <a href="https://wa.me/9647818853753" target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-[#f0a15a]">{uiCopy("تواصل معنا")}</a>
          </div>
        </div>
        <div className="mt-8 border-t border-white/[0.07] pt-6 text-center">
          <p className="text-[12px] font-medium text-white/30">{uiCopy("© 2026 Milon. جميع الحقوق محفوظة.")}</p>
        </div>
      </div>
    </footer>
  );
}
