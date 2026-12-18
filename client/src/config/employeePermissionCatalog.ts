import {
  RESTRICTED_EMPLOYEE_PERMISSIONS,
  type DelegableEmployeePermission,
} from "@shared/employeePermissions";

export type EmployeePermissionKey = keyof typeof RESTRICTED_EMPLOYEE_PERMISSIONS;
export type EmployeePermissionValues = Record<EmployeePermissionKey, boolean>;
export type PermissionSensitivity = "financial" | "hr";

export type PermissionDetail = {
  id: DelegableEmployeePermission;
  label: string;
  labelEn: string;
  description: string;
  descriptionEn: string;
  sensitivity?: PermissionSensitivity;
};
export type PermissionGroup = {
  title: string;
  titleEn: string;
  permissions: PermissionDetail[];
};

// Match the server's permission keys exactly. Owner-only APIs (users/backup) are
// deliberately not offered as employee checkboxes even if old rows contain flags.
export const employeePermissionGroups: PermissionGroup[] = [
  { title: "المبيعات", titleEn: "Sales", permissions: [
    { id: "salesView", label: "عرض المبيعات", labelEn: "View sales", description: "مشاهدة السجل والفواتير", descriptionEn: "View sales records and invoices" },
    { id: "salesAdd", label: "بيع جديد", labelEn: "Create sale", description: "إنشاء فاتورة بيع", descriptionEn: "Create a sales invoice" },
    { id: "salesEdit", label: "تعديل البيع", labelEn: "Edit sale", description: "تعديل بيانات البيع المسموح بها", descriptionEn: "Edit permitted sale details" },
    { id: "salesDelete", label: "إلغاء الفاتورة", labelEn: "Cancel invoice", description: "إلغاء موثق بسبب، وليس حذفاً صامتاً", descriptionEn: "Cancel with a recorded reason; this is not silent deletion" },
  ] },
  { title: "المخزون والمشتريات", titleEn: "Inventory & purchasing", permissions: [
    { id: "inventoryView", label: "عرض المخزون", labelEn: "View inventory", description: "الأصناف والكميات", descriptionEn: "Items and quantities" },
    { id: "inventoryManage", label: "إدارة المخزون", labelEn: "Manage inventory", description: "إضافة وتعديل الأصناف", descriptionEn: "Add and edit items" },
    { id: "purchasesView", label: "عرض المشتريات", labelEn: "View purchases", description: "كشف المشتريات ودفعاتها", descriptionEn: "Purchases and their payments" },
    { id: "purchasesManage", label: "إدارة المشتريات", labelEn: "Manage purchases", description: "تسجيل وتعديل المشتريات", descriptionEn: "Record and edit purchases" },
    { id: "suppliersView", label: "عرض الموردين", labelEn: "View suppliers", description: "قائمة الموردين", descriptionEn: "Supplier directory" },
    { id: "suppliersManage", label: "إدارة الموردين", labelEn: "Manage suppliers", description: "إضافة وتعديل الموردين", descriptionEn: "Add and edit suppliers" },
    { id: "accessoriesView", label: "عرض الإكسسوارات", labelEn: "View accessories", description: "مخزون الإكسسوارات", descriptionEn: "Accessories inventory" },
    { id: "accessoriesManage", label: "إدارة الإكسسوارات", labelEn: "Manage accessories", description: "العمليات المتاحة في تبويب الإكسسوارات", descriptionEn: "Permitted actions in the accessories area" },
  ] },
  { title: "الصيانة", titleEn: "Maintenance", permissions: [
    { id: "maintenanceView", label: "عرض الصيانة", labelEn: "View maintenance", description: "الطلبات الداخلية والخارجية", descriptionEn: "Internal and external work orders" },
    { id: "maintenanceManage", label: "إدارة الصيانة العامة", labelEn: "Manage maintenance", description: "صلاحية توافق للعمليات القديمة", descriptionEn: "Compatibility permission for legacy maintenance actions" },
    { id: "maintenanceReceive", label: "استلام الأجهزة", labelEn: "Receive devices", description: "فتح طلب صيانة", descriptionEn: "Open a maintenance request" },
    { id: "maintenanceDiagnose", label: "التشخيص", labelEn: "Diagnose", description: "تحديث التشخيص والعمل", descriptionEn: "Update diagnosis and work" },
    { id: "maintenanceParts", label: "قطع الغيار", labelEn: "Parts", description: "صرف القطع واسترجاعها", descriptionEn: "Issue and return parts" },
    { id: "maintenancePrice", label: "التسعير", labelEn: "Set pricing", description: "تحديد أجور العمل", descriptionEn: "Set labour charges" },
    { id: "maintenanceComplete", label: "إكمال الإصلاح", labelEn: "Complete repair", description: "إغلاق العمل الفني", descriptionEn: "Close technical work" },
    { id: "maintenanceQa", label: "فحص الجودة", labelEn: "Quality assurance", description: "اعتماد نتيجة الفحص", descriptionEn: "Approve quality-check results" },
    { id: "maintenanceFinancialDelivery", label: "التسليم والتحصيل", labelEn: "Delivery & collection", description: "تسجيل التسليم والتحصيل", descriptionEn: "Record delivery and collection" },
    { id: "maintenanceCancel", label: "إلغاء الصيانة", labelEn: "Cancel maintenance", description: "إلغاء طلب بسبب موثق", descriptionEn: "Cancel a request with a recorded reason" },
  ] },
  { title: "المصروفات والإقفال", titleEn: "Expenses & period closing", permissions: [
    { id: "accountingView", label: "عرض المصروفات والإقفال", labelEn: "View expenses & period closing", description: "فتح صفحة المحاسبة وعرض مصروفات المتجر وتقاريره والفترات المسجلة؛ لا يسمح بإضافة مصروف أو إقفال فترة", descriptionEn: "Open accounting, view store expenses, accounting reports and recorded periods; does not allow expense creation or period closing", sensitivity: "financial" },
    { id: "accountingManage", label: "إدارة المصروفات والمحاسبة", labelEn: "Manage expenses & accounting", description: "تسجيل المصروفات والعمليات المالية المسموح بها، ومنها إيداع وسحب القاصة وتسويات التوصيل. المصروفات المرحلة محمية؛ إقفال الفترات وإعادة فتحها للمالك أو الإدارة فقط", descriptionEn: "Record expenses and permitted financial operations, including till deposits/withdrawals and delivery settlements. Posted expenses remain protected; period closing/reopening is owner or system-administrator only", sensitivity: "financial" },
  ] },
  { title: "الأموال والتقارير", titleEn: "Finance & reports", permissions: [
    { id: "journalView", label: "دفتر اليومية", labelEn: "General journal", description: "القيود المحاسبية التسلسلية؛ لا يُمنح لمدير الفرع", descriptionEn: "Sequential accounting entries; not included in the branch-manager template", sensitivity: "financial" },
    { id: "cashRegisterOperate", label: "فتح وإغلاق القاصة", labelEn: "Operate cash register", description: "فتح قاصة اليوم وإغلاقها بعدّ النقد فقط، دون رؤية الأرصدة أو الحركات أو الإيداع والسحب", descriptionEn: "Open and close the day's till by cash count only; no balances, movements, deposits, or withdrawals", sensitivity: "financial" },
    { id: "reportsView", label: "عرض التقارير", labelEn: "View reports", description: "التقارير والإحصاءات", descriptionEn: "Reports and statistics", sensitivity: "financial" },
    { id: "debtsView", label: "عرض الديون", labelEn: "View debts", description: "دفتر الديون", descriptionEn: "Debt ledger", sensitivity: "financial" },
    { id: "debtsManage", label: "إدارة الديون", labelEn: "Manage debts", description: "تسجيل الدفعات والالتزامات", descriptionEn: "Record payments and obligations", sensitivity: "financial" },
    { id: "installmentsView", label: "عرض الأقساط", labelEn: "View installments", description: "سجلات التقسيط", descriptionEn: "Installment records", sensitivity: "financial" },
    { id: "installmentsManage", label: "إدارة الأقساط", labelEn: "Manage installments", description: "تسجيل دفعات الأقساط", descriptionEn: "Record installment payments", sensitivity: "financial" },
    { id: "returnsView", label: "عرض المرتجعات", labelEn: "View returns", description: "المرتجعات والاستبدالات", descriptionEn: "Returns and exchanges", sensitivity: "financial" },
    { id: "returnsManage", label: "إدارة المرتجعات", labelEn: "Manage returns", description: "إجراء مرتجع أو استبدال", descriptionEn: "Process a return or exchange", sensitivity: "financial" },
  ] },
  { title: "العملاء والبرامج", titleEn: "Customers & programmes", permissions: [
    { id: "loyaltyView", label: "عرض الولاء", labelEn: "View loyalty", description: "النقاط والمكافآت", descriptionEn: "Points and rewards" },
    { id: "loyaltyManage", label: "إدارة الولاء", labelEn: "Manage loyalty", description: "إدارة النقاط والإعدادات", descriptionEn: "Manage points and settings" },
    { id: "gamesView", label: "عرض الألعاب", labelEn: "View games", description: "السحوبات والألعاب", descriptionEn: "Draws and games" },
    { id: "gamesManage", label: "إدارة الألعاب", labelEn: "Manage games", description: "الجوائز والإعدادات", descriptionEn: "Prizes and settings" },
  ] },
  { title: "شؤون الموظفين والحضور", titleEn: "People & attendance", permissions: [
    { id: "hrView", label: "فتح الموارد البشرية", labelEn: "Open HR", description: "الدخول إلى صفحة شؤون الموظفين", descriptionEn: "Access the people-management page", sensitivity: "hr" },
    { id: "hrManage", label: "إدارة شؤون الموظفين العامة", labelEn: "Manage general HR", description: "عمليات الموارد البشرية المشتركة", descriptionEn: "Shared HR operations", sensitivity: "hr" },
    { id: "hrEmployeesView", label: "عرض ملفات الموظفين", labelEn: "View employee files", description: "الأسماء والبيانات الوظيفية", descriptionEn: "Names and employment information", sensitivity: "hr" },
    { id: "hrEmployeesManage", label: "تعديل ملفات الموظفين", labelEn: "Manage employee files", description: "إضافة أو تعديل ملف موظف", descriptionEn: "Add or edit an employee file", sensitivity: "hr" },
    { id: "hrAttendanceView", label: "عرض البصمة", labelEn: "View attendance", description: "نتائج البصمة الذكية وأوقات الدخول والخروج", descriptionEn: "Smart-punch results and clock-in/out times", sensitivity: "hr" },
    { id: "hrAttendanceManage", label: "إدارة البصمة", labelEn: "Manage attendance", description: "موقع المتجر وأجهزة الموظفين وروابط التفعيل", descriptionEn: "Store location, employee devices, and activation links", sensitivity: "hr" },
    { id: "hrLeavesView", label: "عرض الإجازات", labelEn: "View leave", description: "طلبات الإجازة", descriptionEn: "Leave requests", sensitivity: "hr" },
    { id: "hrLeavesManage", label: "إدارة الإجازات", labelEn: "Manage leave", description: "قبول أو تعديل الإجازات", descriptionEn: "Approve or edit leave", sensitivity: "hr" },
    { id: "hrAdvancesView", label: "عرض السلف", labelEn: "View advances", description: "سلف الموظفين", descriptionEn: "Employee advances", sensitivity: "hr" },
    { id: "hrAdvancesManage", label: "إدارة السلف", labelEn: "Manage advances", description: "إنشاء أو سداد السلف", descriptionEn: "Create or settle advances", sensitivity: "hr" },
    { id: "hrPayrollView", label: "عرض الرواتب", labelEn: "View payroll", description: "كشوف الرواتب", descriptionEn: "Payroll statements", sensitivity: "hr" },
    { id: "hrPayrollManage", label: "إدارة الرواتب", labelEn: "Manage payroll", description: "اعتماد عمليات الرواتب", descriptionEn: "Approve payroll operations", sensitivity: "hr" },
    { id: "hrShiftsView", label: "عرض المناوبات", labelEn: "View shifts", description: "جداول الدوام", descriptionEn: "Work schedules", sensitivity: "hr" },
    { id: "hrShiftsManage", label: "إدارة المناوبات", labelEn: "Manage shifts", description: "تعديل جداول الدوام", descriptionEn: "Edit work schedules", sensitivity: "hr" },
    { id: "hrRewardsView", label: "عرض المكافآت", labelEn: "View rewards", description: "المكافآت والعقوبات", descriptionEn: "Rewards and penalties", sensitivity: "hr" },
    { id: "hrRewardsManage", label: "إدارة المكافآت", labelEn: "Manage rewards", description: "تعديل المكافآت والعقوبات", descriptionEn: "Edit rewards and penalties", sensitivity: "hr" },
    { id: "hrHolidaysView", label: "عرض العطلات", labelEn: "View holidays", description: "العطلات الرسمية", descriptionEn: "Official holidays", sensitivity: "hr" },
    { id: "hrHolidaysManage", label: "إدارة العطلات", labelEn: "Manage holidays", description: "إعداد العطلات", descriptionEn: "Set holidays", sensitivity: "hr" },
  ] },
  { title: "إعدادات المتجر", titleEn: "Store settings", permissions: [
    { id: "settingsAccess", label: "إعدادات المتجر", labelEn: "Store settings", description: "الوصول إلى بيانات المتجر؛ لا يتيح إدارة الموظفين", descriptionEn: "Access store information; does not allow employee management" },
    { id: "trashAccess", label: "المحذوفات", labelEn: "Trash", description: "الوصول إلى سجل المحذوفات", descriptionEn: "Access the deleted-records log" },
  ] },
];

