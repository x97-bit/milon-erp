type SupportNotificationTarget = {
  type: string;
  category: string;
  relatedEntityId?: string | null;
  relatedEntityType?: string | null;
  actionUrl: string | null;
};

const validTicketId = (id: string | null | undefined): id is string =>
  Boolean(id && id.length <= 128 && /^[A-Za-z0-9_-]+$/.test(id));

/** undefined means this is not a support notice; missing/invalid IDs fail to the safe list. */
export function supportTicketNotificationHref(notice: SupportNotificationTarget): string | undefined {
  if (notice.type !== "support_reply" && !(notice.category === "support" && notice.relatedEntityType === "support_ticket")) return undefined;
  // Older notifications stored only /support, but retained the exact ticket reference.
  if (notice.relatedEntityType === "support_ticket" && validTicketId(notice.relatedEntityId)) {
    return `/support?ticket=${encodeURIComponent(notice.relatedEntityId)}`;
  }
  // A notification URL is not an authority to switch stores or open the admin workspace.
  const match = notice.actionUrl?.match(/^\/support\?([^#]*)$/);
  const params = match ? new URLSearchParams(match[1]) : null;
  const id = params?.get("ticket");
  if (params?.getAll("ticket").length === 1 && validTicketId(id)) {
    return `/support?ticket=${encodeURIComponent(id)}`;
  }
  return "/support";
}
