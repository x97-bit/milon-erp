import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Calendar, RotateCcw } from "lucide-react";
import { businessDate } from "@shared/businessDate";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

interface DateRangeFilterProps {
  fromDate: string;
  toDate: string;
  onFromDateChange: (date: string) => void;
  onToDateChange: (date: string) => void;
  onClear: () => void;
}

export function DateRangeFilter({
  fromDate,
  toDate,
  onFromDateChange,
  onToDateChange,
  onClear,
}: DateRangeFilterProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  const id = useId();
  const isActive = fromDate !== "" || toDate !== "";
  const invalidRange = Boolean(fromDate && toDate && fromDate > toDate);

  const setToday = () => {
    const today = businessDate();
    onFromDateChange(today);
    onToDateChange(today);
  };
  const setThisWeek = () => {
    const today = new Date();
    const startOfWeek = new Date(today);
    startOfWeek.setDate(today.getDate() - today.getDay());
    onFromDateChange(startOfWeek.toISOString().split("T")[0]);
    onToDateChange(today.toISOString().split("T")[0]);
  };
  const setThisMonth = () => {
    const today = new Date();
    const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    onFromDateChange(startOfMonth.toISOString().split("T")[0]);
    onToDateChange(today.toISOString().split("T")[0]);
  };
  const setLastMonth = () => {
    const today = new Date();
    const startOfLastMonth = new Date(
      today.getFullYear(),
      today.getMonth() - 1,
      1
    );
    const endOfLastMonth = new Date(today.getFullYear(), today.getMonth(), 0);
    onFromDateChange(startOfLastMonth.toISOString().split("T")[0]);
    onToDateChange(endOfLastMonth.toISOString().split("T")[0]);
  };
  const setThisYear = () => {
    const today = new Date();
    const startOfYear = new Date(today.getFullYear(), 0, 1);
    onFromDateChange(startOfYear.toISOString().split("T")[0]);
    onToDateChange(today.toISOString().split("T")[0]);
  };

  return (
    <div
      className="milon-v8-panel rounded-xl p-4 sm:p-5"
      dir={isRtl ? "rtl" : "ltr"}
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-end">
        <div className="flex min-w-0 flex-1 flex-col gap-4 sm:flex-row">
          <div className="min-w-0 flex-1 space-y-2">
            <Label
              htmlFor={`${id}-from`}
              className="flex items-center gap-2 text-base"
            >
              <Calendar className="h-4 w-4" aria-hidden="true" />
              {text("من تاريخ", "From date")}
            </Label>
            <Input
              id={`${id}-from`}
              type="date"
              dir="ltr"
              value={fromDate}
              onChange={e => onFromDateChange(e.target.value)}
              className="h-12 w-full min-w-0 text-base"
              aria-invalid={invalidRange}
              aria-describedby={invalidRange ? `${id}-error` : undefined}
            />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <Label
              htmlFor={`${id}-to`}
              className="flex items-center gap-2 text-base"
            >
              <Calendar className="h-4 w-4" aria-hidden="true" />
              {text("إلى تاريخ", "To date")}
            </Label>
            <Input
              id={`${id}-to`}
              type="date"
              dir="ltr"
              value={toDate}
              onChange={e => onToDateChange(e.target.value)}
              className="h-12 w-full min-w-0 text-base"
              aria-invalid={invalidRange}
              aria-describedby={invalidRange ? `${id}-error` : undefined}
            />
          </div>
        </div>
        <div
          className="milon-v8-toolbar flex flex-wrap gap-2"
          role="group"
          aria-label={text("اختصارات الفترة", "Date range presets")}
        >
          <Button
            type="button"
            variant="outline"
            onClick={setToday}
            className="min-h-11"
          >
            {text("اليوم", "Today")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={setThisWeek}
            className="min-h-11"
          >
            {text("هذا الأسبوع", "This week")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={setThisMonth}
            className="min-h-11"
          >
            {text("هذا الشهر", "This month")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={setLastMonth}
            className="min-h-11"
          >
            {text("الشهر الماضي", "Last month")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={setThisYear}
            className="min-h-11"
          >
            {text("هذه السنة", "This year")}
          </Button>
          {isActive && (
            <Button
              type="button"
              variant="ghost"
              onClick={onClear}
              className="min-h-11 gap-2"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              {text("مسح الفترة", "Clear range")}
            </Button>
          )}
        </div>
      </div>
      {invalidRange && (
        <p
          id={`${id}-error`}
          role="alert"
          className="milon-v8-status--danger mt-3 text-base"
        >
          {text(
            "تاريخ النهاية يجب ألا يسبق تاريخ البداية. راجع الفترة لعرض النتائج.",
            "The end date cannot precede the start date. Review the range to display results."
          )}
        </p>
      )}
    </div>
  );
}
