/**
 * Public Warranty Verification Page
 * Accessible without login - customers scan QR code to verify warranty
 */
import { useState } from "react";
import { motion } from "framer-motion";
import {
  ShieldCheck,
  ShieldX,
  Search,
  Calendar,
  Smartphone,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Phone,
  MapPin,
  Store,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface VerifyResult {
  success: boolean;
  verified: boolean;
  error?: string;
  warranty?: {
    warrantyNumber: string;
    status: string;
    deviceName: string;
    deviceModel: string | null;
    deviceColor: string | null;
    warrantyType: string;
    startDate: string;
    endDate: string;
    durationDays: number;
    daysRemaining: number;
    isActive: boolean;
    conditions: string | null;
    exclusions: string | null;
  };
  store?: {
    name: string;
    phone: string | null;
    address: string | null;
  } | null;
}

const WARRANTY_TYPE_AR: Record<string, string> = {
  comprehensive: "شاملة",
  screen: "شاشة فقط",
  battery: "بطارية فقط",
  software: "سوفتوير",
  custom: "مخصصة",
};

export default function WarrantyVerify() {
  const [warrantyNumber, setWarrantyNumber] = useState("");
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  // Check URL params for auto-verify
  useState(() => {
    const params = new URLSearchParams(window.location.search);
    const wn = params.get("wn");
    if (wn) {
      setWarrantyNumber(wn);
      verifyWarranty(wn);
    }
  });

  async function verifyWarranty(number?: string) {
    const wn = number || warrantyNumber.trim();
    if (!wn) return;
    setLoading(true);
    setSearched(true);
    try {
      const res = await fetch(`/api/public/warranty/verify/${encodeURIComponent(wn)}`);
      const data = await res.json();
      setResult(data);
    } catch {
      setResult({ success: false, verified: false, error: "حدث خطأ في الاتصال" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f5f5f7] dark:bg-[#0a0a0f]" dir="rtl">
      {/* Header */}
      <div className="bg-gradient-to-b from-emerald-600/10 to-transparent py-12 px-4">
        <div className="max-w-lg mx-auto text-center">
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.3 }}
            className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-primary/10 flex items-center justify-center"
          >
            <ShieldCheck className="w-8 h-8 text-blue-500" />
          </motion.div>
          <h1 className="text-2xl font-bold text-foreground mb-2">التحقق من الضمان</h1>
          <p className="text-sm text-muted-foreground">أدخل رقم الضمان للتحقق من صلاحيتها</p>
        </div>
      </div>

      {/* Search */}
      <div className="max-w-lg mx-auto px-4 -mt-4">
        <div className="bg-card rounded-2xl border border-border/50 shadow-lg p-6">
          <div className="flex gap-2">
            <Input
              value={warrantyNumber}
              onChange={(e) => setWarrantyNumber(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && verifyWarranty()}
              placeholder="WR-2026-XXXX"
              className="h-12 rounded-xl text-center font-mono text-lg tracking-wider"
              dir="ltr"
            />
            <Button
              onClick={() => verifyWarranty()}
              disabled={loading || !warrantyNumber.trim()}
              className="h-12 px-6 rounded-xl bg-blue-600 hover:bg-primary/90 text-white"
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <Search className="w-5 h-5" />
              )}
            </Button>
          </div>
        </div>
      </div>

      {/* Result */}
      {searched && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-lg mx-auto px-4 mt-6"
        >
          {loading ? (
            <div className="bg-card rounded-2xl border border-border/50 p-8 text-center">
              <div className="w-10 h-10 border-3 border-primary/30 border-t-blue-500 rounded-full animate-spin mx-auto mb-3" />
              <p className="text-sm text-muted-foreground">جاري التحقق...</p>
            </div>
          ) : result?.verified && result.warranty ? (
            <div className="bg-card rounded-2xl border border-border/50 shadow-lg overflow-hidden">
              {/* Status Banner */}
              <div className={`p-5 text-center ${
                result.warranty.isActive
                  ? "bg-gradient-to-r from-emerald-500/10 to-emerald-600/10 border-b border-primary/20"
                  : "bg-gradient-to-r from-amber-500/10 to-amber-600/10 border-b border-amber-500/20"
              }`}>
                {result.warranty.isActive ? (
                  <>
                    <CheckCircle2 className="w-12 h-12 mx-auto mb-2 text-primary" />
                    <h2 className="text-lg font-bold text-primary dark:text-primary">الضمان سارية</h2>
                    <p className="text-sm text-primary/80 dark:text-primary/80 mt-1">
                      متبقي {result.warranty.daysRemaining} يوم
                    </p>
                  </>
                ) : (
                  <>
                    <XCircle className="w-12 h-12 mx-auto mb-2 text-red-500" />
                    <h2 className="text-lg font-bold text-red-600 dark:text-red-400">
                      {result.warranty.status === "voided" ? "الضمان ملغاة" : "الضمان منتهية"}
                    </h2>
                  </>
                )}
              </div>

              {/* Warranty Details */}
              <div className="p-5 space-y-4">
                <div className="flex items-center gap-3 p-3 bg-muted/30 rounded-xl">
                  <ShieldCheck className="w-5 h-5 text-blue-500 shrink-0" />
                  <div>
                    <p className="text-xs text-muted-foreground">رقم الضمان</p>
                    <p className="font-mono font-bold text-sm" dir="ltr">{result.warranty.warrantyNumber}</p>
                  </div>
                </div>

                <div className="flex items-center gap-3 p-3 bg-muted/30 rounded-xl">
                  <Smartphone className="w-5 h-5 text-purple-500 shrink-0" />
                  <div>
                    <p className="text-xs text-muted-foreground">الجهاز</p>
                    <p className="font-semibold text-sm">
                      {result.warranty.deviceName}
                      {result.warranty.deviceModel && ` - ${result.warranty.deviceModel}`}
                      {result.warranty.deviceColor && ` (${result.warranty.deviceColor})`}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="flex items-center gap-2 p-3 bg-muted/30 rounded-xl">
                    <Calendar className="w-4 h-4 text-primary shrink-0" />
                    <div>
                      <p className="text-[10px] text-muted-foreground">تاريخ البدء</p>
                      <p className="font-medium text-xs">{result.warranty.startDate}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 p-3 bg-muted/30 rounded-xl">
                    <Clock className="w-4 h-4 text-red-500 shrink-0" />
                    <div>
                      <p className="text-[10px] text-muted-foreground">تاريخ الانتهاء</p>
                      <p className="font-medium text-xs">{result.warranty.endDate}</p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 p-3 bg-muted/30 rounded-xl">
                  <ShieldCheck className="w-5 h-5 text-amber-500 shrink-0" />
                  <div>
                    <p className="text-xs text-muted-foreground">نوع الضمان</p>
                    <p className="font-semibold text-sm">{WARRANTY_TYPE_AR[result.warranty.warrantyType] || result.warranty.warrantyType}</p>
                  </div>
                </div>

                {result.warranty.conditions && (
                  <div className="p-3 bg-primary/5 border border-primary/20 rounded-xl">
                    <p className="text-xs font-medium text-primary dark:text-primary mb-1">ما تشمله الضمان:</p>
                    <p className="text-xs text-muted-foreground">{result.warranty.conditions}</p>
                  </div>
                )}

                {result.warranty.exclusions && (
                  <div className="p-3 bg-red-500/5 border border-amber-500/20 rounded-xl">
                    <p className="text-xs font-medium text-red-600 dark:text-red-400 mb-1">الاستثناءات:</p>
                    <p className="text-xs text-muted-foreground">{result.warranty.exclusions}</p>
                  </div>
                )}

                {/* Store Info */}
                {result.store && (
                  <div className="border-t border-border/50 pt-4 mt-4">
                    <div className="flex items-center gap-3 mb-2">
                      <Store className="w-4 h-4 text-muted-foreground" />
                      <p className="text-xs font-medium text-muted-foreground">معلومات المحل</p>
                    </div>
                    <p className="font-semibold text-sm">{result.store.name}</p>
                    {result.store.phone && (
                      <p className="text-xs text-muted-foreground flex items-center gap-1 mt-1">
                        <Phone className="w-3 h-3" /> {result.store.phone}
                      </p>
                    )}
                    {result.store.address && (
                      <p className="text-xs text-muted-foreground flex items-center gap-1 mt-1">
                        <MapPin className="w-3 h-3" /> {result.store.address}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-card rounded-2xl border border-red-500/30 p-8 text-center">
              <ShieldX className="w-12 h-12 mx-auto mb-3 text-red-500 opacity-60" />
              <h2 className="text-lg font-bold text-foreground mb-1">لم يتم العثور على الضمان</h2>
              <p className="text-sm text-muted-foreground">
                {result?.error || "تأكد من رقم الضمان وحاول مرة أخرى"}
              </p>
            </div>
          )}
        </motion.div>
      )}

      {/* Footer */}
      <div className="max-w-lg mx-auto px-4 mt-8 pb-8 text-center">
        <p className="text-xs text-muted-foreground">
          يمكنك التحقق من ضمانك عن طريق مسح رمز QR الموجود على بطاقة الضمان
        </p>
      </div>
    </div>
  );
}
