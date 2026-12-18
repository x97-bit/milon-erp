import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { Link } from "wouter";
import { DockArtwork } from "./DockArtwork";
import {
  dockCenters,
  dockSizes,
  inlineDockSizes,
  nearestDockItem,
  type DockGeometry,
} from "./dockMagnification";
import "./dock.css";

export type WorkspaceDockProps = {
  /** Already permission-filtered, localized, visible items, in their display order. */
  items: readonly { href: string; label: string }[];
  activeHref?: string;
  label: string;
  onWarm?: (href: string) => void;
  onIntent?: (href: string) => void;
  motionEnabled?: boolean;
};

type TouchGesture = {
  id: number;
  startX: number;
  startY: number;
  dragging: boolean;
  vertical: boolean;
  nativePan: boolean;
};

type DockController = {
  point: (x: number, y: number) => void;
  focus: (index: number) => void;
  reset: () => void;
  bounce: (index: number) => void;
  down: (event: PointerEvent) => void;
  move: (event: PointerEvent) => void;
  up: (event: PointerEvent) => void;
  cancel: (event: PointerEvent) => void;
  suppressClick: (event: MouseEvent) => boolean;
};

const protectedTargets =
  'input, textarea, select, button, form, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="spinbutton"], dialog, [role="dialog"], [role="alertdialog"]';
const modalSelector =
  'dialog[open], [role="dialog"]:not([aria-hidden="true"]):not([hidden]), [role="alertdialog"]:not([aria-hidden="true"]):not([hidden]), [aria-modal="true"]:not([aria-hidden="true"]):not([hidden])';
const initialItemStyle = {
  "--dock-size": "var(--dock-base, 48px)",
} as CSSProperties;
const pixels = (value: string, fallback = 0) =>
  Number.parseFloat(value) || fallback;

/**
 * Gesture contract: a stationary tap follows the real link immediately. A touch
 * or pen moving >10px becomes preview-only; releasing or cancelling that scrub
 * NEVER activates a destination. Overflowing top strips keep native panning;
 * other docks own horizontal tile scrubs, leaving the page outside scrollable.
 * Numbers 1–6 and arrow/Home/End keys are deliberately dock-focus-only: no
 * document key listener, character shortcuts, scanner timing guesses, or global
 * typing changes. All navigation still traverses the Wouter Link click path.
 */
