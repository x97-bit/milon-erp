import { useDisplayCopy } from "@/lib/displayCopy";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import type {
  Decision,
  DecisionAction,
  OperatorRequest,
  OperatorRole,
} from "@shared/renewalRequests";
import {
  isOperatorAccessDenial,
  newOperatorCommandKey,
  operatorDate,
  operatorKey,
  OPERATOR_QUERY_ROOT,
  waitingHours,
  type OperatorApi,
} from "./operatorSupport";
import {
  operatorButtonClass,
  operatorInputClass,
  statusLabels,
  lastActionLabel,
} from "./operatorPresentation";

const actionLabels: Record<DecisionAction, [string, string]> = {
  review: ["بدء المراجعة", "Start review"],
  need_info: ["طلب معلومة من المالك", "Request owner information"],
  close: ["إغلاق دون تفعيل", "Close without activation"],
  execute: ["تنفيذ الاشتراك فعلياً", "Execute the real subscription"],
  assign: ["إعادة التكليف", "Reassign"],
};
const kindLabels = {
  activation: ["تفعيل", "Activation"],
  renewal: ["تجديد", "Renewal"],
  access: [
    "استعادة وصول · تحتاج حسم النوع",
    "Access recovery · Type needs resolution",
  ],
} satisfies Record<OperatorRequest["kind"], [string, string]>;

