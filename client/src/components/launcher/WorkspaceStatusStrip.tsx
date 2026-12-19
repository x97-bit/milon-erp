import { useDisplayLocale } from "@/lib/displayCopy";
import { useEffect, useState, useSyncExternalStore } from "react";

import { businessDate, businessDayEndUtcExclusive, businessDayStartUtc, BUSINESS_TIME_ZONE } from "@shared/businessDate";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/workspace-launcher-status.css";

function subscribeToNetwork(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

/** Local browser connectivity, not a claim that the server is reachable. */
const browserOnline = () => navigator.onLine;

function useBusinessToday() {
  const [day, setDay] = useState(() => businessDate());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = Date.now();
      const nextDay = businessDate(now);
      setDay(nextDay);
      timer = setTimeout(refresh, businessDayEndUtcExclusive(nextDay).getTime() - now);
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return day;
}

export function WorkspaceStatusStrip({ storeName, displayName }: { storeName: string; displayName: string }) {
  const displayLocale = useDisplayLocale();
  const { isRtl, language, text } = useWorkspaceLanguage();
  const day = useBusinessToday();
  const online = useSyncExternalStore(subscribeToNetwork, browserOnline, () => false);
  const dateLabel = new Intl.DateTimeFormat(displayLocale === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : isRtl ? "ar-IQ" : "en-GB", {
    timeZone: BUSINESS_TIME_ZONE, calendar: "gregory", day: "numeric", month: "short", year: "numeric",
  }).format(businessDayStartUtc(day));

  return (
      <footer className="workspace-status-strip studio-status print:hidden" lang={displayLocale ?? language} dir={isRtl ? "rtl" : "ltr"}
        aria-label={text("حالة مساحة العمل", "Workspace status")}>
        <div className="workspace-status-items">
          <span className="workspace-status-field" title={storeName}>{text("المتجر:", "Store:")} <bdi>{storeName}</bdi></span>
          <span className="workspace-status-field" title={displayName}>{text("المستخدم:", "User:")} <bdi>{displayName}</bdi></span>
          <time dateTime={day} aria-label={`${text("تاريخ اليوم", "Today")}: ${dateLabel}`}>{dateLabel}</time>
          <span className="workspace-status-network" data-workspace-network={online ? "online" : "offline"} role="status" aria-live="polite">
            <i aria-hidden="true" />{online ? text("متصل", "Online") : text("غير متصل", "Offline")}
          </span>
        </div>
      </footer>
  );
}
