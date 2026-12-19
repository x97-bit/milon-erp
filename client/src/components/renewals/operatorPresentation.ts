import type { QueueFilter } from "@shared/renewalRequests";

export const operatorButtonClass =
  "counter-action-secondary min-h-11 rounded-lg px-4 py-2 text-base font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] disabled:cursor-not-allowed disabled:opacity-50";
export const operatorInputClass =
  "min-h-11 w-full min-w-0 rounded-lg border border-border bg-[var(--milon-surface)] px-3 py-2 text-base text-[var(--milon-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]";
export const statusLabels: Record<QueueFilter["status"], [string, string]> = {
  actionable: [
    "تحتاج قراراً · مستلم وقيد المراجعة",
    "Needs a decision · Received and in review",
  ],
  all: ["كل الحالات", "All statuses"],
  received: ["مستلم", "Received"],
  review: ["قيد المراجعة", "In review"],
  needs_owner: ["بانتظار المالك", "Waiting for owner"],
  activated: ["مفعّل بأثر مؤكد", "Activated with confirmed effect"],
  closed: ["مغلق دون تفعيل", "Closed without activation"],
};

const recordedActionLabels: Record<string, [string, string]> = {
  received: ["استُلم الطلب", "Request received"],
  submit: ["استُلم الطلب", "Request received"],
  submitted: ["استُلم الطلب", "Request received"],
  review: ["بدأت المراجعة", "Review started"],
  need_info: ["طُلبت معلومة من المالك", "Owner information requested"],
  needs_owner: ["طُلبت معلومة من المالك", "Owner information requested"],
  owner_replied: ["ردّ المالك على الطلب", "Owner replied to the request"],
  reply: ["ردّ المالك على الطلب", "Owner replied to the request"],
  close: ["أُغلق الطلب دون تفعيل", "Request closed without activation"],
  closed: ["أُغلق الطلب دون تفعيل", "Request closed without activation"],
  execute: [
    "نُفّذ الاشتراك وثُبّت أثره",
    "Subscription executed and effect confirmed",
  ],
  activated: [
    "نُفّذ الاشتراك وثُبّت أثره",
    "Subscription executed and effect confirmed",
  ],
  assign: ["أُعيد تكليف الطلب", "Request reassigned"],
  reassigned: ["أُعيد تكليف الطلب", "Request reassigned"],
  admin_review_required: [
    "أُحيل الطلب لمراجعة الإدارة",
    "Request referred for administrator review",
  ],
  entitlement_changed: [
    "تغيّر الاستحقاق وأُعيد الطلب للمراجعة",
    "Entitlement changed; request returned to review",
  ],
  frozen: [
    "جُمّد المتجر وأُحيل الطلب للإدارة",
    "Store frozen; request referred to administration",
  ],
  agent_disabled: [
    "تعطّل الوكيل وأُحيل الطلب للإدارة",
    "Agent disabled; request referred to administration",
  ],
};

export function lastActionLabel(value: string): [string, string] {
  return Object.prototype.hasOwnProperty.call(recordedActionLabels, value)
    ? recordedActionLabels[value]
    : ["إجراء مسجّل", "Recorded action"];
}
