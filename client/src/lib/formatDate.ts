/**
 * Safe date formatter — prevents React error #31 by ensuring
 * Date objects are never rendered directly as JSX children.
 */
export function formatDate(value: unknown): string {
  if (!value) return "";
  if (value instanceof Date) {
    return value.toLocaleDateString("ar-IQ-u-nu-latn", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  }
  if (typeof value === "string") return value;
  if (typeof value === "number") {
    return new Date(value).toLocaleDateString("ar-IQ-u-nu-latn", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  }
  return String(value);
}

export function formatDateTime(value: unknown): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value as string | number);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("ar-IQ-u-nu-latn", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