export function WorkspaceDock({
  items,
  activeHref,
  label,
  onWarm,
  onIntent,
  motionEnabled = true,
}: WorkspaceDockProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const anchorsRef = useRef<(HTMLAnchorElement | null)[]>([]);
  const controllerRef = useRef<DockController | null>(null);
  const callbacksRef = useRef({ onWarm, onIntent });
  callbacksRef.current = { onWarm, onIntent };
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const itemsKey = JSON.stringify(items.map(item => [item.href, item.label]));

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const nav = navRef.current;
    if (!stage || !nav) return;
    const anchors = anchorsRef.current.slice(0, itemsRef.current.length);
    const count = anchors.length;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const desktop = window.matchMedia?.("(min-width: 768px)");
    let layout: "top" | "bottom" = "bottom";
    let allowMotion = motionEnabled && !reduced?.matches;
    let frame = 0;
    let lastTime = 0;
    let current: number[] = [];
    let target: number[] = [];
    let pointerX: number | null = null;
    let focusedIndex = -1;
    let previewIndex = -1;
    let gesture: TouchGesture | null = null;
    let suppressedPointer: { id: number; until: number } | null = null;
    // Fixed hit cells never move. Cache their actual projected centers after a
    // layout/strip scroll; animation frames only write the artwork dimension.
    let cellCenters: number[] = [];
    let inlineBase = 28;
    let inlinePeak = 44;
    let inlineScrollable = false;
    let navLeft = 0;
    let navRight = 0;
    let navTop = 0;
    let navBottom = 0;
    let geometry: DockGeometry = {
      base: 48,
      gap: 8,
      iconBudget: 0,
      center: 0,
      rtl: false,
      maxScale: 1.75,
    };
    const animations = new Map<number, Animation>();

    const warm = (index: number) => {
      const item = itemsRef.current[index];
      if (item) callbacksRef.current.onWarm?.(item.href);
    };
    const preview = (index: number) => {
      if (previewIndex === index) return;
      if (previewIndex >= 0) {
        anchors[previewIndex]?.removeAttribute("data-preview");
        anchors[previewIndex]?.removeAttribute("data-hot");
      }
      previewIndex = index;
      if (index >= 0) {
        anchors[index]?.setAttribute("data-preview", "true");
        anchors[index]?.setAttribute("data-hot", "true");
        warm(index);
      }
    };
    // This callback only writes. Geometry is measured on mount/viewport changes,
    // never inside this animation loop. No React state updates per pointer frame.
    const paint = (time: number) => {
      frame = 0;
      const step = allowMotion
        ? 1 - Math.exp(-Math.min(64, lastTime ? time - lastTime : 16) / 55)
        : 1;
      lastTime = time;
      let unsettled = false;
      current = target.map((value, index) => {
        const previous = current[index] ?? value;
        const next =
          Math.abs(value - previous) < 0.08
            ? value
            : previous + (value - previous) * step;
        if (Math.abs(next - value) > 0.08) unsettled = true;
        anchors[index]?.style.setProperty(
          "--dock-size",
          `${next.toFixed(3)}px`
        );
        return next;
      });
      if (unsettled) frame = window.requestAnimationFrame(paint);
      else lastTime = 0;
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(paint);
    };
    const update = () => {
      if (layout === "top") {
        const point = allowMotion
          ? (pointerX ?? cellCenters[focusedIndex] ?? null)
          : null;
        target = inlineDockSizes(cellCenters, inlineBase, inlinePeak, point);
        schedule();
        return;
      }
      const effectiveX =
        pointerX ??
        (focusedIndex >= 0
          ? dockCenters(Array(count).fill(geometry.base), geometry)[
              focusedIndex
            ]
          : null);
      target = dockSizes(count, geometry, allowMotion ? effectiveX : null);
      schedule();
    };
    const reset = () => {
      pointerX = null;
      focusedIndex = -1;
      preview(-1);
      update();
    };
    // All geometry reads are grouped before writes. Budget includes both viewport
    // safe margins and actual stage availability, and subtracts chrome + gaps.
    const measure = () => {
      if (layout === "top") {
        // Switch alignment before capturing cell centers: on a narrow strip
        // native scrolling owns the start edge; on a fitted strip cells center.
        inlineScrollable = nav.scrollWidth > nav.clientWidth + 1;
        nav.dataset.scrollable = String(inlineScrollable);
        const navRect = nav.getBoundingClientRect();
        const css = window.getComputedStyle(nav);
        inlineBase = Math.max(
          1,
          pixels(css.getPropertyValue("--xm-inline-base"), 28)
        );
        inlinePeak = Math.max(
          inlineBase,
          pixels(css.getPropertyValue("--xm-inline-peak"), 44)
        );
        cellCenters = anchors.map(anchor => {
          const rect = anchor?.getBoundingClientRect();
          return rect ? rect.left + rect.width / 2 : 0;
        });
        // Actual assigned strip width, not viewport width or a hypothetical row.
        navLeft = navRect.left;
        navRight = navRect.right;
        navTop = navRect.top;
        navBottom = navRect.bottom;
        cellCenters.forEach((x, i) =>
          anchors[i]?.style.setProperty("--xm-tip-center", `${x}px`)
        );
        if (current.length !== count) {
          current = Array(count).fill(inlineBase);
          current.forEach((size, index) =>
            anchors[index]?.style.setProperty("--dock-size", `${size}px`)
          );
        }
        update();
        return;
      }
      // Drop the previous fitted base before reading the current CSS breakpoint.
      stage.style.removeProperty("--dock-base");
      const stageRect = stage.getBoundingClientRect();
      const navRect = nav.getBoundingClientRect();
      const css = window.getComputedStyle(nav);
      const stageCss = window.getComputedStyle(stage);
      const viewport = window.visualViewport;
      const viewportWidth = Math.min(
        window.innerWidth,
        viewport?.width ?? window.innerWidth
      );
      const compact = viewportWidth <= 560;
      const base = pixels(
        css.getPropertyValue("--dock-base"),
        compact ? 44 : 58
      );
      const gap = pixels(
        css.columnGap,
        pixels(css.getPropertyValue("--dock-gap"), compact ? 6 : 8)
      );
      const chrome =
        pixels(css.paddingLeft) +
        pixels(css.paddingRight) +
        pixels(css.borderLeftWidth) +
        pixels(css.borderRightWidth);
      const stageChrome =
        pixels(stageCss.paddingLeft) + pixels(stageCss.paddingRight);
      const available = Math.max(
        0,
        Math.min(
          viewportWidth - 16,
          (stageRect.width || viewportWidth) - stageChrome
        )
      );
      const iconBudget = Math.max(
        0,
        available - chrome - Math.max(0, count - 1) * gap
      );
      geometry = {
        base: count > 0 ? Math.min(base, iconBudget / count) : base,
        gap,
        iconBudget,
        center: navRect.width
          ? navRect.left + navRect.width / 2
          : stageRect.left + stageRect.width / 2,
        rtl: css.direction === "rtl",
        maxScale: compact ? 1.55 : 1.75,
      };
      navTop = navRect.top;
      navBottom = navRect.bottom;
      current = dockSizes(count, geometry, null);
      stage.style.setProperty("--dock-base", `${geometry.base}px`);
      stage.style.setProperty("--dock-max-scale", String(geometry.maxScale));
      current.forEach((size, index) =>
        anchors[index]?.style.setProperty("--dock-size", `${size.toFixed(3)}px`)
      );
      update();
    };
    let measureFrame = 0;
    const syncLayout = () => {
      // closest(), not a document-wide selector: nested lab frames can opt back
      // into auto even when an outer ancestor forces the other presentation.
      const override = stage.parentElement
        ?.closest("[data-xm-dock-layout]")
        ?.getAttribute("data-xm-dock-layout");
      const next =
        override === "top" || override === "bottom"
          ? override
          : (desktop?.matches ?? window.innerWidth >= 768)
            ? "top"
            : "bottom";
      stage.dataset.layout = next;
      nav.dataset.layout = next;
      if (layout === next) return;
      layout = next;
      window.cancelAnimationFrame(frame);
      frame = 0;
      lastTime = 0;
      current = [];
      target = [];
      cellCenters = [];
      pointerX = null;
      focusedIndex = -1;
      preview(-1);
      if (gesture && nav.hasPointerCapture?.(gesture.id))
        nav.releasePointerCapture(gesture.id);
      gesture = null;
      suppressedPointer = null;
      animations.forEach(animation => animation.cancel());
      animations.clear();
      stage.style.removeProperty("--dock-base");
      stage.style.removeProperty("--dock-max-scale");
      nav.removeAttribute("data-scrollable");
      inlineScrollable = false;
      anchors.forEach(anchor => anchor?.style.removeProperty("--dock-size"));
    };
    const requestMeasure = () => {
      syncLayout();
      if (!measureFrame)
        measureFrame = window.requestAnimationFrame(() => {
          measureFrame = 0;
          measure();
        });
    };
    const motionChanged = () => {
      allowMotion = motionEnabled && !reduced?.matches;
      stage.dataset.motion = allowMotion ? "enabled" : "paused";
      nav.dataset.motion = allowMotion ? "on" : "off";
      nav.dataset.paused = String(!allowMotion);
      if (!allowMotion) {
        animations.forEach(animation => animation.cancel());
        animations.clear();
      }
      update();
    };
    const point = (x: number, y: number) => {
      if (layout === "top") {
        const closeToDock =
          x >= navLeft &&
          x <= navRight &&
          y >= navTop - 6 &&
          y <= navBottom + 6;
        pointerX = closeToDock ? x : null;
        const nearest = cellCenters.reduce(
          (best, center, index) =>
            best < 0 || Math.abs(x - center) < Math.abs(x - cellCenters[best])
              ? index
              : best,
          -1
        );
        preview(closeToDock ? nearest : -1);
        update();
        return;
      }
      pointerX = x;
      const closeToDock =
        y >= navTop - geometry.base * geometry.maxScale && y <= navBottom + 12;
      preview(closeToDock ? nearestDockItem(x, current, geometry) : -1);
      update();
    };
    const controller: DockController = {
      point,
      focus(index) {
        focusedIndex = index;
        pointerX = null;
        warm(index);
        if (layout === "top") {
          // Reveal keyboard focus within the native strip only. Read current
          // bounds on demand, never stale/offscreen magnification geometry, and
          // never scroll the outer preview/page (scrollIntoView would do so).
          const cell = anchors[index]?.getBoundingClientRect();
          const strip = nav.getBoundingClientRect();
          if (cell && strip.width > 0) {
            if (cell.left < strip.left + 6)
              nav.scrollLeft += cell.left - strip.left - 6;
            else if (cell.right > strip.right - 6)
              nav.scrollLeft += cell.right - strip.right + 6;
          }
          requestMeasure();
        }
        update();
      },
      reset,
      bounce(index) {
        if (!allowMotion) return;
        const artwork =
          anchors[index]?.querySelector<HTMLElement>(".xm-dock-bounce");
        if (!artwork?.animate) return;
        animations.get(index)?.cancel();
        const animation = artwork.animate(
          layout === "top"
            ? [
                { transform: "translateY(0)", offset: 0 },
                { transform: "translateY(-1.5px)", offset: 0.28 },
                { transform: "translateY(0)", offset: 0.6 },
                { transform: "translateY(-0.5px)", offset: 0.8 },
                { transform: "translateY(0)", offset: 1 },
              ]
            : [
                { transform: "translateY(0)", offset: 0 },
                { transform: "translateY(-26%)", offset: 0.25 },
                { transform: "translateY(0)", offset: 0.47 },
                { transform: "translateY(-9%)", offset: 0.66 },
                { transform: "translateY(0)", offset: 0.83 },
                { transform: "translateY(-3%)", offset: 0.92 },
                { transform: "translateY(0)", offset: 1 },
              ],
          { duration: 600, easing: "ease-out" }
        );
        animations.set(index, animation);
        animation.onfinish = () => {
          if (animations.get(index) === animation) animations.delete(index);
        };
      },
      down(event) {
        if (
          event.pointerType === "mouse" ||
          !event.isPrimary ||
          event.button !== 0
        )
          return;
        suppressedPointer = null;
        gesture = {
          id: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          dragging: false,
          vertical: false,
          nativePan: layout === "top" && inlineScrollable,
        };
        // No preventDefault/capture here: stationary taps keep native link behavior.
        point(event.clientX, event.clientY);
      },
      move(event) {
        if (!gesture || gesture.id !== event.pointerId) return;
        const dx = event.clientX - gesture.startX;
        const dy = event.clientY - gesture.startY;
        if (!gesture.dragging && Math.hypot(dx, dy) > 10) {
          gesture.dragging = true;
          gesture.vertical = Math.abs(dy) > Math.abs(dx);
          suppressedPointer = {
            id: event.pointerId,
            until: performance.now() + 900,
          };
          if (!gesture.vertical && !gesture.nativePan) {
            try {
              nav.setPointerCapture(event.pointerId);
            } catch {
              /* Pointer already cancelled. */
            }
          }
        }
        if (gesture.dragging && !gesture.vertical && !gesture.nativePan)
          point(event.clientX, event.clientY);
        if (gesture.vertical || (gesture.dragging && gesture.nativePan))
          reset();
      },
      up(event) {
        if (!gesture || gesture.id !== event.pointerId) return;
        // Some devices coalesce all movement into pointerup.
        controller.move(event);
        if (gesture.dragging)
          suppressedPointer = {
            id: event.pointerId,
            until: performance.now() + 900,
          };
        gesture = null;
        if (nav.hasPointerCapture?.(event.pointerId))
          nav.releasePointerCapture(event.pointerId);
        reset();
      },
      cancel(event) {
        if (gesture?.id !== event.pointerId) return;
        suppressedPointer = {
          id: event.pointerId,
          until: performance.now() + 900,
        };
        gesture = null;
        reset();
      },
      suppressClick(event) {
        if (!suppressedPointer) return false;
        if (performance.now() > suppressedPointer.until) {
          suppressedPointer = null;
          return false;
        }
        // Keyboard/AT synthetic activation must never be eaten after a gesture.
        const pointer = event as PointerEvent;
        if (event.detail === 0 && !pointer.pointerType) return false;
        if (
          pointer.pointerId != null &&
          pointer.pointerId !== suppressedPointer.id
        )
          return false;
        suppressedPointer = null;
        return true;
      },
    };
    controllerRef.current = controller;
    syncLayout();
    motionChanged();
    measure();
    // Observe only the ancestor chain: no global subtree observer or polling.
    const layoutObserver = new MutationObserver(requestMeasure);
    for (
      let ancestor = stage.parentElement;
      ancestor;
      ancestor = ancestor.parentElement
    )
      layoutObserver.observe(ancestor, {
        attributes: true,
        attributeFilter: ["data-xm-dock-layout"],
      });
    // Observe stationary widths only: artwork size changes must not produce a
    // resize → measure → paint feedback loop. Optional for SSR/test environments.
    const observedWidths = new WeakMap<Element, number>();
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(entries => {
            if (layout !== "top") return;
            let changed = false;
            for (const entry of entries) {
              const width = entry.contentRect.width;
              const previous = observedWidths.get(entry.target);
              if (previous === undefined || Math.abs(previous - width) > 0.5) {
                observedWidths.set(entry.target, width);
                changed = true;
              }
            }
            if (changed) requestMeasure();
          });
    resizeObserver?.observe(stage);
    resizeObserver?.observe(nav);
    anchors.forEach(anchor => anchor && resizeObserver?.observe(anchor));
    const fonts = document.fonts;
    let disposed = false;
    void fonts?.ready?.then(() => {
      if (!disposed) requestMeasure();
    });
    fonts?.addEventListener?.("loadingdone", requestMeasure);
    nav.addEventListener("scroll", requestMeasure, { passive: true });
    // Capture also sees scrolling ancestors that reposition a stationary strip.
    const onAncestorScroll = () => {
      if (layout === "top") requestMeasure();
    };
    window.addEventListener("scroll", onAncestorScroll, {
      passive: true,
      capture: true,
    });
    desktop?.addEventListener("change", requestMeasure);
    window.addEventListener("resize", requestMeasure, { passive: true });
    window.visualViewport?.addEventListener("resize", requestMeasure, {
      passive: true,
    });
    window.visualViewport?.addEventListener("scroll", requestMeasure, {
      passive: true,
    });
    // Passive tracking finishes drags even if the pointer leaves before capture.
    window.addEventListener("pointermove", controller.move, { passive: true });
    window.addEventListener("pointerup", controller.up, { passive: true });
    window.addEventListener("pointercancel", controller.cancel, {
      passive: true,
    });
    reduced?.addEventListener("change", motionChanged);
    const onBlur = () => {
      focusedIndex = -1;
      gesture = null;
      reset();
    };
    window.addEventListener("blur", onBlur);
    const onFocusOut = (event: FocusEvent) => {
      if (
        !(event.relatedTarget instanceof Node) ||
        !nav.contains(event.relatedTarget)
      ) {
        focusedIndex = -1;
        reset();
      }
    };
    nav.addEventListener("focusout", onFocusOut);
    return () => {
      controllerRef.current = null;
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(measureFrame);
      layoutObserver.disconnect();
      disposed = true;
      resizeObserver?.disconnect();
      fonts?.removeEventListener?.("loadingdone", requestMeasure);
      nav.removeEventListener("scroll", requestMeasure);
      window.removeEventListener("scroll", onAncestorScroll, true);
      desktop?.removeEventListener("change", requestMeasure);
      animations.forEach(animation => animation.cancel());
      window.removeEventListener("resize", requestMeasure);
      window.visualViewport?.removeEventListener("resize", requestMeasure);
      window.visualViewport?.removeEventListener("scroll", requestMeasure);
      window.removeEventListener("pointermove", controller.move);
      window.removeEventListener("pointerup", controller.up);
      window.removeEventListener("pointercancel", controller.cancel);
      reduced?.removeEventListener("change", motionChanged);
      window.removeEventListener("blur", onBlur);
      nav.removeEventListener("focusout", onFocusOut);
      anchors.forEach(anchor => {
        anchor?.removeAttribute("data-preview");
        anchor?.removeAttribute("data-hot");
      });
    };
  }, [itemsKey, label, motionEnabled]);

  return (
    <div
      ref={stageRef}
      className="xm-dock-stage"
      data-motion={motionEnabled ? "enabled" : "paused"}
    >
      <nav
        ref={navRef}
        className="xm-dock"
        aria-label={label}
        onPointerDown={event => controllerRef.current?.down(event.nativeEvent)}
        onPointerMove={event => {
          if (event.pointerType === "mouse" && event.buttons === 0)
            controllerRef.current?.point(event.clientX, event.clientY);
        }}
        onPointerLeave={() => controllerRef.current?.reset()}
        onClickCapture={event => {
          if (controllerRef.current?.suppressClick(event.nativeEvent)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onKeyDown={event => {
          const target = event.target;
          if (
            event.defaultPrevented ||
            event.repeat ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229 ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            event.shiftKey ||
            !(target instanceof Element) ||
            target.closest(protectedTargets) ||
            document.querySelector(modalSelector)
          )
            return;
          const anchor = target.closest<HTMLAnchorElement>("a.xm-dock-item");
          if (
            !anchor ||
            !navRef.current?.contains(anchor) ||
            document.activeElement !== anchor
          )
            return;
          const index = anchorsRef.current.indexOf(anchor);
          let next = index;
          if (event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            anchor.click();
            return;
          }
          // Enter remains a native anchor activation, but must not bubble into POS.
          if (event.key === "Enter") {
            event.stopPropagation();
            return;
          }
          if (/^[1-6]$/.test(event.key)) {
            const destination = anchorsRef.current[Number(event.key) - 1];
            if (!destination || Number(event.key) > items.length) return;
            event.preventDefault();
            event.stopPropagation();
            destination.focus({ preventScroll: true });
            destination.click();
            return;
          }
          if (event.key === "Home") next = 0;
          else if (event.key === "End") next = items.length - 1;
          else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            const rtl =
              window.getComputedStyle(event.currentTarget).direction === "rtl";
            const step = (event.key === "ArrowRight" ? 1 : -1) * (rtl ? -1 : 1);
            next = (index + step + items.length) % items.length;
          } else return;
          event.preventDefault();
          event.stopPropagation();
          anchorsRef.current[next]?.focus({ preventScroll: true });
        }}
      >
        {items.map(({ href, label: itemLabel }, index) => (
          <Link
            key={href}
            href={href}
            ref={node => {
              anchorsRef.current[index] = node;
            }}
            className="xm-dock-item"
            style={initialItemStyle}
            aria-label={itemLabel}
            aria-current={activeHref === href ? "page" : undefined}
            onPointerEnter={event => {
              callbacksRef.current.onWarm?.(href);
              if (event.pointerType === "mouse")
                controllerRef.current?.point(event.clientX, event.clientY);
            }}
            onFocus={() => controllerRef.current?.focus(index)}
            onClick={event => {
              if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey ||
                event.altKey
              )
                return;
              controllerRef.current?.bounce(index);
              // Intent is synchronous bookkeeping, not a replacement router or a
              // delayed transition. Ancestor capture guards may still prevent click.
              callbacksRef.current.onIntent?.(href);
            }}
          >
            <span className="xm-dock-bounce" aria-hidden="true">
              <DockArtwork href={href} />
            </span>
            <span className="xm-dock-label" aria-hidden="true">
              {itemLabel}
            </span>
            <span className="xm-dock-tip" aria-hidden="true">
              {itemLabel}
            </span>
            <span className="xm-dock-dot" aria-hidden="true" />
          </Link>
        ))}
      </nav>
    </div>
  );
}
