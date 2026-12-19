import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { CounterIcon } from "./CounterIcon";
import "@/styles/counter-system.css";

/** Visual-only Counter frame: routes, queries and permissions stay in the page. */
export function CounterPage({
  children,
  className,
  page,
}: {
  children: ReactNode;
  className?: string;
  page?: string;
}) {
  return (
    <div className={cn("counter-page milon-v8-page", className)} data-counter-page={page}>
      {children}
    </div>
  );
}

export function CounterPageHeader({
  title,
  subtitle,
  eyebrow,
  actions,
  icon: Icon,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <div className={cn("counter-page-header", className)} data-counter-header>
      <div className="counter-heading-group">
        {Icon ? <span className="counter-heading-icon-frame" aria-hidden="true"><CounterIcon icon={Icon} kind="heading" className="counter-heading-icon" /></span> : null}
        <div className="counter-heading-copy">
          {eyebrow ? <p className="counter-eyebrow">{eyebrow}</p> : null}
          <h1 className="counter-page-title milon-v8-title">{title}</h1>
          {subtitle ? <div className="counter-page-subtitle">{subtitle}</div> : null}
        </div>
      </div>
      {actions ? <div className="counter-header-actions">{actions}</div> : null}
    </div>
  );
}

export function CounterPanel({
  children,
  title,
  actions,
  className,
}: {
  children: ReactNode;
  title?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("counter-panel milon-v8-panel", className)}>
      {title || actions ? (
        <div className="counter-panel-heading">
          {title ? <h2 className="milon-v8-section-title">{title}</h2> : null}
          {actions ? <div className="counter-panel-actions">{actions}</div> : null}
        </div>
      ) : null}
      <div className="counter-panel-body">{children}</div>
    </section>
  );
}

export function CounterToolbar({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <div className={cn("counter-toolbar milon-v8-toolbar", className)} aria-label={label}>
      {children}
    </div>
  );
}
