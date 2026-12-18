import { useId, useState, useRef } from "react";
import {
  BriefcaseBusiness,
  WalletCards,
  Headset,
  ChartNoAxesCombined,
  Layers,
} from "lucide-react";
import { Link } from "wouter";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { prefetchRoute } from "@/lib/lazyRoute";
import { isPlainWorkspaceClick } from "@/lib/workspaceNavigation";
import type { pearlNavigationGroups } from "@/lib/pearlNavigation";
import { LauncherAppIcon } from "./launcher/LauncherAppIcon";
import "@/styles/graphite/groupbar.css";
const glyphs: Record<string, typeof Layers> = {
  daily: BriefcaseBusiness,
  finance: WalletCards,
  service: Headset,
  system: ChartNoAxesCombined,
};
type Props = {
  groups: ReturnType<typeof pearlNavigationGroups>;
  current: string;
  onIntent: (href: string) => void;
};
export function WorkspaceShortcuts({ groups, current, onIntent }: Props) {
  const { text } = useWorkspaceLanguage();
  const base = useId();
  const bar = useRef<HTMLElement>(null);
  const here = groups.find((g) => g.items.some((it) => it.href === current));
  // Reset only the browsed group on route change. Keep the nav mounted for focus and motion continuity.
  const [selection, setSelection] = useState<{
    path: string;
    id: string | null;
  }>({ path: current, id: null });
  if (selection.path !== current) setSelection({ path: current, id: null });
  const choice = selection.path === current ? selection.id : null;
  const choose = (id: string | null) => setSelection({ path: current, id });
  const selected = groups.find((g) => g.id === choice) ?? here;
  if (!groups.length) return null;
  function navigateKeys(event: React.KeyboardEvent<HTMLElement>) {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229 ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey ||
      event.currentTarget.closest("[inert]")
    )
      return;
    const target = event.target;
    if (
      !(target instanceof HTMLAnchorElement) ||
      document.activeElement !== target
    )
      return;
    const links = [
      ...event.currentTarget.querySelectorAll<HTMLAnchorElement>("a[href]"),
    ].filter((link) => !link.closest("[hidden],[inert]"));
    const index = links.indexOf(target);
    if (index < 0) return;
    let next: HTMLAnchorElement | undefined;
    const activate = event.key === " " || /^[1-6]$/.test(event.key);
    if (activate)
      next = event.key === " " ? target : links[Number(event.key) - 1];
    else if (event.key === "Home") next = links[0];
    else if (event.key === "End") next = links.at(-1);
    else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
      const step = (event.key === "ArrowRight" ? 1 : -1) * (rtl ? -1 : 1);
      next = links[(index + step + links.length) % links.length];
    }
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    next.focus({ preventScroll: true });

    if (activate) next.click();
  }
  return (
    <nav
      className="xm-sections"
      aria-label={text("اختصارات المتجر", "Store shortcuts")}
      ref={bar}
      onKeyDown={(e) => {
        if (
          e.defaultPrevented ||
          e.nativeEvent.isComposing ||
          e.nativeEvent.keyCode === 229 ||
          e.repeat ||
          e.altKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.metaKey ||
          e.currentTarget.closest("[inert]")
        )
          return;
        if (e.key === "Escape" && choice) {
          e.preventDefault();
          choose(null);
          bar.current
            ?.querySelector<HTMLButtonElement>(
              `button[data-section="${here?.id ?? choice}"]`,
            )
            ?.focus({ preventScroll: true });
          return;
        }
        if (e.key === "ArrowUp" && e.target instanceof HTMLAnchorElement) {
          e.preventDefault();
          bar.current
            ?.querySelector<HTMLButtonElement>("button[aria-pressed=true]")
            ?.focus({ preventScroll: true });
          return;
        }
        navigateKeys(e);
      }}
    >
      <div
        className="xm-families"
        role="group"
        aria-label={text("كل التطبيقات", "All apps")}
        onKeyDown={(e) => {
          if (
            e.altKey ||
            e.ctrlKey ||
            e.metaKey ||
            e.shiftKey ||
            e.nativeEvent.isComposing ||
            e.defaultPrevented ||
            e.repeat ||
            e.nativeEvent.keyCode === 229 ||
            e.currentTarget.closest("[inert]")
          )
            return;
          const buttons = Array.from(
            e.currentTarget.querySelectorAll("button"),
          );
          const idx = buttons.indexOf(e.target as HTMLButtonElement);
          if (idx < 0) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            buttons[idx].click();
            requestAnimationFrame(() =>
              bar.current
                ?.querySelector<HTMLAnchorElement>("a[href]")
                ?.focus({ preventScroll: true }),
            );
            return;
          }
          if (!["Home", "End", "ArrowRight", "ArrowLeft"].includes(e.key))
            return;
          e.preventDefault();
          const dir =
            getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1;
          buttons[
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? buttons.length - 1
                : (idx +
                    (e.key === "ArrowRight" ? dir : -dir) +
                    buttons.length) %
                  buttons.length
          ]?.focus({ preventScroll: true });
        }}
      >
        {groups.map((g) => {
          const Icon = glyphs[g.id] ?? Layers;
          return (
            <button
              key={g.id}
              type="button"
              id={base + g.id}
              aria-controls={base + "routes"}
              aria-pressed={g.id === selected?.id}
              data-section={g.id}
              data-current-group={here?.id === g.id}
              onClick={() => choose(g.id)}
            >
              <Icon size={21} strokeWidth={1.75} aria-hidden="true" />
              <span>{text(g.label, g.labelEn)}</span>
            </button>
          );
        })}
      </div>
      <div
        id={base + "routes"}
        className="tp-shortcuts xm-routes"
        hidden={!selected}
        role="group"
        aria-labelledby={selected ? base + selected.id : undefined}
      >
        {selected?.items.map((it) => {
          const name = text(it.label, it.labelEn || it.label);
          return (
            <Link
              key={it.href}
              href={it.href}
              className="xm-group-route"
              title={name}
              aria-label={name}
              aria-current={it.href === current ? "page" : undefined}
              onClick={(e) => {
                if (isPlainWorkspaceClick(e)) onIntent(it.href);
              }}
              onPointerEnter={(e) => {
                if (!e.pointerType || e.pointerType === "mouse")
                  prefetchRoute(it.href);
              }}
              onFocus={() => prefetchRoute(it.href)}
              onTouchStart={() => prefetchRoute(it.href)}
            >
              <LauncherAppIcon
                href={it.href}
                icon={it.icon}
                eager
                className="xm-small-art"
              />
              <span className="xm-app-label">{name}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
