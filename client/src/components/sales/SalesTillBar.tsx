import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { usePosPresentation } from "./pos/PosPresentation";
import * as React from "react";
import { Link } from "wouter";
import { AlertTriangle, CheckCircle2, Lock, RefreshCw } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { cn } from "@/lib/utils";
import { formatBaghdadTime } from "@/lib/cashCount";

export type SalesTillGate = {
  /** True only when the server confirmed today's till is open. */
  canSell: boolean;
  state: "loading" | "error" | "open" | "closed" | "stale";
  message: string | null;
  openedBy: string | null;
  openedAt: Date | string | null;
  refetch: () => void;
};

/** Today's till status for the sales screen. Unknown status never allows a sale. */
export function useSalesTillGate(): SalesTillGate {
  const uiCopy = useDisplayCopy();
  const { text, locale } = useWorkspaceLanguage();
  const { queryFailure } = usePosPresentation();
  const query = trpc.cashRegister.salesGate.useQuery(undefined, {
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const { refetch: refetchQuery } = query;
  const refetch = React.useCallback(() => { void refetchQuery(); }, [refetchQuery]);
  const none = { openedBy: null, openedAt: null, refetch };
  if (query.isError) {
    return { canSell: false, state: "error", message: queryFailure(query.error, text("تعذر التحقق من حالة القاصة؛ أعد المحاولة قبل البيع", "Could not verify the till. Retry before selling.")), ...none };
  }
  if (query.isLoading || !query.data) {
    return { canSell: false, state: "loading", message: text("جارٍ التحقق من القاصة…", "Checking today’s till…"), ...none };
  }
  const data = query.data;
  if (data.state === "closed") {
    return { canSell: false, state: "closed", message: text("القاصة مغلقة: لا يُسجَّل أي بيع قبل فتح قاصة اليوم", "Till closed: open today’s till before recording a sale"), ...none };
  }
  const opened = { openedBy: data.openedBy ?? null, openedAt: data.openedAt ?? null, refetch };
  if (data.state === "stale") {
    const message = locale === "ckb"
      ? `قاسەی ${data.sessionDate ?? "ڕۆژێکی پێشوو"} هێشتا کراوەیە؛ ئەمڕۆی بەغدا ${data.today} ـە. پارەکە بژمێرە و قاسەکە دابخە، پاشان قاسەی ئەمڕۆ بکەرەوە.`
      : text(
          uiCopy`قاصة يوم ${data.sessionDate ?? uiCopy("سابق")} ما زالت مفتوحة: تُغلق بعد عدّ النقد ثم تُفتح قاصة اليوم` + ` (${data.today})`,
          `The till for ${data.sessionDate ?? "an unknown date"} is still open; today in Baghdad is ${data.today}. Count cash and close it, then open today’s till.`
        );
    return { canSell: false, state: "stale", message, ...opened };
  }
  return { canSell: true, state: "open", message: null, ...opened };
}

/** Compact till status strip shown at the top of the sales screen. */
export function SalesTillBar({ gate, className }: { gate: SalesTillGate; className?: string }) {
  const { text, locale } = useWorkspaceLanguage();
  const { isAdmin, permissions } = usePermissions();
  const canOperateTill = isAdmin || permissions.accountingManage || permissions.cashRegisterOperate === true;
  if (gate.state === "open") {
    const time = formatBaghdadTime(gate.openedAt);
    return (
      <div
        role="status"
        data-testid="sales-till-bar"
        data-state="open"
        className={cn("pearl-till pearl-till-open flex min-w-0 items-center gap-2 rounded-xl border px-3 py-2", className)}
      >
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0">
          <strong className="font-semibold">{text("قاصة اليوم مفتوحة", "Today’s till is open")}</strong>
          {gate.openedBy ? <span className="opacity-80"> · {text("فتحها", "Opened by")} <bdi dir="auto">{gate.openedBy}</bdi>{time ? <> {text("الساعة", "at")} <bdi dir="ltr">{time}</bdi></> : null}</span> : null}
        </span>
      </div>
    );
  }

  if (gate.state === "loading") {
    return (
      <div role="status" data-testid="sales-till-bar" data-state="loading" className={cn("pearl-till flex items-center gap-2 rounded-xl border px-3 py-2", className)}>
        <Spinner className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{gate.message}</span>
      </div>
    );
  }

  const blocking = gate.state === "closed" || gate.state === "stale";
  return (
    <div
      role="alert"
      data-testid="sales-till-bar"
      data-state={gate.state}
      className={cn(
        "pearl-till flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2",
        blocking
          ? "pearl-till-blocked"
          : "pearl-till-warning",
        className,
      )}
    >
      <span className="flex min-w-0 flex-1 items-start gap-2">
        {gate.state === "closed" ? <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
        <span className="min-w-0">
          <strong className="font-semibold">{gate.message}</strong>
          {blocking && !canOperateTill ? <span className="block text-xs opacity-80">{text(gate.state === "stale" ? "اطلب من المسؤول عدّ النقد وإغلاق القاصة السابقة ثم فتح قاصة اليوم." : "اطلب من المسؤول فتح قاصة اليوم، ثم أكمل البيع.", gate.state === "stale" ? "Ask an authorized operator to count cash, close the previous till and open today’s till." : "Ask an authorized operator to open today’s till, then continue.")}</span> : null}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {blocking && canOperateTill ? (
          <Link href="/cash-register" className="inline-flex min-h-11 items-center rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90">
            {gate.state === "stale"
              ? locale === "ckb" ? "ژماردن و داخستنی قاسەی پێشوو" : text("عدّ وإغلاق القاصة السابقة", "Count and close previous till")
              : text("فتح القاصة", "Open till")}
          </Link>
        ) : null}
        <button
          type="button"
          onClick={gate.refetch}
          className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-current/20 px-3 text-xs font-semibold hover:opacity-80"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          {text("تحديث", "Refresh")}
        </button>
      </span>
    </div>
  );
}
