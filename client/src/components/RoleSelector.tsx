/**
 * Only two roles: صاحب متجر (store_admin) and موظف (user).
 * Branch manager remains an employee permission template, never a third role.
 * Root/SuperAdmin is not offered by this component.
 */
import { Check, ShieldCheck, User } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-11-branch.css";

interface RoleSelectorProps {
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
}

const roles = [
  {
    id: "store_admin",
    label: "صاحب متجر", labelEn: "Store owner",
    description: "يملك صلاحيات كاملة على متجره ويدير صلاحيات موظفيه",
    descriptionEn: "Has full access to their store and manages staff permissions",
    icon: ShieldCheck,
    capabilities: [
      ["إدارة كاملة للمتجر", "Full store management"],
      ["تحكم بصلاحيات الموظفين", "Staff permission control"],
      ["التقارير والإحصائيات", "Reports and statistics"],
    ],
  },
  {
    id: "user",
    label: "موظف", labelEn: "Employee",
    description: "صلاحياته يحددها صاحب المتجر بالتفصيل",
    descriptionEn: "The store owner explicitly selects their permissions",
    icon: User,
    capabilities: [["صلاحيات مخصصة", "Custom permissions"], ["يحددها مدير المتجر", "Selected by the store owner"]],
  },
];

export function RoleSelector({ value, onValueChange, className }: RoleSelectorProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  return (
    <div className={cn("pearl-branch-role-selector", className)} dir={isRtl ? "rtl" : "ltr"} role="group" aria-label={text("نوع الحساب", "Account role")}>
      {roles.map(role => {
        const isSelected = value === role.id;
        const Icon = role.icon;
        return (
          <button key={role.id} type="button" onClick={() => onValueChange(role.id)} aria-pressed={isSelected} className="pearl-branch-role-option" data-selected={isSelected}>
            <span className="pearl-branch-icon"><Icon aria-hidden="true" /></span>
            <span className="pearl-branch-role-info">
              <span className="pearl-branch-role-title">{text(role.label, role.labelEn)}{isSelected && <span className="pearl-branch-status">{text("محدد", "Selected")}</span>}</span>
              <span className="pearl-branch-role-description">{text(role.description, role.descriptionEn)}</span>
              {isSelected && <span className="pearl-branch-role-capabilities">{role.capabilities.map(([ar, en]) => <span key={ar}>{text(ar, en)}</span>)}</span>}
            </span>
            <span className="pearl-branch-role-check" aria-hidden="true">{isSelected && <Check />}</span>
          </button>
        );
      })}
      <p className="pearl-branch-role-note">{text("«مدير فرع» قالب صلاحيات لحساب موظف؛ اختياره لا يحوّل الموظف إلى صاحب متجر ولا يمنحه وصولاً تلقائياً.", "“Branch manager” is a permission template for an employee account; choosing it does not make them a store owner or grant automatic access.")}</p>
    </div>
  );
}