export function OperatorDetail({
  id,
  identity,
  role,
  api,
}: {
  id: string;
  identity: string;
  role: OperatorRole;
  api: OperatorApi;
}) {
  const uiCopy = useDisplayCopy();
  const { text, language } = useWorkspaceLanguage();
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: operatorKey(identity, "detail", id),
    queryFn: ({ signal }) => api.detail(id, signal),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const [action, setAction] = useState<DecisionAction | null>(null);
  const [reason, setReason] = useState("");
  const [months, setMonths] = useState("");
  const [assignment, setAssignment] = useState<"admin" | "agent">("admin");
  const [agentId, setAgentId] = useState("");
  const [command, setCommand] = useState<Decision | null>(null);
  const [validationError, setValidationError] = useState(false);
  const [denied, setDenied] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const formHeading = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(true);
  const submitting = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (command) confirmationHeading.current?.focus();
    else if (action) formHeading.current?.focus();
  }, [command, action]);
  const mutation = useMutation({
    mutationFn: (decision: Decision) => api.decide(decision),
    retry: false,
    onSuccess: async (_result, decision) => {
      if (!mounted.current) return;
      // A committed decision is not repeated if the subsequent read fails.
      setReceipt(
        decision.action === "execute"
          ? text(
              "أكد الخادم تنفيذ أثر الاشتراك. جارٍ قراءة النتيجة الحالية.",
              "The server confirmed the subscription effect. Reading the current result.",
            )
          : text(
              "حُفظ القرار. جارٍ قراءة السجل الحالي.",
              "Decision saved. Reading the current record.",
            ),
      );
      setCommand(null);
      setAction(null);
      setReason("");
      setMonths("");
      setAgentId("");
      setValidationError(false);
      await queryClient.invalidateQueries({
        queryKey: [OPERATOR_QUERY_ROOT, identity],
        refetchType: "none",
      });
      if (mounted.current) await detail.refetch();
    },
    onError: (error) => {
      if (mounted.current && isOperatorAccessDenial(error)) {
        setDenied(true);
        setCommand(null);
        setAction(null);
      }
    },
    onSettled: () => {
      submitting.current = false;
    },
  });
  const freshRead = async () => {
    setCommand(null);
    setAction(null);
    setValidationError(false);
    setDenied(false);
    mutation.reset();
    await detail.refetch();
  };
  const item = detail.data;
  // Do not expose cached details or permissions while a current read is pending/refused.
  if (denied || detail.error || !item || detail.isFetching)
    return (
      <div className="space-y-3">
        {receipt && <p role="status">{receipt}</p>}
        {detail.isFetching ? (
          <p role="status" aria-busy="true">
            {text(
              "جارٍ التحقق من تفاصيل الطلب وصلاحياته…",
              "Verifying request details and permissions…",
            )}
          </p>
        ) : (
          <div
            data-testid="operator-read-error"
            role="alert"
            className="space-y-3"
          >
            <p>
              {denied || isOperatorAccessDenial(detail.error)
                ? text(
                    "لم يعد الوصول لهذا الطلب مسموحاً. قد يتغير التكليف أو الدور أو التجميد؛ أعد القراءة دون تنفيذ.",
                    "Access to this request is no longer permitted. Assignment, role or freeze may have changed; read again without executing.",
                  )
                : text(
                    "تعذر تأكيد تفاصيل الطلب. أعد القراءة؛ لم تتأكد حالة جديدة.",
                    "Unable to confirm request details. Read again; no new state is confirmed.",
                  )}
            </p>
            <button
              type="button"
              data-testid="operator-fresh-read"
              className={operatorButtonClass}
              onClick={() => void freshRead()}
            >
              {text("قراءة حديثة", "Fresh read")}
            </button>
          </div>
        )}
      </div>
    );
  const allowed = item.allowedActions.filter(
    (value) =>
      (role === "admin" || value !== "assign") &&
      (value !== "execute" || item.kind !== "access"),
  );
  const needsReason =
    action === "need_info" || action === "close" || action === "assign";
  const prepare = () => {
    if (
      !action ||
      !allowed.includes(action) ||
      (needsReason && !reason.trim()) ||
      reason.trim().length > 1000 ||
      (action === "execute" &&
        (!/^\d+$/.test(months) ||
          !Number.isSafeInteger(Number(months)) ||
          Number(months) < 1 ||
          Number(months) > 12)) ||
      (action === "assign" &&
        assignment === "agent" &&
        (!/^[A-Za-z0-9_-]+$/.test(agentId.trim()) ||
          agentId.trim().length > 64))
    ) {
      setValidationError(true);
      return;
    }
    const decision: Decision = {
      id: item.id,
      version: item.version,
      key: newOperatorCommandKey(),
      action,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
      ...(action === "execute" ? { months: Number(months) } : {}),
      ...(action === "assign"
        ? { agentId: assignment === "admin" ? null : agentId.trim() }
        : {}),
    };
    setValidationError(false);
    mutation.reset();
    setCommand(Object.freeze(decision));
  };
  const lastAction = text(...lastActionLabel(item.lastAction));
  return (
    <div data-testid="operator-detail" className="space-y-4">
      {receipt && (
        <p role="status" className="rounded-lg border border-border p-3">
          {receipt}
        </p>
      )}
      <h3 className="break-words text-lg font-extrabold">
        <bdi dir="auto">{item.storeName}</bdi>
        {" · "}
        <bdi dir="ltr">{item.reference}</bdi>
      </h3>
      <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        {[
          [text("نوع الطلب", "Request type"), text(...kindLabels[item.kind])],
          [text("الحالة", "Status"), text(...statusLabels[item.status])],
          [
            text("المسؤول", "Assignee"),
            item.assigneeName ??
              (item.assigneeAgentId
                ? item.assigneeAgentId
                : text("الإدارة", "Administration")),
          ],
          [
            text("مدة الانتظار منذ الاستلام", "Wait since receipt"),
            `${waitingHours(item.createdAt)} ${text("ساعة", "hours")}`,
          ],
          [text("آخر إجراء", "Last action"), lastAction],
          [
            text("آخر تحديث · بغداد", "Last update · Baghdad"),
            operatorDate(item.updatedAt, language),
          ],
          [
            text("انتهاء الاستحقاق المثبت", "Confirmed entitlement end"),
            item.endDate
              ? operatorDate(item.endDate, language)
              : text("غير متاح", "Unavailable"),
          ],
        ].map(([label, value]) => (
          <div
            key={label}
            className="min-w-0 rounded-lg border border-border p-3"
          >
            <dt className="text-sm text-[var(--milon-muted)]">{label}</dt>
            <dd className="mt-1 break-words font-semibold">
              <bdi dir="auto">{value}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      <section
        className="space-y-2 rounded-lg border border-border p-3"
        aria-label={text("تواصل المالك", "Owner communication")}
      >
        <h4 className="font-bold">{text("رسالة المالك", "Owner message")}</h4>
        <p dir="auto" className="whitespace-pre-wrap break-words">
          {item.ownerMessage ??
            text("لا توجد رسالة مرفقة.", "No message attached.")}
        </p>
        <h4 className="font-bold">
          {text("السبب والخطوة المطلوبة", "Reason and required next step")}
        </h4>
        <p dir="auto" className="whitespace-pre-wrap break-words">
          {item.publicReason ??
            text(
              "لا يوجد طلب معلومة مسجل.",
              "No information request recorded.",
            )}
        </p>
      </section>
      <section
        className="space-y-3"
        aria-label={text("القرارات المسموحة", "Permitted decisions")}
      >
        <h4 className="font-bold">
          {text("القرارات المسموحة حالياً", "Currently permitted decisions")}
        </h4>
        {allowed.length === 0 && (
          <p data-testid="operator-actions-denied">
            {text(
              "لا يسمح الخادم بقرار لهذا الطلب الآن. راجع الحالة أو التكليف أو التجميد مع الإدارة؛ لا يتم فك التجميد هنا.",
              "The server permits no decision on this request now. Check state, assignment or freeze with administration; this flow never unfreezes a store.",
            )}
          </p>
        )}
        {item.kind === "access" && (
          <p>
            {text(
              "يحتاج نوع الاستحقاق حسم الإدارة قبل تنفيذ الاشتراك؛ لا تنفيذ آلي لطلب وصول غير محسوم.",
              "Administration must resolve the entitlement type before subscription execution; unresolved access requests cannot execute automatically.",
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {allowed.map((value) => (
            <button
              type="button"
              data-testid={`operator-action-${value}`}
              key={value}
              className={operatorButtonClass}
              disabled={!!command || mutation.isPending}
              aria-pressed={action === value}
              onClick={() => {
                setAction(value);
                setReason("");
                setMonths("");
                setAgentId("");
                setAssignment("admin");
                setValidationError(false);
                mutation.reset();
                setReceipt(null);
              }}
            >
              {text(...actionLabels[value])}
            </button>
          ))}
        </div>
      </section>
      {action && !command && (
        <form
          className="space-y-3 rounded-xl border border-border p-4"
          onSubmit={(event) => {
            event.preventDefault();
            prepare();
          }}
        >
          <h4
            ref={formHeading}
            tabIndex={-1}
            className="font-bold focus:outline-none"
          >
            {text(...actionLabels[action])}
          </h4>
          {(needsReason || action === "review") && (
            <label className="block space-y-1">
              {needsReason
                ? text(
                    "السبب والخطوة العملية المطلوبة *",
                    "Reason and actionable next step *",
                  )
                : text("ملاحظة المراجعة · اختيارية", "Review note · Optional")}
              <textarea
                data-testid="operator-reason"
                className={operatorInputClass}
                rows={3}
                dir="auto"
                required={needsReason}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          {(action === "need_info" || action === "close") && (
            <p className="text-sm">
              {text(
                "هذا السبب يظهر للمالك. اذكر ما يحتاج فعله، ولا تكتب ملاحظة داخلية.",
                "The owner sees this reason. State what they need to do; do not include internal notes.",
              )}
            </p>
          )}
          {action === "execute" && (
            <label className="block space-y-1">
              {text(
                "المدة بالأشهر * · من 1 إلى 12، اخترها صراحةً",
                "Duration in months * · 1 to 12, choose explicitly",
              )}
              <input
                data-testid="operator-months"
                className={operatorInputClass}
                type="number"
                min={1}
                max={12}
                step={1}
                required
                inputMode="numeric"
                value={months}
                onChange={(e) => setMonths(e.target.value)}
              />
            </label>
          )}
          {action === "assign" && (
            <fieldset className="space-y-3">
              <legend className="font-bold">
                {text("الجهة الجديدة", "New assignee")}
              </legend>
              <label className="block">
                {text("التوجيه", "Routing")}
                <select
                  className={operatorInputClass}
                  value={assignment}
                  onChange={(e) =>
                    setAssignment(e.target.value as "admin" | "agent")
                  }
                >
                  <option value="admin">
                    {text("الإدارة", "Administration")}
                  </option>
                  <option value="agent">
                    {text(
                      "وكيل مخوّل · يتحقق منه الخادم",
                      "Authorized agent · Verified by server",
                    )}
                  </option>
                </select>
              </label>
              {assignment === "agent" && (
                <label className="block">
                  {text("معرّف الوكيل المخوّل *", "Authorized agent ID *")}
                  <input
                    data-testid="operator-agent-id"
                    className={operatorInputClass}
                    required
                    value={agentId}
                    dir="ltr"
                    onChange={(e) => setAgentId(e.target.value)}
                  />
                </label>
              )}
              <p className="text-sm">
                {text(
                  "لا يُمنح دور جديد ولا يُفعّل وكيل معطل. يتحقق الخادم من صلاحية التكليف.",
                  "No new role is granted and no disabled agent is activated. The server verifies assignment eligibility.",
                )}
              </p>
            </fieldset>
          )}
          {validationError && (
            <p role="alert">
              {text(
                "أكمل السبب المطلوب والحقول الصالحة قبل التأكيد.",
                "Complete the required reason and valid fields before confirmation.",
              )}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={operatorButtonClass}
              data-testid="operator-prepare"
            >
              {text(
                "مراجعة القرار قبل التأكيد",
                "Review decision before confirming",
              )}
            </button>
            <button
              type="button"
              className={operatorButtonClass}
              onClick={() => setAction(null)}
            >
              {text("إلغاء", "Cancel")}
            </button>
          </div>
        </form>
      )}
      {command && (
        <section
          data-testid="operator-confirmation"
          className="space-y-3 rounded-xl border border-border p-4"
          aria-labelledby="operator-confirmation-title"
        >
          <h4
            id="operator-confirmation-title"
            ref={confirmationHeading}
            tabIndex={-1}
            className="font-extrabold focus:outline-none"
          >
            {text("تأكيد القرار", "Confirm decision")}
            {" · "}
            {text(...actionLabels[command.action])}
          </h4>
          <p>
            <bdi dir="auto">{item.storeName}</bdi>
            {" · "}
            <bdi dir="ltr">{item.reference}</bdi>
          </p>
          {command.action === "execute" ? (
            <>
              <p>
                {text(
                  uiCopy`سينفّذ الخادم اشتراك ${text(...kindLabels[item.kind])} لهذا المتجر لمدة ${command.months} شهر، ويثبت الاستحقاق الفعلي داخل المعاملة. الحالة مفعّل لا تُكتب يدوياً.`,
                  `The server will execute a real ${text(...kindLabels[item.kind]).toLowerCase()} subscription for this store for ${command.months} months and confirm entitlement inside the transaction. Activated is never set manually.`,
                )}
              </p>
              <p>
                {role === "agent"
                  ? text(
                      "ينفذ مسار الوكيل القواعد المالية الحالية ويثبت العمولة إن كانت مستحقة.",
                      "The agent path applies existing financial rules and records commission when due.",
                    )
                  : text(
                      "ينفذ مسار الإدارة القواعد الحالية ولا يضيف عمولة وكيل.",
                      "The administrator path applies existing rules without adding agent commission.",
                    )}
              </p>
              <p className="text-sm">
                {text(
                  "السعر والعملة وتاريخ النهاية تُحدد خادمياً؛ هذا العقد لا يوفر عرض سعر. لم نسجّل استلام مبلغ، ولا نغيّر التسعير أو نفك التجميد.",
                  "Price, currency and end date are determined by the server; this contract provides no quote. No payment receipt is recorded, pricing is unchanged and freezes are not lifted.",
                )}
              </p>
            </>
          ) : (
            <p>
              {command.action === "need_info"
                ? text(
                    "سيتوقف القرار بانتظار معلومة المالك مع السبب أدناه؛ لا تمديد ولا عمولة.",
                    "The request will wait for owner information with the reason below; no extension or commission.",
                  )
                : command.action === "close"
                  ? text(
                      "سيُغلق الطلب دون تفعيل أو تمديد، ويظهر السبب للمالك.",
                      "The request will close without activation or extension, and the owner will see the reason.",
                    )
                  : command.action === "assign"
                    ? text(
                        "سيُغيّر التكليف فقط مع حفظ السبب؛ لا تنفيذ اشتراك ولا منح صلاحيات.",
                        "Only assignment will change with the reason recorded; no subscription execution or permission grant.",
                      )
                    : text(
                        "سينتقل الطلب للمراجعة فقط؛ لا تنفيذ اشتراك ولا عمولة.",
                        "The request will move to review only; no subscription execution or commission.",
                      )}
            </p>
          )}
          {command.reason && (
            <p dir="auto" className="whitespace-pre-wrap break-words">
              {command.reason}
            </p>
          )}
          {command.action === "assign" && (
            <p>
              {text("الجهة الجديدة:", "New assignee:")}{" "}
              <bdi dir="auto">
                {command.agentId ?? text("الإدارة", "Administration")}
              </bdi>
            </p>
          )}
          {mutation.error && (
            <div
              data-testid="operator-action-error"
              role="alert"
              className="space-y-2"
            >
              <p>
                {text(
                  "لم تتأكد نتيجة القرار. بيانات القرار ونسخته ومفتاحه محفوظة لإعادة نفس المحاولة. قد يكون الحفظ تم قبل انقطاع الرد.",
                  "The decision result is unconfirmed. Its payload, version and key are retained for the same retry. It may have committed before the response was lost.",
                )}
              </p>
              <p className="break-words text-sm" dir="auto">
                {mutation.error.message}
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid={
                mutation.error ? "operator-action-retry" : "operator-confirm"
              }
              disabled={mutation.isPending}
              aria-busy={mutation.isPending}
              className={`${operatorButtonClass} counter-action-primary`}
              onClick={() => {
                if (
                  !submitting.current &&
                  !mutation.isPending &&
                  allowed.includes(command.action)
                ) {
                  submitting.current = true;
                  mutation.mutate(command);
                }
              }}
            >
              {mutation.isPending
                ? text("جارٍ حفظ القرار…", "Saving decision…")
                : mutation.error
                  ? text("إعادة نفس المحاولة", "Retry the same decision")
                  : command.action === "execute"
                    ? text(
                        "تأكيد التنفيذ الفعلي للاشتراك",
                        "Confirm real subscription execution",
                      )
                    : text("تأكيد حفظ القرار", "Confirm decision")}
            </button>
            {!mutation.error && (
              <button
                type="button"
                className={operatorButtonClass}
                disabled={mutation.isPending}
                onClick={() => {
                  setCommand(null);
                  mutation.reset();
                }}
              >
                {text("رجوع لتعديل القرار", "Back to edit decision")}
              </button>
            )}
            <button
              type="button"
              data-testid="operator-fresh-read"
              className={operatorButtonClass}
              disabled={mutation.isPending}
              onClick={() => void freshRead()}
            >
              {text(
                "ترك المحاولة وقراءة حديثة",
                "Leave this attempt and read fresh",
              )}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
