const seenKey = "xm:login-satin-fold:v1";
const sprite = "/milon-brand/v3/login-satin-fold-v1.webp";

/** Decorative progressive enhancement. The form and its original logo exist first. */
export function startLoginSatinFold(link: HTMLElement): () => void {
  const noop = () => {};
  let storage: Storage;
  let motion: MediaQueryList;
  try {
    motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (document.hidden || motion.matches || window.matchMedia("(forced-colors: active)").matches || connection?.saveData || typeof motion.addEventListener !== "function") return noop;
    storage = window.localStorage;
    if (storage.getItem(seenKey)) return noop;
  } catch { return noop; }

  let stopped = false;
  let ownsAnimation = false;
  let frame = 0;
  let timeout = 0;
  let image: HTMLImageElement | undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    window.clearTimeout(timeout);
    motion.removeEventListener("change", stop);
    document.removeEventListener("visibilitychange", stop);
    window.removeEventListener("pagehide", stop);
    link.removeEventListener("animationend", onEnd);
    if (ownsAnimation) link.removeAttribute("data-xm-fold");
    image = undefined;
  };
  function onEnd(event: AnimationEvent) {
    if (event.target === link && event.animationName === "xm-login-satin-frames") stop();
  }
  motion.addEventListener("change", stop);
  document.addEventListener("visibilitychange", stop);
  window.addEventListener("pagehide", stop);
  // Two frames keep the cosmetic fetch off the initial render. StrictMode cleanup
  // can cancel this speculative work before either fetching or recording a visit.
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(async () => {
      if (stopped || !link.isConnected || motion.matches || document.hidden) return stop();
      try {
        if (storage.getItem(seenKey)) return stop();
        // A slow/failed request never hides the default signature or triggers late playback.
        timeout = window.setTimeout(stop, 650);
        image = new Image();
        image.decoding = "async";
        image.fetchPriority = "low";
        if (typeof image.decode !== "function") return stop();
        // Some private/quota-limited profiles allow reads but reject writes. Probe
        // this feature's own key before spending bytes; an empty value is not seen.
        storage.setItem(seenKey, "");
        if (storage.getItem(seenKey) !== "") return stop();
        storage.removeItem(seenKey);
        image.src = sprite;
        await image.decode();
        if (stopped || !link.isConnected || motion.matches || document.hidden || storage.getItem(seenKey)) return stop();
        if (!image || image.naturalWidth !== 336 || image.naturalHeight !== 1680) return stop();
        storage.setItem(seenKey, "1");
        window.clearTimeout(timeout);
        link.addEventListener("animationend", onEnd);
        ownsAnimation = true;
        link.setAttribute("data-xm-fold", "active");
        timeout = window.setTimeout(stop, 900); // fallback if animationend is unavailable
      } catch { stop(); }
    });
  });
  return stop;
}
