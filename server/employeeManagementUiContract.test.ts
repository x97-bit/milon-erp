import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

function clientSource(relativePath: string) {
  return readFileSync(resolve(process.cwd(), "client", "src", relativePath), "utf8");
}

describe("employee management clarity UI contracts", () => {
  it("presents every employee permission as a named checkbox with explicit allowed state", () => {
    const accountsPanel = clientSource("components/hr/workspace/HRStaffAccountsPanel.tsx");
    const settingsPage = clientSource("pages/Settings.tsx");
    const settingsShortcut = clientSource("components/StoreStaffPermissionsPanel.tsx");
    const peopleAccess = clientSource("components/hr/workspace/HRPeopleAccountAccess.tsx");
    const editor = clientSource("components/EmployeePermissionsDialog.tsx");

    expect(accountsPanel).toContain("<EmployeePermissionsDialog");
    expect(peopleAccess).toContain('import("@/components/hr/workspace/HRStaffAccountsPanel")');
    expect(settingsPage).toContain("<StoreStaffPermissionsPanel />");
    expect(settingsShortcut).toContain('href="/hr"');
    expect(settingsShortcut).not.toContain("trpc.");
    expect(settingsShortcut).not.toContain("<EmployeePermissionsDialog");
    expect(editor).toContain('import { Checkbox } from "@/components/ui/checkbox"');
    expect(editor).toContain("checked={checked}");
    expect(editor).toContain("aria-label={text(permission.label, permission.labelEn)}");
    expect(editor).toContain("مراجعة وحفظ الصلاحيات");
    expect(editor).toContain("تأكيد الحفظ");
    expect(editor).toContain("تأكيد منح صلاحيات المال أو الموارد البشرية");
    expect(editor).toContain("buildChangedEmployeePermissionPayload");
    expect(editor).toContain("`صلاحيات ${account.displayName || account.username}`");
  });

  it("shows attendance only from the smart punch: a read-only daily log with no manual entry", () => {
    const attendance = clientSource("components/hr/SmartAttendanceActivity.tsx");
    expect(attendance).not.toContain("HRSmartAttendance");
    expect(existsSync(resolve(process.cwd(), "client/src/components/hr/HRAttendance.tsx"))).toBe(false);
    expect(attendance).toContain("trpc.hr.attendance.list.useQuery");
    expect(attendance).toContain("متابعة البصمة");
    expect(attendance).toContain("من البصمات المقبولة فقط");
    expect(attendance).toContain("لا توجد بصمة مقبولة");
    expect(attendance).toContain("max={today}");
    for (const removed of ["markBulk", "useMutation", "setQuickStatus", "markUnrecordedAsPresent", "اعتماد غير المسجلين حاضرين", "اعتماد الحضور", "توقيت وملاحظات", "attendanceQuickUi", 'type="time"', "<select"]) {
      expect(attendance, removed).not.toContain(removed);
    }
    const smart = clientSource("components/hr/HRSmartAttendance.tsx");
    expect(smart).not.toContain("التعديل اليدوي");
    expect(smart).toContain("<SmartAttendanceActivity");
    expect(smart).toContain('import { useDisplayCopy } from "@/lib/displayCopy"');
    expect(smart).toContain('const uiCopy = useDisplayCopy()');
    expect(smart).toContain('<nav aria-label={uiCopy("أقسام البصمة الذكية")}');
    expect(smart).toContain("data-smart-punch-audit");
    expect((smart.match(/attendance\.admin\.overview\.useQuery/g) ?? [])).toHaveLength(1);
    expect(attendance).not.toContain("attendance.admin.overview.useQuery");
    expect(smart).not.toContain('id="sa-face"');
    expect(smart).not.toContain('id="sa-liveness"');
    expect(smart).toContain("faceMatchEnabled: true");
    expect(smart).toContain("faceLiveness: true");
    expect(smart).toContain("<AttendanceSetupGuide");
    const hr = clientSource("pages/HRManagement.tsx");
    expect(hr).toContain('import("@/components/hr/workspace/HRAttendanceWorkspace")');
    expect(clientSource("lib/hrWorkspaceNavigation.ts")).toContain('title: "متابعة الحضور"');
    expect(hr).not.toContain("تسجيل حضور اليوم");
    const catalog = clientSource("config/employeePermissionCatalog.ts");
    expect(catalog).toContain('{ id: "hrAttendanceManage", label: "إدارة البصمة"');
    expect(catalog).not.toContain("تسجيل أو تعديل الحضور");
    expect(existsSync(resolve(process.cwd(), "client/src/lib/attendanceQuickUi.ts"))).toBe(false);
    const hrRouter = readFileSync(resolve(process.cwd(), "server", "hrRouter.ts"), "utf8");
    expect(hrRouter).not.toContain("markBulk");
    expect(hrRouter).not.toContain('source: "manual"');
  });
});