export const employeeEditableKeys: DelegableEmployeePermission[] = employeePermissionGroups.flatMap(group => group.permissions.map(permission => permission.id));
export const ownerOnlyPermissionKeys = ["usersView", "usersManage", "backupAccess"] as const;
export const employeePermissionById = Object.fromEntries(
  employeePermissionGroups.flatMap(group => group.permissions.map(permission => [permission.id, permission])),
) as Record<DelegableEmployeePermission, PermissionDetail>;
export const employeeSensitivePermissionKeys = employeeEditableKeys.filter(key => Boolean(employeePermissionById[key].sensitivity));

export function snapshotEmployeePermissions(snapshot: Partial<Record<EmployeePermissionKey, boolean | null>>): EmployeePermissionValues {
  return Object.fromEntries(
    (Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS) as EmployeePermissionKey[]).map(key => [
      key, snapshot[key] === true,
    ])
  ) as EmployeePermissionValues;
}

export function setEmployeePermission(
  current: EmployeePermissionValues,
  key: EmployeePermissionKey,
  enabled: boolean,
): EmployeePermissionValues {
  if ((ownerOnlyPermissionKeys as readonly string[]).includes(key)) return current;
  return { ...current, [key]: enabled };
}

/** Only changed, employee-delegable flags are sent when editing an existing account. */
export function buildChangedEmployeePermissionPayload(
  baseline: EmployeePermissionValues,
  draft: EmployeePermissionValues,
): Partial<Record<DelegableEmployeePermission, boolean>> {
  return Object.fromEntries(
    employeeEditableKeys
      .filter(key => baseline[key] !== draft[key])
      .map(key => [key, draft[key] === true]),
  ) as Partial<Record<DelegableEmployeePermission, boolean>>;
}
