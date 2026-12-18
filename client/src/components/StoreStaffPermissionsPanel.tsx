import React from "react";
import { Link } from "wouter";
import { Shield, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-11-branch.css";

/** Settings is a shortcut only. Employee/account queries and edits live in HR. */
export function StoreStaffPermissionsPanel() {
  const { text, isRtl } = useWorkspaceLanguage();
  if (sessionStorage.getItem("authRole") !== "store_admin") return null;

  return (
    <section className="pearl-branch-staff" aria-labelledby="staff-permissions-title" dir={isRtl ? "rtl" : "ltr"}>
      <header className="pearl-branch-section-header">
        <div className="pearl-branch-heading">
          <span className="pearl-branch-icon"><Shield aria-hidden="true" /></span>
          <div>
            <p className="pearl-branch-eyebrow">{text("هذا المتجر فقط", "This store only")}</p>
            <h2 id="staff-permissions-title">{text("الموظفون والصلاحيات", "Staff & permissions")}</h2>
            <p>{text("إدارة الموظفين وحساباتهم وصلاحياتهم من مكان واحد في الموارد البشرية.", "Manage employees, their accounts and permissions together in HR.")}</p>
          </div>
        </div>
        <Button type="button" variant="outline" asChild>
          <Link href="/hr" className="pearl-branch-link-action"><Users aria-hidden="true" />{text("فتح الموظفين والصلاحيات", "Open staff & permissions")}</Link>
        </Button>
      </header>
      <p className="pearl-branch-scope-inline"><Shield aria-hidden="true" />{text("المسمى الوظيفي لا يمنح صلاحيات. تُراجع صلاحيات كل موظف وتُحفظ من الموارد البشرية، مستقلة عن بيانات الفاتورة.", "A job title does not grant access. Review and save each employee's permissions in HR, separately from invoice details.")}</p>
    </section>
  );
}
