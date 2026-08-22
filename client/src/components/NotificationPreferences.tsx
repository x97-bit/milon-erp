import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  Bell,
  BellOff,
  CreditCard,
  Package,
  Shield,
  Wrench,
  Banknote,
  Clock,
  MessageSquare,
  BarChart3,
  Save,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

interface NotificationPref {
  key: string;
  label: string;
  description: string;
  icon: React.ReactNode;
  enabled: boolean;
}

const DEFAULT_PREFS: Omit<NotificationPref, "enabled">[] = [
  {
    key: "installmentOverdue",
    label: "أقساط متأخرة",
    description: "تنبيه عند تأخر عميل عن موعد القسط",
    icon: <CreditCard className="w-5 h-5 text-red-500" />,
  },
  {
    key: "lowStock",
    label: "مخزون منخفض",
    description: "تنبيه عند وصول منتج للحد الأدنى أو نفاذه",
    icon: <Package className="w-5 h-5 text-orange-500" />,
  },
  {
    key: "warrantyExpiring",
    label: "ضمان ينتهي قريباً",
    description: "تنبيه قبل 7 أيام من انتهاء ضمان عميل",
    icon: <Shield className="w-5 h-5 text-purple-500" />,
  },
  {
    key: "maintenanceReady",
    label: "صيانة جاهزة",
    description: "تنبيه عند اكتمال صيانة جهاز وجاهزيته للتسليم",
    icon: <Wrench className="w-5 h-5 text-blue-500" />,
  },
  {
    key: "debtOverdue",
    label: "ديون متأخرة",
    description: "تنبيه عند تجاوز دين لموعد الاستحقاق",
    icon: <Banknote className="w-5 h-5 text-amber-500" />,
  },
  {
    key: "subscriptionExpiring",
    label: "اشتراك ينتهي قريباً",
    description: "تنبيه قبل 3 أيام من انتهاء اشتراك المتجر",
    icon: <Clock className="w-5 h-5 text-cyan-500" />,
  },
  {
    key: "supportReply",
    label: "رد على تذكرة دعم",
    description: "تنبيه عند رد الإدارة على تذكرة دعم",
    icon: <MessageSquare className="w-5 h-5 text-green-500" />,
  },
  {
    key: "dailySummary",
    label: "ملخص يومي",
    description: "ملخص نهاية اليوم بعدد المبيعات والإيرادات",
    icon: <BarChart3 className="w-5 h-5 text-indigo-500" />,
  },
];

export function NotificationPreferences() {
  const [prefs, setPrefs] = useState<Record<string, boolean>>({});
  const [hasChanges, setHasChanges] = useState(false);

  const { data: savedPrefs, isLoading } = trpc.storeNotifications.getPreferences.useQuery();
  const updatePrefsMutation = trpc.storeNotifications.updatePreferences.useMutation({
    onSuccess: () => {
      toast.success("تم حفظ إعدادات الإشعارات");
      setHasChanges(false);
    },
    onError: () => {
      toast.error("فشل حفظ الإعدادات");
    },
  });

  useEffect(() => {
    if (savedPrefs) {
      const prefMap: Record<string, boolean> = {};
      DEFAULT_PREFS.forEach((p) => {
        // Default all to true if no preference saved
        prefMap[p.key] = (savedPrefs as Record<string, unknown>)[p.key] !== false;
      });
      setPrefs(prefMap);
    } else if (!isLoading) {
      // Default all enabled
      const prefMap: Record<string, boolean> = {};
      DEFAULT_PREFS.forEach((p) => {
        prefMap[p.key] = true;
      });
      setPrefs(prefMap);
    }
  }, [savedPrefs, isLoading]);

  const togglePref = (key: string) => {
    setPrefs((prev) => ({ ...prev, [key]: !prev[key] }));
    setHasChanges(true);
  };

  const toggleAll = (enabled: boolean) => {
    const newPrefs: Record<string, boolean> = {};
    DEFAULT_PREFS.forEach((p) => {
      newPrefs[p.key] = enabled;
    });
    setPrefs(newPrefs);
    setHasChanges(true);
  };

  const handleSave = () => {
    // Pass individual boolean fields matching the backend schema
    updatePrefsMutation.mutate(prefs as any);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
      </div>
    );
  }

  const enabledCount = Object.values(prefs).filter(Boolean).length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center">
            <Bell className="w-5 h-5 text-white" />
          </div>
          <div>
            <h3 className="text-[15px] font-semibold text-gray-900 dark:text-white">إعدادات الإشعارات</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {enabledCount}/{DEFAULT_PREFS.length} نوع مفعّل
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => toggleAll(true)}
            className="text-xs h-8 rounded-lg"
          >
            <Bell className="w-3 h-3 ml-1" />
            تفعيل الكل
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => toggleAll(false)}
            className="text-xs h-8 rounded-lg"
          >
            <BellOff className="w-3 h-3 ml-1" />
            إيقاف الكل
          </Button>
        </div>
      </div>

      {/* Notification Types */}
      <div className="grid gap-3">
        {DEFAULT_PREFS.map((pref, index) => (
          <motion.div
            key={pref.key}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.03 }}
            className={`flex items-center justify-between p-3.5 rounded-xl border transition-all ${
              prefs[pref.key]
                ? "bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700"
                : "bg-gray-50 dark:bg-gray-900 border-gray-100 dark:border-gray-800 opacity-60"
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-gray-100 dark:bg-gray-700 flex items-center justify-center flex-shrink-0">
                {pref.icon}
              </div>
              <div>
                <p className="text-[13px] font-medium text-gray-900 dark:text-white">{pref.label}</p>
                <p className="text-[11px] text-gray-500 dark:text-gray-400">{pref.description}</p>
              </div>
            </div>
            <button
              onClick={() => togglePref(pref.key)}
              className={`relative w-11 h-6 rounded-full transition-colors duration-200 ${
                prefs[pref.key] ? "bg-blue-500" : "bg-gray-300 dark:bg-gray-600"
              }`}
            >
              <motion.div
                className="absolute top-0.5 w-5 h-5 bg-white rounded-full shadow-sm"
                animate={{ left: prefs[pref.key] ? "22px" : "2px" }}
                transition={{ type: "spring", stiffness: 500, damping: 30 }}
              />
            </button>
          </motion.div>
        ))}
      </div>

      {/* Save Button */}
      {hasChanges && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <Button
            onClick={handleSave}
            disabled={updatePrefsMutation.isPending}
            className="w-full bg-gradient-to-r from-blue-500 to-indigo-600 hover:from-blue-600 hover:to-indigo-700 text-white rounded-xl h-11"
          >
            {updatePrefsMutation.isPending ? (
              <><Loader2 className="w-4 h-4 ml-2 animate-spin" />جاري الحفظ...</>
            ) : (
              <><Save className="w-4 h-4 ml-2" />حفظ الإعدادات</>
            )}
          </Button>
        </motion.div>
      )}
    </div>
  );
}
