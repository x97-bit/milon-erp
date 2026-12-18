import type { CSSProperties } from "react";
import { Link } from "wouter";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { adminNavItems } from "./adminNavCatalog";
import { adminNavigationGroups } from "./decisionModel";
import managementGlyph from "@/assets/admin-brand/management.webp?inline";
import agentsGlyph from "@/assets/admin-brand/agents.webp?inline";
import subscriptionPlansGlyph from "@/assets/admin-brand/subscription-plans.webp?inline";
import usageGlyph from "@/assets/admin-brand/usage.webp?inline";
import auditLogGlyph from "@/assets/admin-brand/audit-log.webp?inline";
import monitoringGlyph from "@/assets/admin-brand/monitoring.webp?inline";
import backupsGlyph from "@/assets/admin-brand/backups.webp?inline";
import supportGlyph from "@/assets/admin-brand/support.webp?inline";

const appGlyphs: Readonly<Record<string, string>> = {
  "/super-admin/management": managementGlyph,
  "/super-admin/agents": agentsGlyph,
  "/super-admin/subscription-plans": subscriptionPlansGlyph,
  "/super-admin/usage": usageGlyph,
  "/super-admin/audit-log": auditLogGlyph,
  "/super-admin/monitoring": monitoringGlyph,
  "/super-admin/backups": backupsGlyph,
  "/super-admin/support": supportGlyph,
};

/** Full-admin home only: never mounted by the independent delegate workspace. */
export function AdminApps() {
  const { text } = useWorkspaceLanguage();
  // Only the eight approved destinations qualify; home/self and optional links do not.
  const groups = adminNavigationGroups.map(group => ({
    ...group,
    items: group.paths.flatMap(path => {
      const item = adminNavItems.find(candidate => candidate.path === path);
      return item && appGlyphs[path] ? [item] : [];
    }),
  })).filter(group => group.items.length > 0);

  return (
    <section id="admin-apps" className="xm-admin-apps" aria-labelledby="xm-admin-apps-title" data-testid="admin-apps">
      <header className="xm-admin-section-heading">
        <h2 id="xm-admin-apps-title">{text("التطبيقات", "Apps")}</h2>
      </header>
      <div className="xm-admin-app-groups">
        {groups.map(group => (
          <section key={group.en} className="xm-admin-app-group" aria-label={text(group.ar, group.en)}>
            <header className="xm-admin-app-group-heading">
              <h3>{text(group.ar, group.en)}</h3>
            </header>
            <ul className="xm-admin-app-tiles" style={{ "--xm-admin-app-columns": group.items.length } as CSSProperties}>
              {group.items.map(item => (
                <li key={item.path}>
                  <Link className="xm-admin-app-tile" href={item.path}>
                    <img src={appGlyphs[item.path]} alt="" width={58} height={58} decoding="async" />
                    <span>{text(item.label, item.labelEn)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}
