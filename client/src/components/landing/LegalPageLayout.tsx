import { useEffect, type ReactNode } from "react";
import { FileText, ShieldCheck } from "lucide-react";

export interface LegalSection {
  id: string;
  title: string;
  content: ReactNode;
}

interface LegalPageLayoutProps {
  kind: "terms" | "privacy";
  title: string;
  eyebrow: string;
  description: string;
  lastUpdated: string;
  sections: LegalSection[];
}

/** Content-only legal document; the public shell is deliberately owned by its route. */
export function LegalPageLayout({
  kind,
  title,
  eyebrow,
  description,
  lastUpdated,
  sections,
}: LegalPageLayoutProps) {
  useEffect(() => {
    const focusFragment = () => {
      let id: string;
      try { id = decodeURIComponent(window.location.hash.slice(1)); } catch { return; }
      if (!sections.some(section => section.id === id)) return;
      document.getElementById(`${kind}-${id}-title`)?.focus({ preventScroll: true });
    };
    focusFragment();
    window.addEventListener("hashchange", focusFragment);
    return () => window.removeEventListener("hashchange", focusFragment);
  }, [kind, sections]);
  const Icon = kind === "privacy" ? ShieldCheck : FileText;
  return (
    <main className="secondary-main" dir="rtl" lang="ar">
      <section className="secondary-hero legal-hero">
        <div className="secondary-container">
          <p className="secondary-kicker">
            <Icon aria-hidden="true" />
            {eyebrow}
          </p>
          <h1>{title}</h1>
          <p className="legal-description">{description}</p>
          <span className="legal-updated">آخر تحديث: {lastUpdated}</span>
        </div>
      </section>
      <section className="secondary-container legal-layout">
        <nav className="legal-nav" aria-label={`محتويات ${title}`}>
          <p>محتويات الصفحة</p>
          {sections.map((section, index) => (
            <a key={section.id} href={`#${section.id}`} onClick={event => {
              document.getElementById(`${kind}-${section.id}-title`)?.focus({ preventScroll: true });
              if (event.currentTarget.closest('[role="dialog"]')) {
                event.preventDefault();
                window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#${section.id}`);
                document.getElementById(section.id)?.scrollIntoView({ block: "start" });
              }
            }}>
              {index + 1}. {section.title}
            </a>
          ))}
        </nav>
        <div className="legal-content">
          {sections.map((section, index) => (
            <section key={section.id} id={section.id} className="legal-section">
              <div className="legal-section-heading">
                <span className="legal-section-number">{index + 1}.</span>
                <h2 id={`${kind}-${section.id}-title`} tabIndex={-1}>{section.title}</h2>
              </div>
              <div className="legal-copy">{section.content}</div>
            </section>
          ))}
        </div>
      </section>
    </main>
  );
}
