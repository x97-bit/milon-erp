import { Activity, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

type PortalSnapshot = { hidden: boolean; inert: boolean; ariaHidden: string | null; display: string; priority: string };

/** Private DOM leaves the document while effects are stopped; React draft state survives. */
export function RetainedStoreTree({ active, children }: { active: boolean; children: ReactNode }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [container] = useState(() => document.createElement("div"));
  // Body portals (Radix dialogs/popovers) are outside the detached container and
  // Activity does not hide them. Track their root nodes without changing forms,
  // portal targets, React internals or React-owned DOM parentage.
  const [bodyBaseline] = useState(() => new Set(document.body.children));
  const quarantined = useRef(new Map<HTMLElement, PortalSnapshot>());
  useLayoutEffect(() => {
    const restore = () => {
      for (const [node, snapshot] of quarantined.current) {
        node.hidden = snapshot.hidden;
        node.inert = snapshot.inert;
        if (snapshot.ariaHidden === null) node.removeAttribute("aria-hidden");
        else node.setAttribute("aria-hidden", snapshot.ariaHidden);
        if (snapshot.display) node.style.setProperty("display", snapshot.display, snapshot.priority);
        else node.style.removeProperty("display");
      }
      quarantined.current.clear();
    };
    const quarantine = () => {
      const nodes = new Set<HTMLElement>();
      for (const node of document.body.children) {
        if (node instanceof HTMLElement && !bodyBaseline.has(node) && !node.contains(anchor.current) &&
          !["SCRIPT", "STYLE", "LINK"].includes(node.tagName)) nodes.add(node);
      }
      for (const node of nodes) {
        if (!quarantined.current.has(node)) quarantined.current.set(node, {
          hidden: node.hidden, inert: node.inert, ariaHidden: node.getAttribute("aria-hidden"),
          display: node.style.getPropertyValue("display"), priority: node.style.getPropertyPriority("display"),
        });
        node.hidden = true;
        node.inert = true;
        node.setAttribute("aria-hidden", "true");
        node.style.setProperty("display", "none", "important");
      }
    };
    if (active) {
      restore();
      anchor.current?.append(container);
      return () => { container.remove(); };
    }
    container.remove();
    quarantine();
    const observer = new MutationObserver(quarantine);
    observer.observe(document.body, { childList: true, subtree: true });
    // On hard discard React removes its portals. Do not briefly reveal an old
    // portal during unmount or restore a lingering exit-animation surface.
    return () => { observer.disconnect(); container.remove(); };
  }, [active, bodyBaseline, container]);
  return <>
    <div ref={anchor} style={{ display: "contents" }} />
    {createPortal(<Activity mode={active ? "visible" : "hidden"}>{children}</Activity>, container)}
  </>;
}
