/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  canManage: true,
  payrolls: [{ id: "payroll-a", employeeId: "employee-a", netSalary: 100_000, baseSalary: 100_000, bonuses: 0, deductions: 0, overtimePay: 0, advancesDeducted: 0, currency: "IQD", status: "draft" }] as any[],
  employees: [{ id: "employee-a", name: "موظف الاختبار" }],
  fetchReport: vi.fn(),
  invalidated: vi.fn(async () => undefined),
  listRefetch: vi.fn(async () => undefined),
  generate: { isPending: false, mutate: vi.fn() },
  confirm: { isPending: false, mutateAsync: vi.fn() },
  markPaid: { isPending: false, mutate: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
  pdf: vi.fn(async () => undefined),
  xlsx: vi.fn(async () => undefined),
  html2canvas: vi.fn(),
  jsPDF: vi.fn(),
  savedPdf: vi.fn(),
  pdfDocuments: [] as any[],
}));

vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ hr: { payroll: { invalidate: mocks.invalidated, attendanceReport: { fetch: mocks.fetchReport } } } }),
  hr: {
    payroll: {
      list: { useQuery: () => ({ data: mocks.payrolls, isLoading: false, isFetching: false, refetch: mocks.listRefetch }) },
      employeeStatement: { useQuery: () => ({ data: null, isLoading: false, isFetching: false, refetch: vi.fn() }) },
      attendanceReport: { useQuery: () => ({ data: undefined }) },
      generate: { useMutation: () => mocks.generate },
      confirm: { useMutation: () => mocks.confirm },
      markPaid: { useMutation: () => mocks.markPaid },
    },
    employees: { list: { useQuery: () => ({ data: mocks.employees }) } },
  },
} }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canManage: (scope: string) => scope === "hrPayroll" && mocks.canManage }) }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/utils/hrPayrollAttendanceReportExports", () => ({
  downloadHRPayrollAttendancePdf: mocks.pdf,
  downloadHRPayrollAttendanceExcel: mocks.xlsx,
}));
vi.mock("html2canvas", () => ({ default: mocks.html2canvas }));
vi.mock("@/utils/originCleanRasterLogo", () => ({
  prepareOriginCleanRasterLogo: vi.fn(async () => ({ kind: "text", reason: "synthetic-no-network" })),
}));
vi.mock("jspdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("jspdf")>();
  class NativePdfWithSaveSpy extends actual.jsPDF {
    constructor(options?: any) {
      super(options);
      mocks.jsPDF(options);
      this.save = mocks.savedPdf;
      mocks.pdfDocuments.push(this);
    }
  }
  return { ...actual, jsPDF: NativePdfWithSaveSpy, default: NativePdfWithSaveSpy };
});

import { HRPayroll } from "@/components/hr/HRPayroll";

let root: Root;
let host: HTMLDivElement;

const generatedAt = "2026-10-25T21:15:00.000Z";

function reportWithDays(days: any[], reason?: string) {
  return {
    store: { name: "متجر الاختبار" },
    period: { month: 10, year: 2026, from: "2026-10-01", to: "2026-10-31", throughDate: "2026-10-25" },
    generatedAt,
    totalsByCurrency: [{ currency: "IQD", net: 100_000, employeeCount: 1 }],
    employees: [{
      id: "employee-a",
      name: "موظف الاختبار",
      currency: "IQD",
      payroll: { id: "payroll-a", status: "draft", base: 100_000, overtime: 0, bonuses: 0, deductions: 0, advances: 0, net: 100_000, updatedAt: generatedAt, paidAt: null, locked: false },
      attendance: {
        summary: { presentDays: days.length, absentDays: 0, lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, workedMinutes: days.length * 480, missingCheckoutDays: 0 },
        days: days.map((date, index) => ({
          date,
          status: "present",
          checkInTime: "09:00",
          checkOutTime: "17:00",
          workedMinutes: 480,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          overtimeMinutes: 0,
          missingCheckout: false,
          correction: index === 0 && reason ? { source: "admin_correction", correctedAt: generatedAt, correctedByName: "المدير", reason } : null,
        })),
      },
    }],
  } as any;
}

