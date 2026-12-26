import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FileText, FileSpreadsheet } from "lucide-react";
import { CounterToolbar } from "@/components/counter/CounterPage";
import { type AccountingExportPeriod } from "@/utils/accountingReportExports";
import { PERIODS, PERIOD_EN, type AccountingTab } from "./accountingModel";
import type { Dispatch, SetStateAction } from "react";

type Props = {
  followsSection: boolean;
  searchParams: URLSearchParams;
  periodForFile: AccountingExportPeriod;
  setPeriod: Dispatch<SetStateAction<AccountingExportPeriod | null>>;
  setCustomExportStartDate: Dispatch<SetStateAction<string>>;
  setCustomExportEndDate: Dispatch<SetStateAction<string>>;
  exportDateRange: { startDate: string; endDate: string };
  activeTab: AccountingTab;
  exportingFormat: "pdf" | "excel" | null;
  exportDateRangeError: string | null;
  handleConsolidatedExport: (format: "pdf" | "excel") => Promise<void>;
  period: AccountingExportPeriod | null;
  customExportStartDate: string;
  customExportEndDate: string;
  localizedExportDateRangeError: string | null;
};

export function AccountingExportToolbar({
  followsSection,
  searchParams,
  periodForFile,
  setPeriod,
  setCustomExportStartDate,
  setCustomExportEndDate,
  exportDateRange,
  activeTab,
  exportingFormat,
  exportDateRangeError,
  handleConsolidatedExport,
  period,
  customExportStartDate,
  customExportEndDate,
  localizedExportDateRangeError,
}: Props) {
  const { text } = useWorkspaceLanguage();
  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:min-w-[430px]">
      <p className="milon-v8-section-title text-sm font-bold">
        {text("نطاق التصدير المجمّع", "Consolidated export range")}
      </p>
      <CounterToolbar
        label={text("تصدير التقارير المحاسبية", "Export accounting reports")}
        className="w-full justify-end"
      >
        <Select
          value={
            followsSection && searchParams.has("from")
              ? "section"
              : periodForFile
          }
          onValueChange={value => {
            if (value === "section") {
              setPeriod(null);
              return;
            }
            if (value === "custom") {
              setCustomExportStartDate(exportDateRange.startDate);
              setCustomExportEndDate(exportDateRange.endDate);
            }
            setPeriod(value as AccountingExportPeriod);
          }}
        >
          <SelectTrigger
            className="min-w-[140px] flex-1 sm:flex-none"
            aria-label={text(
              "فترة تقرير المحاسبة المجمّع",
              "Consolidated accounting report period"
            )}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(activeTab === "expenses" ||
              activeTab === "reports" ||
              activeTab === "analysis") &&
              searchParams.has("from") && (
                <SelectItem value="section">
                  {text("فترة القسم", "Section dates")}
                </SelectItem>
              )}
            {PERIODS.map(p => (
              <SelectItem key={p.value} value={p.value}>
                {text(p.label, PERIOD_EN[p.value])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          className="counter-action-secondary flex-1 sm:flex-none"
          disabled={exportingFormat !== null || Boolean(exportDateRangeError)}
          onClick={() => void handleConsolidatedExport("pdf")}
        >
          {exportingFormat === "pdf" ? (
            <Spinner className="me-2 h-4 w-4" />
          ) : (
            <FileText className="me-2 h-4 w-4" />
          )}
          {text("PDF مجمّع", "Consolidated PDF")}
        </Button>
        <Button
          variant="outline"
          className="counter-action-secondary flex-1 sm:flex-none"
          disabled={exportingFormat !== null || Boolean(exportDateRangeError)}
          onClick={() => void handleConsolidatedExport("excel")}
        >
          {exportingFormat === "excel" ? (
            <Spinner className="me-2 h-4 w-4" />
          ) : (
            <FileSpreadsheet className="me-2 h-4 w-4" />
          )}
          {text("Excel مجمّع", "Consolidated Excel")}
        </Button>
      </CounterToolbar>
      {period === "custom" && (
        <div className="grid w-full grid-cols-2 gap-2 border border-[var(--counter-line)] bg-[var(--counter-panel)] p-3">
          <label
            htmlFor="accounting-export-start-date"
            className="space-y-1 text-xs font-bold text-[var(--counter-muted)]"
          >
            <span>{text("تاريخ البداية", "Start date")}</span>
            <Input
              id="accounting-export-start-date"
              name="accountingExportStartDate"
              type="date"
              value={customExportStartDate}
              max={customExportEndDate || undefined}
              onChange={event => setCustomExportStartDate(event.target.value)}
              className="bg-[var(--milon-surface)] text-foreground"
            />
          </label>
          <label
            htmlFor="accounting-export-end-date"
            className="space-y-1 text-xs font-bold text-[var(--counter-muted)]"
          >
            <span>{text("تاريخ النهاية", "End date")}</span>
            <Input
              id="accounting-export-end-date"
              name="accountingExportEndDate"
              type="date"
              value={customExportEndDate}
              min={customExportStartDate || undefined}
              onChange={event => setCustomExportEndDate(event.target.value)}
              className="bg-[var(--milon-surface)] text-foreground"
            />
          </label>
        </div>
      )}
      {exportingFormat && (
        <p role="status" className="text-sm text-[var(--counter-muted)]">
          {text(
            "جارٍ تجهيز التصدير؛ انتظر قبل طلب نسخة أخرى.",
            "Preparing export; please wait before requesting another copy."
          )}
        </p>
      )}
      {exportDateRangeError && (
        <p
          className="text-xs font-bold text-[var(--milon-danger)]"
          role="alert"
        >
          {localizedExportDateRangeError}
        </p>
      )}
      <p className="px-1 text-sm text-[var(--counter-muted)]">
        <bdi dir="ltr">
          {exportDateRange.startDate} — {exportDateRange.endDate}
        </bdi>
      </p>
      <p className="px-1 text-sm text-[var(--counter-muted)]">
        {text(
          "تقدر تختار فترة مستقلة للملف المجمّع. أرصدة الذمم حالية.",
          "Choose a separate period here for the consolidated file. Receivables are current balances."
        )}
      </p>
    </div>
  );
}
