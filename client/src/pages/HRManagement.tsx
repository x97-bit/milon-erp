import { useDisplayCopy } from "@/lib/displayCopy";
import { lazy, Suspense, useEffect, useRef, useState, type MouseEvent } from "react";
import { Users, Fingerprint, Clock, CalendarOff, HandCoins, Banknote } from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { usePermissions } from "@/hooks/usePermissions";
import { CounterPage, CounterPageHeader } from "@/components/counter/CounterPage";
import { CounterIcon } from "@/components/counter/CounterIcon";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { HR_WORKSPACE_DESTINATIONS, canOpenHRDestination, resolveHRWorkspaceRoute, type HRWorkspaceDestination } from "@/lib/hrWorkspaceNavigation";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { hrPeopleAccountEmployeeId } from "@/components/hr/workspace/HRPeopleAccountAccess";
import { registerWorkspaceHistoryVeto } from "@/lib/navigationLeaveGuard";
import "@/styles/hr-workspace.css";
import "@/styles/pearl-10-hr.css";

const HRPeopleWorkspace = lazy(() => import("@/components/hr/workspace/HRPeopleWorkspace"));
const HRAttendanceWorkspace = lazy(() => import("@/components/hr/workspace/HRAttendanceWorkspace"));
const HRScheduleWorkspace = lazy(() => import("@/components/hr/workspace/HRScheduleWorkspace"));
const HRTimeOffWorkspace = lazy(() => import("@/components/hr/workspace/HRTimeOffWorkspace"));
const HREntitlementsWorkspace = lazy(() => import("@/components/hr/workspace/HREntitlementsWorkspace"));
const HRPayrollWorkspace = lazy(() => import("@/components/hr/workspace/HRPayrollWorkspace"));
const DESTINATION_ICONS = { people: Users, attendance: Fingerprint, schedule: Clock, "time-off": CalendarOff, entitlements: HandCoins, payroll: Banknote };
const BEFORE_NAVIGATION_EVENT = "milon:hr-before-navigation";
const DESTINATION_ENGLISH = {
  people: { title: "People & structure", description: "Employee records, structure and performance evidence. One active task at a time." },
  attendance: { title: "Attendance follow-up", description: "Daily results, missing checkout and audited corrections. Employee punches remain independent." },
  schedule: { title: "Shifts & policies", description: "Shifts, working days, deduction rules and punch setup in distinct tasks." },
  "time-off": { title: "Leave & holidays", description: "Leave requests and holiday records, with their separate permissions preserved." },
  entitlements: { title: "Entitlements", description: "Advances, instalments, rewards and penalties. Preserve audit trails and currencies." },
  payroll: { title: "Payroll", description: "Review the period and stored payrolls. Refresh, calculation, payment and evidence remain separate." },
} satisfies Record<HRWorkspaceDestination, { title: string; description: string }>;

function normalizedSearch(search: string): string {
  return new URLSearchParams(search).toString();
}

