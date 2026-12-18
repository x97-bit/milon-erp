import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "./financial-form-layout.css";

/** Presentation only: callers supply the existing financial fields/rules and actions. */
export function FinancialFormLayout({ header, children, summary, actions }: {
  header: ReactNode;
  children: ReactNode;
  summary: ReactNode;
  actions: ReactNode;
}) {
  const { text } = useWorkspaceLanguage();
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    const root = rootRef.current;
    const body = bodyRef.current;
    const dialog = root?.closest<HTMLElement>('[data-slot="dialog-content"]');
    if (!root || !body || !dialog) return;
    const viewport = window.visualViewport;
    let frame = 0;
    let disposed = false;
    const revealFocus = () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && root.contains(active)) {
        active.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      }
    };
    const measure = () => {
      frame = 0;
      if (disposed) return;
      dialog.style.setProperty("--xm-financial-viewport-height", `${viewport?.height ?? window.innerHeight}px`);
      dialog.style.setProperty("--xm-financial-viewport-top", `${viewport?.offsetTop ?? 0}px`);
      // At large text sizes/short keyboard viewports, scroll the whole layout
      // instead of allowing fixed chrome to consume or cover the focused field.
      const header = root.querySelector<HTMLElement>(".xm-financial-header");
      const footer = root.querySelector<HTMLElement>(".xm-financial-footer");
      const hint = root.querySelector<HTMLElement>(".xm-financial-scroll-hint");
      const hintSpace = hint ? hint.offsetHeight + parseFloat(window.getComputedStyle(hint).marginBottom || "0") : 0;
      const compact = root.clientHeight - (header?.offsetHeight ?? 0) - (footer?.offsetHeight ?? 0) + hintSpace < 120;
      root.dataset.compact = String(compact);
      setHasMore(!compact && body.scrollHeight - body.clientHeight - body.scrollTop > 4);
      revealFocus();
    };
    const schedule = () => {
      if (!frame && !disposed) frame = window.requestAnimationFrame(measure);
    };
    const updateOverflow = () => {
      setHasMore(root.dataset.compact !== "true" && body.scrollHeight - body.clientHeight - body.scrollTop > 4);
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(root);
    for (const child of Array.from(root.children)) observer?.observe(child);
    if (body.firstElementChild) observer?.observe(body.firstElementChild);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    root.addEventListener("focusin", schedule);
    body.addEventListener("scroll", updateOverflow, { passive: true });
    // Let Radix capture the opener first, then start at the visible task heading,
    // never an amount input (which would open the software keyboard) or confirm.
    queueMicrotask(() => {
      if (disposed) return;
      const heading = root.querySelector<HTMLElement>(".xm-financial-header h2");
      heading?.focus({ preventScroll: true });
      schedule();
    });
    schedule();
    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      root.removeEventListener("focusin", schedule);
      body.removeEventListener("scroll", updateOverflow);
      dialog.style.removeProperty("--xm-financial-viewport-height");
      dialog.style.removeProperty("--xm-financial-viewport-top");
    };
  }, []);

  return (
    <div ref={rootRef} className="xm-financial-layout">
      <div className="xm-financial-header">{header}</div>
      <div ref={bodyRef} className="xm-financial-body">
        <div className="xm-financial-fields">{children}</div>
      </div>
      <div className="xm-financial-footer">
        {hasMore && <p className="xm-financial-scroll-hint">{text("مرّر لعرض بقية الحقول", "Scroll to view the remaining fields")}</p>}
        <div className="xm-financial-summary">{summary}</div>
        <div className="xm-financial-actions">{actions}</div>
      </div>
    </div>
  );
}
