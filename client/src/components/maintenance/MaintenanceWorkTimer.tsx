import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import React, { useEffect, useMemo, useState } from "react";
import { Clock3, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMaintenanceLocalDraft } from "./MaintenanceLocalLeaveGuard";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Timestamp = string | number | Date | null | undefined;

function toTime(value: Timestamp) {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

function formatMinutes(minutes: number) {
  const safe = Math.max(0, Math.floor(minutes));
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;
  if (!hours) return `${rest} دقيقة`;
  return `${hours} س ${rest} د`;
}

export function MaintenanceWorkTimer(props: {
  status?: string | null;
  startedAt?: Timestamp;
  pausedAt?: Timestamp;
  totalPausedMinutes?: number | null;
  laborMinutes?: number | null;
  canControl?: boolean;
  isPending?: boolean;
  onPause?: (reason: string) => Promise<unknown> | void;
  onResume?: () => Promise<unknown> | void;
}) {
  const uiCopy = useDisplayCopy();
  const [now, setNow] = useState(() => Date.now());
  const [showPause, setShowPause] = useState(false);
  const [pauseReason, setPauseReason] = useState("");
  useWorkspaceLeaveGuard(showPause && Boolean(pauseReason.trim()), "لديك سبب إيقاف غير محفوظ. مغادرة الصفحة؟");
  useMaintenanceLocalDraft(showPause && Boolean(pauseReason.trim()), "لديك سبب إيقاف غير محفوظ. تبديل القسم يتجاهله؟", Boolean(props.isPending));

  useEffect(() => {
    if (props.status !== "in_progress" || !props.startedAt || props.pausedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [props.status, props.startedAt, props.pausedAt]);

  const minutes = useMemo(() => {
    if (props.status === "completed" && typeof props.laborMinutes === "number") return props.laborMinutes;
    const started = toTime(props.startedAt);
    if (!started) return 0;
    const end = props.pausedAt ? toTime(props.pausedAt) : now;
    return Math.max(0, Math.floor((end - started) / 60_000) - Number(props.totalPausedMinutes || 0));
  }, [props.status, props.laborMinutes, props.startedAt, props.pausedAt, props.totalPausedMinutes, now]);

  if (!props.startedAt && props.status !== "completed") return null;

  const submitPause = async () => {
    if (pauseReason.trim().length < 5) return;
    await props.onPause?.(pauseReason.trim());
    setPauseReason("");
    setShowPause(false);
  };

  return (
    <>
      <div className="counter-summary flex flex-wrap gap-2 rounded-none px-3 py-2 text-xs">
        <Clock3 className="h-4 w-4 text-[var(--counter-orange)]" />
        <span className="font-semibold">{uiCopy("وقت العمل الصافي: ")}{formatMinutes(minutes)}</span>
        {props.pausedAt && <span className="counter-status bg-amber-50 text-amber-800">{uiCopy("متوقف مؤقتاً")}</span>}
        {props.canControl && props.status === "in_progress" && (
          props.pausedAt ? (
            <Button type="button" size="sm" variant="outline" className="counter-action-secondary h-8 gap-1" disabled={props.isPending} onClick={() => props.onResume?.()}>
              <Play className="h-3.5 w-3.5" />{uiCopy(" استئناف")}</Button>
          ) : (
            <Button type="button" size="sm" variant="outline" className="counter-action-secondary h-8 gap-1" disabled={props.isPending} onClick={() => setShowPause(true)}>
              <Pause className="h-3.5 w-3.5" />{uiCopy(" إيقاف مؤقت")}</Button>
          )
        )}
      </div>

      <Dialog open={showPause} onOpenChange={setShowPause}>
        <DialogContent dir="rtl" className="sm:max-w-md rounded-[3px]">
          <DialogHeader><DialogTitle>{uiCopy("إيقاف وقت الصيانة مؤقتاً")}</DialogTitle><DialogDescription>{uiCopy("اكتب سبباً تشغيلياً واضحاً ليظهر في سجل أحداث الطلب.")}</DialogDescription></DialogHeader>
          <div className="space-y-2"><Label htmlFor="maintenance-pause-reason">{uiCopy("سبب الإيقاف")}</Label><Textarea id="maintenance-pause-reason" value={pauseReason} onChange={(event) => setPauseReason(event.target.value)} placeholder={uiCopy("مثال: بانتظار وصول قطعة الغيار")} /></div>
          <DialogFooter><Button type="button" variant="outline" className="counter-action-secondary" onClick={() => setShowPause(false)}>{uiCopy("رجوع")}</Button><Button type="button" className="counter-action-primary" disabled={pauseReason.trim().length < 5 || props.isPending} onClick={submitPause}>{uiCopy("حفظ الإيقاف")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
