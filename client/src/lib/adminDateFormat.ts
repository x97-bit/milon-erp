/**
 * One date style for the whole super-admin panel.
 *
 * Every value is shown on the Baghdad business calendar (UTC+03:00, no DST)
 * with Latin digits, day first and a 24-hour clock:
 *   date      28/11/2026
 *   date+time 28/11/2026 22:15
 *   time      22:15 (or 22:15:07)
 *   short day 28/11      (chart axes)
 * The result does not depend on the browser locale or time zone, so Arabic
 * and English screens, tables, toasts and charts read the same. Render the
 * output inside <bdi dir="ltr"> so the parts keep their order in RTL text.
 * Missing or invalid input returns "—" and never throws.
 */
import { BUSINESS_UTC_OFFSET_MINUTES } from "@shared/businessDate";

export const ADMIN_EMPTY_DATE = "—";

const pad = (n: number) => String(n).padStart(2, "0");
const BUSINESS_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function toBaghdad(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : typeof value === "string" || typeof value === "number" ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + BUSINESS_UTC_OFFSET_MINUTES * 60_000);
}

/** DD/MM/YYYY on the Baghdad calendar. A plain "YYYY-MM-DD" business day is reordered, not shifted. */
export function formatAdminDate(value: unknown): string {
  if (typeof value === "string") {
    const day = BUSINESS_DAY.exec(value);
    if (day) return `${day[3]}/${day[2]}/${day[1]}`;
  }
  const b = toBaghdad(value);
  return b ? `${pad(b.getUTCDate())}/${pad(b.getUTCMonth() + 1)}/${b.getUTCFullYear()}` : ADMIN_EMPTY_DATE;
}

/** DD/MM/YYYY HH:mm (24-hour) in Baghdad time. */
export function formatAdminDateTime(value: unknown): string {
  const b = toBaghdad(value);
  return b
    ? `${pad(b.getUTCDate())}/${pad(b.getUTCMonth() + 1)}/${b.getUTCFullYear()} ${pad(b.getUTCHours())}:${pad(b.getUTCMinutes())}`
    : ADMIN_EMPTY_DATE;
}

/** HH:mm or HH:mm:ss (24-hour) in Baghdad time. */
export function formatAdminTime(value: unknown, withSeconds = false): string {
  const b = toBaghdad(value);
  if (!b) return ADMIN_EMPTY_DATE;
  const hm = `${pad(b.getUTCHours())}:${pad(b.getUTCMinutes())}`;
  return withSeconds ? `${hm}:${pad(b.getUTCSeconds())}` : hm;
}

/** DD/MM for compact chart axes; accepts a "YYYY-MM-DD" business day. */
export function formatAdminShortDay(value: unknown): string {
  if (typeof value === "string") {
    const day = BUSINESS_DAY.exec(value);
    if (day) return `${day[3]}/${day[2]}`;
  }
  const b = toBaghdad(value);
  return b ? `${pad(b.getUTCDate())}/${pad(b.getUTCMonth() + 1)}` : "";
}
