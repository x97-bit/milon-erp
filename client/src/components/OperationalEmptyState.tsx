import type { LucideIcon } from "lucide-react";
import { Link } from "wouter";

type EmptyStateAction = {
  href: string;
  label: string;
};

export function OperationalEmptyState({
  icon: Icon,
  title,
  description,
  primaryAction,
  secondaryAction,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  primaryAction?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-card px-5 py-12 text-center sm:px-8 sm:py-14" role="status" data-testid="operational-empty-state">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-muted text-foreground">
        <Icon className="h-7 w-7" />
      </div>
      <h2 className="mt-4 text-lg font-bold text-foreground sm:text-xl">{title}</h2>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted-foreground">{description}</p>
      {(primaryAction || secondaryAction) && (
        <div className="mt-6 flex flex-col items-stretch justify-center gap-2 sm:flex-row sm:items-center">
          {primaryAction && <Link href={primaryAction.href} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#112b4f] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1b3b65]">
            {primaryAction.label}
          </Link>}
          {secondaryAction && (
            <Link href={secondaryAction.href} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border bg-background px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted">
              {secondaryAction.label}
          </Link>
          )}
        </div>
      )}
    </div>
  );
}