/** No business queries live here. A single selected, authorised workspace owns its data. */
export default function HRManagement() {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const { canView, canManage, isLoading, isError, refetch } = usePermissions();
  const [, setLocation] = useLocation();
  const observedSearch = useSearch();
  const [acceptedSearch, setAcceptedSearch] = useState(observedSearch);
  const [pendingNavigation, setPendingNavigation] = useState<string | null>(null);
  const [entryIntent, setEntryIntent] = useState<{ destination: HRWorkspaceDestination; task: string; canonicalSearch: string } | null>(null);
  const acceptedRef = useRef(acceptedSearch);
  const resolution = resolveHRWorkspaceRoute(acceptedSearch, canView, canManage);
  const current = HR_WORKSPACE_DESTINATIONS.find((item) => item.id === resolution.destination);
  const currentCanonicalSearch = `?${normalizedSearch(acceptedSearch)}`;
  const initialTask = resolution.initialTask ?? (entryIntent?.destination === resolution.destination && entryIntent.canonicalSearch === currentCanonicalSearch ? entryIntent.task : null);
  // Account/profile deep links remain tasks inside people, never HR permissions.
  // A selected ID must be unambiguous; an invalid ID never becomes store-wide.
  const peopleParams = new URLSearchParams(acceptedSearch);
  const requestedPeopleTask = peopleParams.get("task");
  const scopedPeopleIntent = requestedPeopleTask === "accounts" || requestedPeopleTask === "profile";
  const requestedEmployeeId = peopleParams.has("employeeId") ? peopleParams.get("employeeId") : null;
  const invalidPeopleIntent = scopedPeopleIntent && (
    resolution.destination !== "people"
    || (peopleParams.has("tab") && peopleParams.get("tab") !== "people")
    || peopleParams.getAll("task").length !== 1
    || peopleParams.getAll("tab").length > 1
    || peopleParams.getAll("employeeId").length > 1
    || (peopleParams.has("employeeId") && !hrPeopleAccountEmployeeId(requestedEmployeeId))
    || (requestedPeopleTask === "profile" && !hrPeopleAccountEmployeeId(requestedEmployeeId))
  );
  const visibleDestinations = HR_WORKSPACE_DESTINATIONS.filter((item) => canOpenHRDestination(item.id, canView, canManage));

  useEffect(() => { acceptedRef.current = acceptedSearch; }, [acceptedSearch]);

  const permitNavigation = (href: string): { permitted: boolean; handled: boolean } => {
    const event = new CustomEvent(BEFORE_NAVIGATION_EVENT, { cancelable: true, detail: { href, cause: "destination" } });
    const permitted = window.dispatchEvent(event);
    return { permitted, handled: Boolean((event.detail as { handled?: boolean }).handled) };
  };

  const acceptNavigation = (href: string, replace = false) => {
    const search = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
    acceptedRef.current = search;
    setAcceptedSearch(search);
    setEntryIntent(null);
    setLocation(href, { replace });
  };

  const requestNavigation = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    // Keep native open-in-new-tab and keyboard link behaviour, including safe hrefs.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (event.currentTarget.getAttribute("aria-current") === "page") return;
    if (normalizedSearch(href.split("?")[1] ?? "") === normalizedSearch(acceptedRef.current)) return;
    const result = permitNavigation(href);
    if (!result.permitted) { if (!result.handled) setPendingNavigation(href); }
    else acceptNavigation(href);
  };

  useEffect(() => registerWorkspaceHistoryVeto((from: URL, to: URL) => {
    if (from.origin !== to.origin || from.pathname !== "/hr" || to.pathname !== "/hr") return true;
    const search = to.search.slice(1);
    if (normalizedSearch(search) === normalizedSearch(acceptedRef.current)) return true;
    const href = `${to.pathname}${to.search}${to.hash}`;
    const event = new CustomEvent(BEFORE_NAVIGATION_EVENT, { cancelable: true, detail: { href, cause: "history" } });
    if (!window.dispatchEvent(event)) {
      if (!(event.detail as { handled?: boolean }).handled) setPendingNavigation(href);
      // The shared capture interceptor restores the native pointer. Never replace
      // the predecessor entry, or tell Wouter about the rejected destination.
      return false;
    }
    acceptedRef.current = search;
    setEntryIntent(null);
    setAcceptedSearch(search);
    return true;
  }), []);

  useEffect(() => {
    if (normalizedSearch(observedSearch) === normalizedSearch(acceptedRef.current)) return;
    const href = `/hr${observedSearch ? `?${normalizedSearch(observedSearch)}` : ""}`;
    const event = new CustomEvent(BEFORE_NAVIGATION_EVENT, { cancelable: true, detail: { href, cause: "history" } });
    if (!window.dispatchEvent(event)) {
      if (!(event.detail as { handled?: boolean }).handled) setPendingNavigation(href);
    } else {
      acceptedRef.current = observedSearch;
      setEntryIntent(null);
      setAcceptedSearch(observedSearch);
    }
  }, [observedSearch]);

  useEffect(() => {
    if (isLoading || isError || invalidPeopleIntent || resolution.status !== "ready" || !resolution.canonicalSearch || !resolution.destination) return;
    if (resolution.initialTask) setEntryIntent({ destination: resolution.destination, task: resolution.initialTask, canonicalSearch: resolution.canonicalSearch });
    const next = resolution.canonicalSearch.slice(1);
    acceptedRef.current = next;
    setAcceptedSearch(next);
    setLocation(`/hr${resolution.canonicalSearch}`, { replace: true });
  }, [isLoading, isError, invalidPeopleIntent, resolution.status, resolution.canonicalSearch, resolution.destination, resolution.initialTask, setLocation]);

  let content;
  if (isLoading) content = <OperationalQueryState kind="loading" title={text("جارٍ التحقق من صلاحيات الموارد البشرية", "Checking HR permissions")} />;
  else if (isError) content = <OperationalQueryState kind="error" title={text("تعذر التحقق من الصلاحيات", "Unable to verify permissions")} description={text("لم تُفتح بيانات أو أفعال غير مؤكدة الصلاحية.", "No data or actions with unverified permissions were opened.")} onRetry={() => { void refetch(); }} />;
  else if (resolution.status === "denied") content = <OperationalQueryState kind="error" title={text(uiCopy`لا تملك صلاحية ${resolution.requestedTitle}`, `No permission for ${current ? DESTINATION_ENGLISH[current.id].title : "this destination"}`)} description={text("الرابط المطلوب لم يُحوّل إلى قسم آخر. اختر وجهة مسموحة من الشريط.", "This requested link has not been redirected to another section. Choose a permitted destination.")} />;
  else if (resolution.status === "empty") content = <div className="hr-workspace-unavailable" role="status"><h2>{text("لا توجد وجهة HR مصرح بها لهذا الحساب", "No HR destination is permitted for this account")}</h2><p>{text("يحتاج الحساب صلاحية عرض وجهة محددة. لم تُعرض ملخصات أو أرقام عامة بدلاً عنها.", "The account needs permission to view a specific destination. No general totals or summaries were substituted.")}</p></div>;
  else if (invalidPeopleIntent) content = <OperationalQueryState kind="error" title={text("رابط مهمة الموظف غير صالح", "Invalid employee task link")} description={text("لم تُفتح بيانات أو حسابات من نطاق غير مؤكد. اختر وجهة مسموحة من الشريط.", "No data or accounts were opened for an unverified scope. Choose a permitted destination.")} />;
  else {
    switch (resolution.destination) {
      case "people": content = <HRPeopleWorkspace initialTask={scopedPeopleIntent ? requestedPeopleTask : initialTask} initialEmployeeId={scopedPeopleIntent ? requestedEmployeeId : null} />; break;
      case "attendance": content = <HRAttendanceWorkspace initialTask={initialTask} />; break;
      case "schedule": content = <HRScheduleWorkspace initialTask={initialTask} />; break;
      case "time-off": content = <HRTimeOffWorkspace initialTask={initialTask} />; break;
      case "entitlements": content = <HREntitlementsWorkspace initialTask={initialTask} />; break;
      case "payroll": content = <HRPayrollWorkspace initialTask={initialTask} />; break;
    }
  }

  return <CounterPage page="hr-management" className="hr-workspace pearl-hr milon-v8-page">
    <main className="hr-workspace-main min-w-0" data-milon-page="HRManagement" data-launcher-page-pending={isLoading || undefined}>
      <CounterPageHeader icon={current ? DESTINATION_ICONS[current.id] : Users} eyebrow={text("الموارد البشرية", "Human resources")} title={current ? text(current.title, DESTINATION_ENGLISH[current.id].title) : text("الموارد البشرية", "Human resources")} subtitle={current ? text(current.description, DESTINATION_ENGLISH[current.id].description) : text("اختر مهمة مصرحاً بها لهذا الحساب.", "Choose a task permitted for this account.")} />
      {!isLoading && !isError && visibleDestinations.length > 0 && <nav className="hr-workspace-navigation" aria-label={text("وجهات الموارد البشرية", "Human resources destinations")} data-hr-support-navigation>
        {visibleDestinations.map((item) => <a key={item.id} href={`/hr?tab=${item.id}`} aria-current={resolution.destination === item.id ? "page" : undefined} onClick={(event) => requestNavigation(event, `/hr?tab=${item.id}`)} className="hr-workspace-navigation-link">
          <CounterIcon icon={DESTINATION_ICONS[item.id]} kind="navigation" aria-hidden="true" /><span>{text(item.title, DESTINATION_ENGLISH[item.id].title)}</span>
        </a>)}
      </nav>}
      <div className="hr-workspace-content" data-hr-workspace-destination={resolution.status === "ready" && !isLoading && !isError ? resolution.destination : undefined}>
        <Suspense fallback={<div className="contents" data-launcher-page-pending><OperationalQueryState kind="loading" title={text(uiCopy`جارٍ فتح ${current?.title ?? uiCopy("المهمة")}`, `Opening ${current ? DESTINATION_ENGLISH[current.id].title : "task"}`)} /></div>}>{content}</Suspense>
      </div>
    </main>
    <AlertDialog open={pendingNavigation !== null} onOpenChange={(open) => { if (!open) setPendingNavigation(null); }}>
      <AlertDialogContent className="pearl-hr-dialog">
        <AlertDialogHeader><AlertDialogTitle>{text("توجد تعديلات غير محفوظة", "Unsaved changes")}</AlertDialogTitle><AlertDialogDescription>{text("المغادرة تتجاهل مسودة المهمة الحالية، ولا تحفظها تلقائياً أو تغير أي سجل. هل تريد البقاء أم تجاهل المسودة والانتقال؟", "Leaving discards the current task draft. It does not save automatically or change a record. Stay, or discard and continue?")}</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter className="milon-v8-dialog-footer"><AlertDialogCancel>{text("البقاء في المهمة", "Stay in this task")}</AlertDialogCancel><AlertDialogAction onClick={() => { const href = pendingNavigation; setPendingNavigation(null); if (href) acceptNavigation(href); }}>{text("تجاهل المسودة والانتقال", "Discard draft and continue")}</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </CounterPage>;
}