function missingCheckoutEvidence({ historical }: { historical: boolean }) {
  const components = historical
    ? { absence: 5000, late: 0, earlyLeave: 0, total: 5000 }
    : { absence: 0, late: 0, earlyLeave: 0, total: 0 };
  return {
    kind: "attendance_deduction_evidence_v1",
    verification: historical ? "verified_snapshot" : "current_rules_estimate",
    basis: historical ? "saved_snapshot" : "current_rules",
    comparison: {
      snapshot: historical ? components : null,
      estimated: historical ? null : components,
      reconciliation: historical ? "matches_snapshot" : "not_comparable",
    },
    provisional: !historical,
    policyVersion: historical ? "legacy_missing_out_half_day_v1" : "missing_out_review_v2",
    historical,
    review: { required: !historical, reason: historical ? null : "missing_checkout" },
    currency: "IQD",
    method: { monthlyRounding: "component_monthly_rounding", allocation: "largest_remainder_by_date" },
    scheduled: { start: "09:00", end: "17:00", nightShift: false },
    actual: { in: "09:10", out: null },
    late: { rawMinutes: 10, engineChargeableMinutes: 0, chargeableMinutes: 0, graceMinutes: 10, lateCountMode: "after_grace", perMinuteRate: 100 },
    absence: { units: historical ? 0.5 : 0, dailyRate: 10000, absentDeductionDays: 1, reason: historical ? "سجل تاريخي قديم: انصراف مفقود حُوّل آنذاك إلى نصف يوم." : "انصراف غير مسجل يحتاج معالجة." },
    outsideDuringShiftMinutes: 0,
    components,
    componentReasons: { absence: historical ? "نصف يوم تاريخي محفوظ." : "لا غياب محسوب.", late: "لا تأخير محمل.", earlyLeave: "لا خروج مبكر محمل." },
    monthlyComponentTotals: { absence: components.absence, late: components.late, earlyLeave: components.earlyLeave },
    totalAmount: components.total,
    reason: historical
      ? "دليل مالي تاريخي محفوظ وفق سياسة سابقة؛ لا يُعاد احتسابه بالقواعد الحالية."
      : "انصراف غير مسجل — يحتاج معالجة إدارية؛ لا مبلغ نهائي.",
  };
}

function reportWithMissingCheckoutEvidence() {
  const report = reportWithDays(["2026-10-24", "2026-10-25"]);
  const [current, historical] = report.employees[0].attendance.days;
  Object.assign(current, {
    status: "انصراف غير مسجل — يحتاج معالجة",
    checkInTime: "09:10",
    checkOutTime: null,
    workedMinutes: null,
    lateMinutes: 0,
    earlyLeaveMinutes: null,
    overtimeMinutes: null,
    missingCheckout: true,
    deduction: missingCheckoutEvidence({ historical: false }),
  });
  Object.assign(historical, {
    status: "انصراف غير مسجل — يحتاج معالجة",
    checkInTime: "09:10",
    checkOutTime: null,
    workedMinutes: null,
    lateMinutes: 0,
    earlyLeaveMinutes: null,
    overtimeMinutes: null,
    missingCheckout: true,
    deduction: missingCheckoutEvidence({ historical: true }),
  });
  report.employees[0].attendance.summary = {
    presentDays: 2,
    absentDays: 0,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    overtimeMinutes: 0,
    workedMinutes: 0,
    missingCheckoutDays: 2,
  };
  return report;
}

