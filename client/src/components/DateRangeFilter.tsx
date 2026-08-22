/*
 * DESIGN: Milon - Apple-Inspired Elegant Theme
 * Clean date range filter with refined styling
 */

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Calendar, RotateCcw } from "lucide-react";
import { motion } from "framer-motion";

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
  const isActive = fromDate !== "" || toDate !== "";

  const setToday = () => {
    const today = new Date().toISOString().split("T")[0];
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
    const startOfLastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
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
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
      className="bg-card/80 backdrop-blur-sm border border-border/50 rounded-2xl p-5"
    >
      <div className="flex flex-col md:flex-row md:items-end gap-4">
        {/* Date Inputs */}
        <div className="flex flex-col sm:flex-row gap-4 flex-1">
          <div className="space-y-1.5 flex-1">
            <Label className="text-[12px] font-medium text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" strokeWidth={1.75} />
              From
            </Label>
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => onFromDateChange(e.target.value)}
              className="h-11 bg-background border border-border/50 rounded-xl text-[15px] text-foreground focus:ring-2 focus:ring-primary/20 transition-all"
            />
          </div>
          <div className="space-y-1.5 flex-1">
            <Label className="text-[12px] font-medium text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" strokeWidth={1.75} />
              To
            </Label>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => onToDateChange(e.target.value)}
              className="h-11 bg-background border border-border/50 rounded-xl text-[15px] text-foreground focus:ring-2 focus:ring-primary/20 transition-all"
            />
          </div>
        </div>

        {/* Quick Presets */}
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            variant="ghost"
            onClick={setToday}
            className="h-9 px-3.5 text-[13px] font-medium rounded-xl text-primary bg-primary/8 hover:bg-primary/15 transition-colors"
          >
            Today
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={setThisWeek}
            className="h-9 px-3.5 text-[13px] font-medium rounded-xl text-primary bg-primary/8 hover:bg-primary/15 transition-colors"
          >
            This Week
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={setThisMonth}
            className="h-9 px-3.5 text-[13px] font-medium rounded-xl text-primary bg-primary/8 hover:bg-primary/15 transition-colors"
          >
            This Month
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={setLastMonth}
            className="h-9 px-3.5 text-[13px] font-medium rounded-xl text-primary bg-primary/8 hover:bg-primary/15 transition-colors"
          >
            Last Month
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={setThisYear}
            className="h-9 px-3.5 text-[13px] font-medium rounded-xl text-primary bg-primary/8 hover:bg-primary/15 transition-colors"
          >
            This Year
          </Button>
          {isActive && (
            <Button
              type="button"
              variant="ghost"
              onClick={onClear}
              className="h-9 px-3.5 text-[13px] font-medium rounded-xl text-destructive bg-destructive/8 hover:bg-destructive/15 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1.5" strokeWidth={1.75} />
              Clear
            </Button>
          )}
        </div>
      </div>
    </motion.div>
  );
}
