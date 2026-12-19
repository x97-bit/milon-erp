// Decorative only: React/Radix own selection, input, focus, permissions and routing.
// Observe one *completed* transition after an input. No document observer,
// delegated state, timers, custom keyboard shortcuts or per-button listeners.
const buttonSelector = [
  '[data-slot="tabs-trigger"]', '.pearl-08-tabs > button',
  '.pearl-inventory-type-tabs button', '.pearl-sales-register-tab',
  '.pearl-09-section-nav button', '.reports-hub-tab', '.reports-hub-period',
  '.xm-torino-control-group > button[aria-pressed]', '.hr-workspace-navigation-link',
].join(',');
const active = '[data-state="active"], [aria-pressed="true"], [aria-current="page"]';
const excluded = [
  '.milon-pos','.milon-pos-dialog','.pearl-cash-count','.pearl-09-financial-dialog',
  '.xm-statement-overlay','[data-slot="calendar"]','[data-statement-opener]',
  '[data-step]','[aria-orientation="vertical"]','[data-torino-controls="preserve"]',
  '[data-print-document]','.print-document','.receipt-print','.milon-public','.public-shell','.milon-login',
  '[data-variant="destructive"]','[data-semantic="danger"]','[aria-invalid="true"]',
].join(',');
const navigationKeys = new Set(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','Enter',' ']);

export function installTorinoControlMotion(doc: Document = document) {
  const win = doc.defaultView;
  if (!win || !win.matchMedia || !win.requestAnimationFrame || !win.Element.prototype.animate || !win.CSS?.registerProperty) return () => {};
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let running: Animation | null = null;
  let from: HTMLElement | null = null;
  let group: HTMLElement | null = null;

  function clear() {
    if (frame) win!.cancelAnimationFrame(frame);
    frame = 0; from = group = null;
    running?.cancel(); running = null;
  }
  function chosen(parent: HTMLElement) {
    return Array.from(parent.children).find((n): n is HTMLElement => n instanceof win!.HTMLElement && n.matches(buttonSelector) && n.matches(active));
  }
  function next() {
    frame = 0;
    const origin = from, parent = group; from = group = null;
    if (!origin || !parent || !parent.isConnected || !origin.isConnected || reduced.matches) return;
    const dest = chosen(parent);
    if (!dest || origin === dest || dest.closest(excluded)) return;
    const a = origin.getBoundingClientRect(), b = dest.getBoundingClientRect();
    if (!a.width || !b.width || Math.abs(a.top - b.top) > 4) return; // do not fly between wrapped lines
    const rtl = win!.getComputedStyle(dest).direction === 'rtl';
    const distance = rtl ? a.right - b.right : a.left - b.left;
    if (!Number.isFinite(distance) || Math.abs(distance) < 2) return;
    // Keep a small marker within the new key; avoid painting across labels or
    // loading a compositor layer for each inactive control on dense HR pages.
    const dx = Math.sign(distance) * Math.min(Math.abs(distance), b.width * .36, 22);
    running?.cancel();
    running = dest.animate([{'--xm-torino-edge-x': `${dx}px`}, {'--xm-torino-edge-x':'0px'}], {
      duration:135, easing:'cubic-bezier(.2,.75,.25,1)', fill:'none',
    });
    const handle = running;
    handle.onfinish = () => { if (running === handle) running = null; };
  }
  function capture(event: Event) {
    if (!doc.body?.matches('.milon-unified-screen.milon-counter-active:is(.milon-workspace-active,.milon-admin-sizing)') || reduced.matches) return;
    if (event.type === 'keydown' && !navigationKeys.has((event as KeyboardEvent).key)) return;
    if (!(event.target instanceof win!.Element)) return;
    const hit = event.target.closest<HTMLElement>(buttonSelector);
    if (!hit || !hit.parentElement || hit.matches(':disabled,[aria-disabled="true"],[data-disabled]') || hit.closest(excluded)) return;
    const parent = hit.parentElement;
    // Radix may activate on mousedown; the click from the same tap must not
    // overwrite the captured outgoing button before the browser paints.
    if (frame && group === parent) return;
    const previous = chosen(parent);
    if (!previous) return;
    if (frame) win!.cancelAnimationFrame(frame);
    from = previous; group = parent; frame = win!.requestAnimationFrame(next);
  }
  const onPreference = () => { if (reduced.matches) clear(); };
  const events = ['pointerdown','mousedown','click','keydown'] as const;
  for (const type of events) doc.addEventListener(type, capture, { capture:true, passive:true });
  reduced.addEventListener?.('change',onPreference);
  return () => {
    clear();
    for (const type of events) doc.removeEventListener(type,capture,true);
    reduced.removeEventListener?.('change',onPreference);
  };
}