function buttonByText(text: string) {
  return [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes(text));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.canManage = true;
  mocks.payrolls = [{ id: "payroll-a", employeeId: "employee-a", netSalary: 100_000, baseSalary: 100_000, bonuses: 0, deductions: 0, overtimePay: 0, advancesDeducted: 0, currency: "IQD", status: "draft" }];
  mocks.fetchReport.mockReset();
  mocks.pdf.mockClear(); mocks.xlsx.mockClear(); mocks.toast.success.mockClear(); mocks.toast.error.mockClear();
  mocks.generate.mutate.mockClear(); mocks.confirm.mutateAsync.mockReset(); mocks.markPaid.mutate.mockClear();
  mocks.invalidated.mockClear(); mocks.listRefetch.mockClear();
  mocks.html2canvas.mockReset(); mocks.jsPDF.mockReset(); mocks.savedPdf.mockClear();
  mocks.pdfDocuments.length = 0;
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("تصدير تقرير الحضور والرواتب", () => {
  it("does not download or substitute old payroll data when the fresh report request fails", async () => {
    mocks.fetchReport.mockRejectedValueOnce(new Error("تعذر التقرير الحديث"));
    await act(async () => root.render(createElement(HRPayroll)));

    const pdfButton = buttonByText("PDF للفترة");
    expect(pdfButton).toBeTruthy();
    await act(async () => { pdfButton?.click(); await Promise.resolve(); });

    expect(mocks.fetchReport).toHaveBeenCalledWith(expect.objectContaining({ month: expect.any(Number), year: expect.any(Number), employeeId: undefined }), expect.objectContaining({ staleTime: 0, retry: false }));
    expect(mocks.pdf).not.toHaveBeenCalled();
    expect(mocks.xlsx).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalledWith("تعذر التقرير الحديث");
  });

  it("ignores an older report response after the user changes reporting period", async () => {
    let resolveFirst: ((value: any) => void) | undefined;
    mocks.fetchReport.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    await act(async () => root.render(createElement(HRPayroll)));

    await act(async () => { buttonByText("PDF للفترة")?.click(); });
    const monthSelect = host.querySelector<HTMLButtonElement>("[aria-label='شهر الرواتب']");
    // The Select trigger is not opened in this test; a native input year change still changes the period and invalidates the request sequence.
    const year = host.querySelector<HTMLInputElement>("[aria-label='سنة الرواتب']");
    expect(monthSelect).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(year, "2027");
      year?.dispatchEvent(new Event("input", { bubbles: true }));
      year?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => { resolveFirst?.({ employees: [] }); });

    expect(mocks.pdf).not.toHaveBeenCalled();
  });

  it("preserves the original generate and confirm controls for a payroll manager", async () => {
    mocks.confirm.mutateAsync.mockResolvedValueOnce({ count: 1 });
    await act(async () => root.render(createElement(HRPayroll)));

    await act(async () => { host.querySelector<HTMLButtonElement>("[data-payroll-generate]")?.click(); });
    expect(mocks.generate.mutate).toHaveBeenCalledWith(expect.objectContaining({ month: expect.any(Number), year: expect.any(Number) }));

    await act(async () => { host.querySelector<HTMLButtonElement>("[data-payroll-confirm]")?.click(); await Promise.resolve(); });
    expect(mocks.confirm.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ month: expect.any(Number), year: expect.any(Number) }));
  });
});

