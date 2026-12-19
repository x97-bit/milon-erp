import { useDisplayCopy } from "@/lib/displayCopy";
import * as React from "react";
import type { DailyMoneyReport, DailyMoneySession } from "@shared/dailyMoney";
import { formatBaghdadClock, formatBaghdadDateTime, formatBusinessDay } from "@/utils/dailyMoneyExports";
import { EmptyNote, Money, Pill, directionTone } from "./format";
import { isNonZero } from "./selectors";

type Recon = DailyMoneyReport["cashReconciliation"];

function ReconTerm({
  label,
  children,
  emphasis = "none",
}: {
  label: string;
  children: React.ReactNode;
  emphasis?: "none" | "total" | "good" | "bad";
}) {
  const tone =
    emphasis === "bad"
      ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200"
      : emphasis === "good"
        ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100"
        : emphasis === "total"
          ? "bg-muted/60 text-foreground"
          : "text-foreground";
  return (
    <div className={`flex items-start justify-between gap-4 px-4 py-3 lg:flex-col lg:items-stretch lg:justify-start lg:gap-1.5 lg:px-3.5 ${tone}`}>
      <dt className={`text-sm leading-5 ${emphasis === "none" ? "text-muted-foreground" : "font-semibold"}`}>{label}</dt>
      <dd className={`text-end lg:text-start ${emphasis === "none" ? "font-semibold" : "font-bold"} lg:[&>span]:items-start`}>{children}</dd>
    </div>
  );
}

function pendingText(rec: Recon) {
  return rec.sessionsCount === 0 ? "لم تُفتح قاصة" : "لم تُغلق بعد";
}

