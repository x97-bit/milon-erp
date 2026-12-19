export const WORKSPACE_OPEN_OVERLAY = '[aria-modal="true"]:not([data-state="closed"]):not([hidden]):not([aria-hidden="true"]), [role="dialog"]:not([data-state="closed"]):not([hidden]):not([aria-hidden="true"]), [role="alertdialog"]:not([data-state="closed"]):not([hidden]):not([aria-hidden="true"]), dialog[open], [role="menu"][data-state="open"], [data-slot="popover-content"][data-state="open"], [data-notification-panel="open"]';

export function isPlainWorkspaceClick(event: { defaultPrevented: boolean; button: number; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; currentTarget: HTMLAnchorElement }) {
  const link = event.currentTarget;
  return !event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !link.hasAttribute("download") && (!link.target || link.target.toLowerCase() === "_self");
}

export function launcherShortcutAllowed(event: KeyboardEvent, search: HTMLInputElement | null) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || event.altKey || event.shiftKey || document.querySelector(WORKSPACE_OPEN_OVERLAY)) return false;
  const target = event.target;
  if (!(target instanceof Element) || target.closest('[inert], [aria-hidden="true"]')) return false;
  // The launcher's own combobox owns Escape/selection. Do not hijack editors,
  // filters, native selects, or unrelated fields anywhere in the workspace.
  if (target !== search && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]')) return false;
  return true;
}

export function internalWorkspaceHref(href: string): string | null {
  try {
    const url = new URL(href, window.location.href);
    return url.origin === window.location.origin && (url.protocol === "http:" || url.protocol === "https:") ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch { return null; }
}
