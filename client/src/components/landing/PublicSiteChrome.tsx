import "@/styles/public-secondary.css";
import { PublicFooter, PublicHeader } from "@/components/public/PublicShell";

/**
 * Compatibility bridge for legacy secondary public routes. The actual chrome
 * lives in PublicShell so every public route carries one localized header,
 * one official brand lockup, and one footer.
 */
export function PublicSiteHeader({ activePath }: { activePath?: string }) {
  return <PublicHeader mode="secondary" activePath={activePath} />;
}

export function PublicSiteFooter() {
  return <PublicFooter />;
}
