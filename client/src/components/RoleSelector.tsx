/**
 * Professional Role Selection Component
 * Only two roles: صاحب متجر (store_admin) and موظف (user)
 * No "مدير عام" - that's reserved for root/SuperAdmin only
 */
import { ShieldCheck, User } from "lucide-react";
import { cn } from "@/lib/utils";

interface RoleSelectorProps {
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
}

const roles = [
  {
    id: "store_admin",
    label: "صاحب متجر",
    description: "يملك صلاحيات كاملة على متجره ويدير صلاحيات موظفيه",
    icon: ShieldCheck,
    color: "from-amber-500/20 to-orange-500/20",
    borderColor: "border-amber-500/40",
    textColor: "text-amber-400",
    iconBg: "bg-amber-500/15",
    capabilities: ["إدارة كاملة للمتجر", "تحكم بصلاحيات الموظفين", "التقارير والإحصائيات"],
  },
  {
    id: "user",
    label: "موظف",
    description: "صلاحياته يحددها صاحب المتجر بالتفصيل",
    icon: User,
    color: "from-emerald-500/20 to-emerald-600/20",
    borderColor: "border-primary/40",
    textColor: "text-primary",
    iconBg: "bg-primary/15",
    capabilities: ["صلاحيات مخصصة", "يحددها مدير المتجر"],
  },
];

export function RoleSelector({ value, onValueChange, className }: RoleSelectorProps) {
  return (
    <div className={cn("grid grid-cols-1 gap-2", className)} dir="rtl">
      {roles.map((role) => {
        const isSelected = value === role.id;
        const Icon = role.icon;
        return (
          <button
            key={role.id}
            type="button"
            onClick={() => onValueChange(role.id)}
            className={cn(
              "relative flex items-center gap-3 p-3 rounded-xl border-2 transition-all duration-200 text-right",
              isSelected
                ? `bg-gradient-to-l ${role.color} ${role.borderColor} shadow-sm`
                : "bg-muted/30 border-border/30 hover:border-border/60 hover:bg-muted/50"
            )}
          >
            {/* Role Icon */}
            <div className={cn(
              "w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-all",
              isSelected ? role.iconBg : "bg-muted"
            )}>
              <Icon className={cn(
                "w-5 h-5 transition-colors",
                isSelected ? role.textColor : "text-muted-foreground"
              )} />
            </div>

            {/* Role Info */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className={cn(
                  "text-[13px] font-semibold transition-colors",
                  isSelected ? "text-foreground" : "text-foreground/80"
                )}>
                  {role.label}
                </span>
                {isSelected && (
                  <span className={cn("text-[10px] px-1.5 py-0.5 rounded-full font-medium", role.iconBg, role.textColor)}>
                    محدد
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">{role.description}</p>
              {isSelected && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {role.capabilities.map((cap) => (
                    <span key={cap} className="text-[10px] bg-background/50 text-muted-foreground px-1.5 py-0.5 rounded-md border border-border/30">
                      {cap}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Selection Indicator */}
            <div className={cn(
              "w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all",
              isSelected ? `${role.borderColor} ${role.iconBg}` : "border-border/50"
            )}>
              {isSelected && (
                <div className={cn("w-2.5 h-2.5 rounded-full", role.textColor.replace("text-", "bg-"))} />
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