/** opening + in − out (± reopening gaps) = expected, compared with the count at close. */
function ReconStatement({ rec, showUsd }: { rec: Recon; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  const hasGaps = isNonZero(rec.openingGapsIQD, rec.openingGapsUSD);
  const counted = rec.countedIQD;
  const diff = rec.differenceIQD;
  const diffIsZero = diff !== null && diff === 0 && (rec.differenceUSD ?? 0) === 0;
  const diffEmphasis = diff === null ? "total" : diffIsZero ? "good" : rec.allClosed ? "bad" : "total";
  return (
    <dl
      className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-xl border border-border lg:auto-cols-fr lg:grid-flow-col lg:divide-x lg:divide-y-0 lg:divide-x-reverse"
      data-daily-money-recon
    >
      <ReconTerm label={rec.sessionsCount > 1 ? uiCopy(`افتتاح أول جلسة`) : uiCopy("رصيد الافتتاح")}>
        <Money iqd={rec.openingIQD} usd={rec.openingUSD} showUsd={showUsd} />
      </ReconTerm>
      <ReconTerm label={uiCopy("+ نقد داخل")}>
        <Money iqd={rec.inIQD} usd={rec.inUSD} showUsd={showUsd} sign="in" className={directionTone("in")} />
      </ReconTerm>
      <ReconTerm label={uiCopy("− نقد خارج")}>
        <Money iqd={rec.outIQD} usd={rec.outUSD} showUsd={showUsd} sign="out" className={directionTone("out")} />
      </ReconTerm>
      {hasGaps ? (
        <ReconTerm label={uiCopy("± فرق إعادة الافتتاح")}>
          <Money iqd={rec.openingGapsIQD} usd={rec.openingGapsUSD} showUsd={showUsd} sign="net" />
        </ReconTerm>
      ) : null}
      <ReconTerm label={uiCopy("= المفروض في القاصة")} emphasis="total">
        <Money iqd={rec.expectedIQD} usd={rec.expectedUSD} showUsd={showUsd} />
      </ReconTerm>
      <ReconTerm label={uiCopy("المعدود عند الإغلاق")}>
        {counted === null ? <span className="text-sm font-normal text-muted-foreground">{pendingText(rec)}</span> : <Money iqd={counted} usd={rec.countedUSD} showUsd={showUsd} />}
      </ReconTerm>
      <ReconTerm label={uiCopy("الفرق (عجز − / فائض +)")} emphasis={diffEmphasis}>
        {diff === null ? (
          <span className="text-sm font-normal text-muted-foreground">{pendingText(rec)}</span>
        ) : diffIsZero ? (
          <span>{uiCopy("مطابق")}</span>
        ) : (
          <Money iqd={diff} usd={rec.differenceUSD} showUsd={showUsd} sign="net" />
        )}
      </ReconTerm>
    </dl>
  );
}

function SessionDifference({ session, showUsd }: { session: DailyMoneySession; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  if (session.status !== "closed" || session.differenceIQD === null) return <span className="text-muted-foreground">—</span>;
  if (!isNonZero(session.differenceIQD, session.differenceUSD)) return <span className="font-semibold text-emerald-700 dark:text-emerald-300">{uiCopy("مطابق")}</span>;
  return <Money iqd={session.differenceIQD} usd={session.differenceUSD} showUsd={showUsd} sign="net" className="font-bold text-red-700 dark:text-red-400" />;
}

function SessionStatus({ session }: { session: DailyMoneySession }) {
  const uiCopy = useDisplayCopy();
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      <Pill tone={session.status === "closed" ? "neutral" : "primary"}>{session.status === "closed" ? uiCopy("مغلقة") : uiCopy("مفتوحة")}</Pill>
      {session.stale ? <Pill tone="warning">{uiCopy("من يوم آخر")}</Pill> : null}
    </span>
  );
}

function transactionsText(session: DailyMoneySession) {
  return session.dayTransactionsCount !== session.transactionsCount
    ? `${session.transactionsCount} (في اليوم ${session.dayTransactionsCount})`
    : String(session.transactionsCount);
}

function SessionsTable({ sessions, showUsd }: { sessions: DailyMoneySession[]; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  return (
    <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
      <table className="w-full min-w-[54rem] border-collapse text-sm" data-daily-money-sessions>
        <caption className="sr-only">{uiCopy("جلسات القاصة")}</caption>
        <thead className="bg-muted/40 text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2.5 text-start font-semibold">{uiCopy("الجلسة")}</th>
            <th scope="col" className="px-3 py-2.5 text-start font-semibold">{uiCopy("فُتحت")}</th>
            <th scope="col" className="px-3 py-2.5 text-start font-semibold">{uiCopy("أُغلقت")}</th>
            <th scope="col" className="px-3 py-2.5 text-end font-semibold">{uiCopy("الافتتاح")}</th>
            <th scope="col" className="px-3 py-2.5 text-end font-semibold">{uiCopy("المتوقع")}</th>
            <th scope="col" className="px-3 py-2.5 text-end font-semibold">{uiCopy("المعدود")}</th>
            <th scope="col" className="px-3 py-2.5 text-end font-semibold">{uiCopy("الفرق")}</th>
            <th scope="col" className="px-3 py-2.5 text-end font-semibold">{uiCopy("الحركات")}</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((session) => (
            <tr key={session.id} className="border-t border-border/70 align-top" data-session-status={session.status} data-session-stale={session.stale ? "true" : "false"}>
              <th scope="row" className="px-3 py-3 text-start font-normal">
                <span className="block font-semibold text-foreground"><bdi dir="ltr">{formatBusinessDay(session.sessionDate)}</bdi></span>
                <span className="mt-1 block"><SessionStatus session={session} /></span>
              </th>
              <td className="px-3 py-3">
                <span className="block text-foreground">{session.openedBy}</span>
                <bdi dir="ltr" className="block text-xs tabular-nums text-muted-foreground">{formatBaghdadDateTime(session.openedAt)}</bdi>
              </td>
              <td className="px-3 py-3">
                {session.status === "closed" ? (
                  <>
                    <span className="block text-foreground">{session.closedBy || "—"}</span>
                    <bdi dir="ltr" className="block text-xs tabular-nums text-muted-foreground">{formatBaghdadDateTime(session.closedAt)}</bdi>
                  </>
                ) : (
                  <span className="text-muted-foreground">{uiCopy("لم تُغلق بعد")}</span>
                )}
              </td>
              <td className="px-3 py-3 text-end"><Money iqd={session.openingIQD} usd={session.openingUSD} showUsd={showUsd} /></td>
              <td className="px-3 py-3 text-end"><Money iqd={session.expectedIQD} usd={session.expectedUSD} showUsd={showUsd} /></td>
              <td className="px-3 py-3 text-end">{session.status === "closed" && session.countedIQD !== null ? <Money iqd={session.countedIQD} usd={session.countedUSD} showUsd={showUsd} /> : <span className="text-muted-foreground">—</span>}</td>
              <td className="px-3 py-3 text-end"><SessionDifference session={session} showUsd={showUsd} /></td>
              <td className="px-3 py-3 text-end tabular-nums text-muted-foreground">{transactionsText(session)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SessionCards({ sessions, showUsd }: { sessions: DailyMoneySession[]; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  return (
    <ul className="space-y-2 md:hidden" aria-label={uiCopy("جلسات القاصة")} data-daily-money-session-cards>
      {sessions.map((session) => (
        <li key={session.id} className="rounded-xl border border-border px-3.5 py-3" data-session-status={session.status} data-session-stale={session.stale ? "true" : "false"}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-foreground">{uiCopy("جلسة ")}<bdi dir="ltr">{formatBusinessDay(session.sessionDate)}</bdi></p>
            <SessionStatus session={session} />
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {session.openedBy} <bdi dir="ltr">{formatBaghdadClock(session.openedAt)}</bdi>
            {session.status === "closed" ? <> ← {session.closedBy || "—"} <bdi dir="ltr">{formatBaghdadClock(session.closedAt)}</bdi></> : uiCopy(" · لم تُغلق بعد")}
            {" · "}{transactionsText(session)}{uiCopy(" حركة")}</p>
          <dl className="mt-2 space-y-1 border-t border-border/70 pt-2 text-sm">
            <div className="flex items-start justify-between gap-3"><dt className="text-muted-foreground">{uiCopy("الافتتاح")}</dt><dd><Money iqd={session.openingIQD} usd={session.openingUSD} showUsd={showUsd} /></dd></div>
            <div className="flex items-start justify-between gap-3"><dt className="text-muted-foreground">{uiCopy("المتوقع")}</dt><dd><Money iqd={session.expectedIQD} usd={session.expectedUSD} showUsd={showUsd} /></dd></div>
            {session.status === "closed" && session.countedIQD !== null ? (
              <div className="flex items-start justify-between gap-3"><dt className="text-muted-foreground">{uiCopy("المعدود")}</dt><dd><Money iqd={session.countedIQD} usd={session.countedUSD} showUsd={showUsd} /></dd></div>
            ) : null}
            <div className="flex items-start justify-between gap-3"><dt className="text-muted-foreground">{uiCopy("الفرق")}</dt><dd><SessionDifference session={session} showUsd={showUsd} /></dd></div>
          </dl>
        </li>
      ))}
    </ul>
  );
}

export function TillReconciliation({ report, showUsd }: { report: DailyMoneyReport; showUsd: boolean }) {
  const uiCopy = useDisplayCopy();
  const rec = report.cashReconciliation;
  return (
    <div className="space-y-4">
      <ReconStatement rec={rec} showUsd={showUsd} />
      {rec.sessionsCount > 1 ? (
        <p className="text-xs leading-relaxed text-muted-foreground [text-wrap:pretty]" data-daily-money-multi-session>{uiCopy("فُتحت القاصة ")}{rec.sessionsCount}{uiCopy(" مرات في هذا اليوم. الحساب يبدأ من افتتاح أول جلسة ويستمر عبر الجلسات، لذلك يجمع الفرق كل عجز أو فائض سُجّل عند أي إغلاق في اليوم.")}</p>
      ) : null}
      {report.sessions.length ? (
        <>
          <SessionsTable sessions={report.sessions} showUsd={showUsd} />
          <SessionCards sessions={report.sessions} showUsd={showUsd} />
        </>
      ) : (
        <EmptyNote>{uiCopy("لا توجد جلسة قاصة لهذا اليوم.")}</EmptyNote>
      )}
    </div>
  );
}
