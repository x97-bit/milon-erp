import type {
  Decision,
  OperatorRequest,
  QueueFilter,
  QueueResult,
} from "@shared/renewalRequests";

/** Test/preview adapters implement this same DTO-only boundary; live UI uses typed tRPC. */
export type OperatorApi = {
  queue: (filter: QueueFilter, signal?: AbortSignal) => Promise<QueueResult>;
  detail: (id: string, signal?: AbortSignal) => Promise<OperatorRequest>;
  decide: (decision: Decision) => Promise<OperatorRequest>;
};

export const OPERATOR_QUERY_ROOT = "renewal-operator";
export const operatorKey = (
  identity: string,
  resource: string,
  input?: unknown,
) => [OPERATOR_QUERY_ROOT, identity, resource, input] as const;

const dayMilliseconds = 86_400_000;
/** Baghdad is UTC+03:00, with no current daylight-saving transitions. */
export function baghdadDay(date: Date): string {
  return new Date(date.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
}
export function baghdadBounds(
  start: string,
  end: string,
): { from: string; to: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    throw new Error("Invalid calendar day");
  }
  const first = new Date(`${start}T00:00:00+03:00`);
  const last = new Date(`${end}T00:00:00+03:00`);
  if (
    !Number.isFinite(first.getTime()) ||
    !Number.isFinite(last.getTime()) ||
    baghdadDay(first) !== start ||
    baghdadDay(last) !== end ||
    first > last
  ) {
    throw new Error("Invalid calendar period");
  }
  // The upper bound is exclusive, including the complete final Baghdad day.
  return {
    from: first.toISOString(),
    to: new Date(last.getTime() + dayMilliseconds).toISOString(),
  };
}
export function initialOperatorFilter(now = new Date()): QueueFilter {
  return Object.freeze({
    ...baghdadBounds(
      baghdadDay(new Date(now.getTime() - 29 * dayMilliseconds)),
      baghdadDay(now),
    ),
    status: "actionable",
    limit: 20,
  });
}
export function filterDays(filter: QueueFilter): {
  start: string;
  end: string;
} {
  return {
    start: baghdadDay(new Date(filter.from)),
    end: baghdadDay(new Date(new Date(filter.to).getTime() - 1)),
  };
}
export function operatorDate(value: string, language: "ar" | "en"): string {
  return new Intl.DateTimeFormat(
    language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB",
    {
      timeZone: "Asia/Baghdad",
      dateStyle: "medium",
      timeStyle: "short",
    },
  ).format(new Date(value));
}
export function waitingHours(createdAt: string, now = Date.now()): number {
  return Math.max(
    0,
    Math.floor((now - new Date(createdAt).getTime()) / 3_600_000),
  );
}
export function newOperatorCommandKey(): string {
  return crypto.randomUUID();
}
export function isOperatorAccessDenial(error: unknown): boolean {
  const code = (error as { data?: { code?: string } } | null)?.data?.code;
  return (
    code === "UNAUTHORIZED" || code === "FORBIDDEN" || code === "NOT_FOUND"
  );
}
