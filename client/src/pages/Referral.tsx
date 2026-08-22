import { useEffect } from "react";
import { useParams, useLocation } from "wouter";

/**
 * Referral redirect page
 * URL: /ref/:code
 * Redirects to landing page trial section with ref query param
 */
export default function Referral() {
  const params = useParams<{ code: string }>();
  const [, setLocation] = useLocation();

  useEffect(() => {
    // Redirect to landing page with ref param and scroll to trial section
    setLocation(`/landing?ref=${params.code}#trial`);
  }, [params.code, setLocation]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f8faf8]">
      <div className="text-center">
        <div className="animate-spin w-8 h-8 border-4 border-primary border-t-transparent rounded-full mx-auto mb-4"></div>
        <p className="text-slate-600">جاري التحويل...</p>
      </div>
    </div>
  );
}