describe("HR PDF exporter boundaries", () => {
  it("keeps full v1 historical evidence while current v2 open attendance remains review-only, without manufacturing checkout quantities", async () => {
    const { buildHRPayrollAttendancePdfHtml } = await vi.importActual<typeof import("@/utils/hrPayrollAttendanceReportExports")>("@/utils/hrPayrollAttendanceReportExports");
    const html = buildHRPayrollAttendancePdfHtml(reportWithMissingCheckoutEvidence());
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const rows = [...parsed.querySelectorAll("section tbody tr")].map((row) => row.textContent ?? "");

    expect(rows[0]).toContain("مراجعة إدارية مطلوبة");
    expect(rows[0]).toContain("مراجعة مطلوبة — لا مبلغ نهائي");
    expect(rows[0]).not.toContain("5,000 IQD");
    expect(rows[1]).toContain("دليل مالي تاريخي محفوظ — سياسة سابقة (v1)");
    expect(rows[1]).toContain("تاريخي محفوظ: 5,000 IQD");
    expect(rows[1]).not.toContain("مراجعة مطلوبة — لا مبلغ نهائي");
    expect(html).toContain("انصراف غير مسجل — يحتاج معالجة");
  });

  it("leaves missing-checkout early-leave and overtime cells blank in Excel while retaining historical v1 money", async () => {
    const { downloadHRPayrollAttendanceExcel } = await vi.importActual<typeof import("@/utils/hrPayrollAttendanceReportExports")>("@/utils/hrPayrollAttendanceReportExports");
    const created: Blob[] = [];
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn((blob: Blob) => { created.push(blob); return "blob:focused-export"; }),
      revokeObjectURL: vi.fn(),
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    await downloadHRPayrollAttendanceExcel(reportWithMissingCheckoutEvidence(), "employee-a");

    expect(created).toHaveLength(1);
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await created[0].arrayBuffer());
    const sheet = workbook.worksheets.find((item) => item.name !== "الملخص")!;
    const header = Array.from({ length: sheet.rowCount }, (_, index) => sheet.getRow(index + 1))
      .find((row) => row.values.includes("المبكر (د)"))!;
    const column = (name: string) => header.values.findIndex((value) => value === name);
    const current = sheet.getRow(header.number + 1);
    const historical = sheet.getRow(header.number + 2);
    expect(current.getCell(column("المبكر (د)")).value).toBe("");
    expect(current.getCell(column("الإضافي (د)")).value).toBe("");
    expect(historical.getCell(column("المبكر (د)")).value).toBe("");
    expect(historical.getCell(column("الإضافي (د)")).value).toBe("");
    expect(current.getCell(column("مكوّن غياب")).value).toBe("");
    expect(current.getCell(column("المبلغ اليومي")).value).toBe("مراجعة مطلوبة — لا مبلغ نهائي");
    expect(historical.getCell(column("مكوّن غياب")).value).toBe(5000);
    expect(historical.getCell(column("المبلغ اليومي")).value).toBe(5000);
    click.mockRestore();
  });

  it("keeps all 31 dates and every character of a 1,000-character correction in the non-raster HTML preview", async () => {
    const { buildHRPayrollAttendancePdfHtml } = await vi.importActual<typeof import("@/utils/hrPayrollAttendanceReportExports")>("@/utils/hrPayrollAttendanceReportExports");
    const days = Array.from({ length: 31 }, (_, index) => `2026-10-${String(index + 1).padStart(2, "0")}`);
    const reason = Array.from({ length: 1_000 }, (_, index) => String.fromCharCode(0x0627 + (index % 5))).join("");
    const html = buildHRPayrollAttendancePdfHtml(reportWithDays(days, reason));

    const parsed = new DOMParser().parseFromString(html, "text/html");
    const dayRows = [...parsed.querySelectorAll("section tbody tr")];
    expect(dayRows).toHaveLength(31);
    expect(dayRows.map(row => row.firstElementChild?.textContent)).toEqual(days.map(date => date.split("-").reverse().join("/")));
    expect(parsed.querySelector("article pre")?.textContent).toBe(reason);
    expect(html).not.toContain("height:1123px");
    expect(html).not.toContain("canvas");
    expect(html).not.toMatch(/[\u200e\u200f\u061c]/);
  });

  it("preserves every date and complete reason for 31 dense corrections, escaping untrusted HTML rather than truncating it", async () => {
    const { buildHRPayrollAttendancePdfHtml } = await vi.importActual<typeof import("@/utils/hrPayrollAttendanceReportExports")>("@/utils/hrPayrollAttendanceReportExports");
    const days = Array.from({ length: 31 }, (_, index) => `2026-10-${String(index + 1).padStart(2, "0")}`);
    const report = reportWithDays(days);
    const reason = "<script>forbidden()</script> سبب تصحيح إداري موثق ".repeat(50).slice(0, 1000);
    report.employees[0].attendance.days.forEach((day: any) => { day.correction = { source: "admin_correction", correctedAt: generatedAt, reason }; });
    const html = buildHRPayrollAttendancePdfHtml(report);
    const parsed = new DOMParser().parseFromString(html, "text/html");
    expect(parsed.querySelectorAll("section tbody tr")).toHaveLength(31);
    expect(parsed.querySelectorAll("article pre")).toHaveLength(31);
    expect([...parsed.querySelectorAll("article pre")].every(item => item.textContent === reason)).toBe(true);
    expect(parsed.querySelector("script")).toBeNull();
  });

  it("saves native embedded Cairo text and never invokes even an oversized raster renderer", async () => {
    const { downloadHRPayrollAttendancePdf } = await vi.importActual<typeof import("@/utils/hrPayrollAttendanceReportExports")>("@/utils/hrPayrollAttendanceReportExports");
    mocks.html2canvas.mockResolvedValue({ width: 2000, height: 1900, toDataURL: () => "data:image/jpeg;base64,canvas" });
    await downloadHRPayrollAttendancePdf(reportWithDays(["2026-10-01"]), "employee-a");
    expect(mocks.html2canvas).not.toHaveBeenCalled();
    expect(mocks.pdfDocuments).toHaveLength(1);
    const bytes = Buffer.from(mocks.pdfDocuments[0].output("arraybuffer"));
    expect(bytes.includes(Buffer.from("/Subtype /Type0"))).toBe(true);
    expect(bytes.includes(Buffer.from("/BaseFont /Cairo"))).toBe(true);
    expect(bytes.includes(Buffer.from("/Subtype /Image"))).toBe(false);
    expect(mocks.savedPdf).toHaveBeenCalledWith("Milon-HR-Payroll-Attendance-2026-10-employee-a.pdf");
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("rejects a mixed full-report response for an employee export instead of retaining all-employee totals", async () => {
    const { downloadHRPayrollAttendancePdf, HRPayrollAttendanceReportExportError } = await vi.importActual<typeof import("@/utils/hrPayrollAttendanceReportExports")>("@/utils/hrPayrollAttendanceReportExports");
    const report = reportWithDays(["2026-10-01"]);
    report.employees.push({ ...report.employees[0], id: "employee-b", name: "موظف ثان" });
    report.totalsByCurrency = [{ currency: "IQD", net: 200_000, employeeCount: 2 }];

    await expect(downloadHRPayrollAttendancePdf(report, "employee-a")).rejects.toMatchObject({
      name: HRPayrollAttendanceReportExportError.name,
      code: "HR_REPORT_SCOPED_RESPONSE_INVALID",
    });
    expect(mocks.html2canvas).not.toHaveBeenCalled();
    expect(mocks.savedPdf).not.toHaveBeenCalled();
  });

  it("rejects invalid stored monetary values before creating or saving a PDF", async () => {
    const { downloadHRPayrollAttendancePdf, HRPayrollAttendanceReportExportError } = await vi.importActual<typeof import("@/utils/hrPayrollAttendanceReportExports")>("@/utils/hrPayrollAttendanceReportExports");
    const report = reportWithDays(["2026-10-01"]);
    report.employees[0].payroll.net = -1;
    report.totalsByCurrency[0].net = -1;

    await expect(downloadHRPayrollAttendancePdf(report, "employee-a")).rejects.toMatchObject({
      name: HRPayrollAttendanceReportExportError.name,
      code: "HR_REPORT_INVALID",
    });
    expect(mocks.html2canvas).not.toHaveBeenCalled();
    expect(mocks.savedPdf).not.toHaveBeenCalled();
  });
});
