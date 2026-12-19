export type HRWorkspaceDestination = "people" | "attendance" | "schedule" | "time-off" | "entitlements" | "payroll";
export type HRWorkspacePermissionCheck = (page: string) => boolean;

export const HR_WORKSPACE_DESTINATIONS = [
  { id: "people", title: "الموظفون والهيكل", description: "ملفات الموظفين والهيكل وأدلة الأداء، بمهمة واحدة في كل مرة." },
  { id: "attendance", title: "متابعة الحضور", description: "نتائج اليوم والخروج المفقود والتصحيح المدقق؛ بصمة الموظف تبقى مستقلة." },
  { id: "schedule", title: "الدوام والسياسات", description: "الورديات وأيام العمل وقواعد الخصم وتجهيز البصمة في مكان واضح." },
  { id: "time-off", title: "الإجازات والعطلات", description: "طلبات الإجازة وقراراتها وتقويم العطلات، دون خلط صلاحياتهما." },
  { id: "entitlements", title: "الاستحقاقات", description: "السلف وأقساطها والمكافآت والجزاءات، مع حفظ الأثر والعملات." },
  { id: "payroll", title: "الرواتب", description: "الفترة ومسيراتها؛ تحديث القائمة منفصل عن الاحتساب والصرف والتقرير." },
] as const satisfies ReadonlyArray<{ id: HRWorkspaceDestination; title: string; description: string }>;

export function canOpenHRDestination(
  destination: HRWorkspaceDestination,
  canView: HRWorkspacePermissionCheck,
  canManage: HRWorkspacePermissionCheck = () => false,
): boolean {
  switch (destination) {
    case "people": return canView("hrEmployees") === true;
    case "attendance": return canView("hrAttendance") === true;
    case "schedule": return canView("hrShifts") === true || (canView("hrAttendance") === true && canManage("hrAttendance") === true);
    case "time-off": return canView("hrLeaves") === true || canView("hrHolidays") === true;
    case "entitlements": return canView("hrAdvances") === true || canView("hrRewards") === true;
    case "payroll": return canView("hrPayroll") === true;
  }
}

type LegacyAlias = { destination: HRWorkspaceDestination; task: string | null; permission: string };
const HR_LEGACY_ALIASES: Readonly<Record<string, LegacyAlias>> = {
  dashboard: { destination: "people", task: "directory", permission: "hrEmployees" },
  employees: { destination: "people", task: "directory", permission: "hrEmployees" },
  departments: { destination: "people", task: "departments", permission: "hrEmployees" },
  performance: { destination: "people", task: "performance", permission: "hrEmployees" },
  shifts: { destination: "schedule", task: "shifts", permission: "hrShifts" },
  leaves: { destination: "time-off", task: "leaves", permission: "hrLeaves" },
  holidays: { destination: "time-off", task: "holidays", permission: "hrHolidays" },
  advances: { destination: "entitlements", task: "advances", permission: "hrAdvances" },
  rewards: { destination: "entitlements", task: "rewards", permission: "hrRewards" },
};

export type HRWorkspaceResolution = {
  destination: HRWorkspaceDestination | null;
  initialTask: string | null;
  status: "ready" | "denied" | "empty";
  canonicalSearch: string | null;
  requestedTitle: string;
};

/** Preserve unrelated query keys. Only the legacy navigation keys are consumed. */
function canonicalSearch(params: URLSearchParams, destination: HRWorkspaceDestination, task?: string | null): string {
  const next = new URLSearchParams(params);
  next.set("tab", destination);
  next.delete("section");
  if (task && !next.has("task")) next.set("task", task);
  return `?${next.toString()}`;
}

/**
 * Permission resolution is pure: no queries, redirects, defaults granting access,
 * persisted sub-tabs, or mounted hidden workspaces. Explicit forbidden links deny.
 */
export function resolveHRWorkspaceRoute(
  search: string,
  canView: HRWorkspacePermissionCheck,
  canManage: HRWorkspacePermissionCheck = () => false,
): HRWorkspaceResolution {
  const params = new URLSearchParams(search);
  const requested = params.get("tab");
  const scheduleAlias = requested === "attendance" && params.get("section") === "schedule";
  const alias = scheduleAlias ? HR_LEGACY_ALIASES.shifts : requested ? HR_LEGACY_ALIASES[requested] : undefined;
  if (alias) {
    const available = canView(alias.permission) === true;
    const descriptor = HR_WORKSPACE_DESTINATIONS.find((item) => item.id === alias.destination)!;
    return {
      destination: alias.destination,
      initialTask: alias.task,
      status: available ? "ready" : "denied",
      canonicalSearch: available ? canonicalSearch(params, alias.destination, alias.task) : null,
      requestedTitle: descriptor.title,
    };
  }
  const descriptor = HR_WORKSPACE_DESTINATIONS.find((item) => item.id === requested);
  if (descriptor) {
    const task = params.getAll("task").length === 1 ? params.get("task") : null;
    const taskAlias = Object.values(HR_LEGACY_ALIASES).find((item) => item.destination === descriptor.id && item.task === task);
    const available = canOpenHRDestination(descriptor.id, canView, canManage) && (!taskAlias || canView(taskAlias.permission) === true);
    return {
      destination: descriptor.id,
      initialTask: taskAlias?.task ?? null,
      status: available ? "ready" : "denied",
      canonicalSearch: available && params.has("section") ? canonicalSearch(params, descriptor.id) : null,
      requestedTitle: descriptor.title,
    };
  }
  const first = HR_WORKSPACE_DESTINATIONS.find((item) => canOpenHRDestination(item.id, canView, canManage));
  return {
    destination: first?.id ?? null,
    initialTask: null,
    status: first ? "ready" : "empty",
    canonicalSearch: requested && first ? canonicalSearch(params, first.id) : null,
    requestedTitle: first?.title ?? "الموارد البشرية",
  };
}
