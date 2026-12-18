// Ported from Dawam client/src/lib/device.ts (x97-bit/dawam @082ab22).
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration } from "@simplewebauthn/browser";

// ------------------------------------------------------------------ Face ID / passkeys
export const webOrigin = () => window.location.origin;

export function isInIframe() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function biometricSupport() {
  if (!browserSupportsWebAuthn()) return { supported: false, platform: false };
  const platform = await platformAuthenticatorIsAvailable().catch(() => false);
  return { supported: true, platform };
}

type Opts = { challengeId: string; options: unknown };

export async function doRegistration(begin: Opts) {
  const response = await startRegistration({ optionsJSON: begin.options as never });
  return { challengeId: begin.challengeId, response };
}

export async function doAuthentication(begin: Opts) {
  const response = await startAuthentication({ optionsJSON: begin.options as never });
  return { challengeId: begin.challengeId, response };
}

export function biometricName() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return "Face ID";
  if (/Mac/.test(ua)) return "Touch ID";
  if (/Android/.test(ua)) return "بصمة الوجه أو الإصبع";
  return "التحقق الحيوي";
}

export function deviceLabel() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  const m = ua.match(/Android [\d.]+; ([^;)]+)/);
  if (m) return m[1].trim().slice(0, 60);
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "جهاز";
}

// ------------------------------------------------------------------ Camera
/** Draw the current video frame to a square JPEG data URL, shrinking quality until it fits. */
/** Mirrored, centre-square snapshot of the camera (exactly what gets uploaded). */
export function snapshotFrame(video: HTMLVideoElement, size = 480): HTMLCanvasElement {
  const w = video.videoWidth;
  const h = video.videoHeight;
  const side = Math.min(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  // mirror like a selfie preview
  ctx.translate(size, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
  return canvas;
}

export function encodeFrame(canvas: HTMLCanvasElement, maxBytes = 380 * 1024): string {
  let q = 0.82;
  let url = canvas.toDataURL("image/jpeg", q);
  while (url.length * 0.75 > maxBytes && q > 0.35) {
    q -= 0.1;
    url = canvas.toDataURL("image/jpeg", q);
  }
  return url;
}

export function captureFrame(video: HTMLVideoElement, maxBytes = 380 * 1024, size = 480): string {
  return encodeFrame(snapshotFrame(video, size), maxBytes);
}

export async function openFrontCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("المتصفح لا يدعم الكاميرا");
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    const name = (e as Error).name;
    if (name === "NotAllowedError") throw new Error("اسمح باستخدام الكاميرا من إعدادات المتصفح ثم أعد المحاولة");
    if (name === "NotFoundError") throw new Error("لم يتم العثور على كاميرا أمامية");
    throw new Error("تعذّر فتح الكاميرا");
  }
}

// ------------------------------------------------------------------ Location
export type Fix = { lat: number; lng: number; accuracyM: number; at: number };

/**
 * Watch GPS for up to `timeoutMs`, resolving early once accuracy <= target.
 * Returns the best fix seen. Rejects with an Arabic message.
 */
export function bestLocation(targetM: number, timeoutMs = 15000, onProgress?: (f: Fix) => void): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("المتصفح لا يدعم تحديد الموقع"));
    let best: Fix | null = null;
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      navigator.geolocation.clearWatch(id);
      clearTimeout(timer);
      if (best) resolve(best);
      else reject(err ?? new Error("تعذّر تحديد موقعك. تأكد من تفعيل خدمات الموقع"));
    };
    const id = navigator.geolocation.watchPosition(
      pos => {
        const f = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyM: pos.coords.accuracy, at: pos.timestamp };
        if (!best || f.accuracyM < best.accuracyM) {
          best = f;
          onProgress?.(f);
        }
        if (f.accuracyM <= targetM) finish();
      },
      err => {
        if (err.code === err.PERMISSION_DENIED) finish(new Error("اسمح للموقع بالوصول إلى موقعك (الإعدادات ← الخصوصية ← خدمات الموقع ← المتصفح)"));
        else if (!best) finish(new Error("تعذّر تحديد موقعك. انتقل لمكان مفتوح وأعد المحاولة"));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs }
    );
    const timer = setTimeout(() => finish(), timeoutMs);
  });
}

export function haversine(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function isStandalone() {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}
