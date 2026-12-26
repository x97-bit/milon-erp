import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Color Selection Combobox with Search
 * Searchable dropdown with color options and manual input
 */
import { useState, type ButtonHTMLAttributes } from "react";
import { Check, ChevronsUpDown, Palette, PenLine } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";

// Color to CSS mapping for visual preview
const COLOR_MAP: Record<string, string> = {
  "أسود": "#1a1a1a",
  "أبيض": "#f5f5f5",
  "أحمر": "#ef4444",
  "أزرق": "#3b82f6",
  "أخضر": "#22c55e",
  "أصفر": "#eab308",
  "برتقالي": "#f97316",
  "بنفسجي": "#a855f7",
  "وردي": "#ec4899",
  "ذهبي": "#d4a853",
  "فضي": "#c0c0c0",
  "رمادي": "#6b7280",
  "تيتانيوم أسود": "#2d2d2d",
  "تيتانيوم أبيض": "#e8e8e8",
  "تيتانيوم أزرق": "#4a6fa5",
  "تيتانيوم طبيعي": "#8a7d6b",
  "أزرق سماوي": "#06b6d4",
  "أخضر زيتوني": "#65a30d",
  "برتقالي داكن": "#c2410c",
  "وردي فاتح": "#f9a8d4",
};

interface ColorComboboxProps extends Pick<ButtonHTMLAttributes<HTMLButtonElement>, "id" | "aria-labelledby" | "aria-required"> {
  colors: string[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

export function ColorCombobox({
  colors,
  value,
  onValueChange,
  placeholder = "ابحث واختر اللون...",
  disabled = false,
  className,
  id,
  "aria-labelledby": ariaLabelledBy,
  "aria-required": ariaRequired,
}: ColorComboboxProps) {
  const uiCopy = useDisplayCopy();
  const [open, setOpen] = useState(false);
  const [isManual, setIsManual] = useState(false);
  const [manualValue, setManualValue] = useState("");

  const isKnownColor = colors.includes(value);
  const isCustomValue = value && !isKnownColor && value !== "manual";

  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            id={id}
            aria-labelledby={ariaLabelledBy}
            aria-required={ariaRequired}
            type="button"
            aria-expanded={open}
            disabled={disabled}
            className={cn(
              "w-full justify-between bg-background border-border/60 text-foreground rounded-lg h-11 text-[0.8125rem] font-normal hover:bg-muted/50",
              !value && "text-muted-foreground",
              className
            )}
          >
            {value && value !== "manual" ? (
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className="w-4 h-4 rounded-full border border-border/40 shrink-0"
                  style={{ backgroundColor: COLOR_MAP[value] || "#888" }}
                />
                <span className="truncate font-medium">{value}</span>
              </div>
            ) : isManual ? (
              <div className="flex items-center gap-2 min-w-0">
                <PenLine className="w-4 h-4 text-amber-500 shrink-0" />
                <span className="truncate font-medium text-amber-600">{uiCopy("إدخال يدوي")}</span>
              </div>
            ) : (
              <span>{placeholder}</span>
            )}
            <ChevronsUpDown className="mr-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0 bg-card border-border/50 max-h-[300px]" align="start">
          <Command className="bg-card" dir="rtl">
            <CommandInput placeholder={uiCopy("ابحث عن لون...")} className="text-[0.8125rem] text-foreground" />
            <CommandList className="max-h-[250px]">
              <CommandEmpty className="text-muted-foreground text-[0.8125rem] py-4 text-center">{uiCopy("لا يوجد لون مطابق")}</CommandEmpty>
              <CommandGroup heading="الألوان">
                {colors.map((color) => (
                  <CommandItem
                    key={color}
                    value={color}
                    onSelect={() => {
                      onValueChange(color);
                      setIsManual(false);
                      setOpen(false);
                    }}
                    className="flex items-center gap-2 py-2 px-3 cursor-pointer rounded-lg"
                  >
                    <div
                      className="w-5 h-5 rounded-full border border-border/40 shrink-0"
                      style={{ backgroundColor: COLOR_MAP[color] || "#888" }}
                    />
                    <span className="text-[0.8125rem] font-medium text-foreground flex-1">{color}</span>
                    <Check
                      className={cn(
                        "h-4 w-4 shrink-0",
                        value === color ? "opacity-100 text-primary" : "opacity-0"
                      )}
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandSeparator />
              <CommandGroup>
                <CommandItem
                  onSelect={() => {
                    setIsManual(true);
                    setManualValue("");
                    onValueChange("manual");
                    setOpen(false);
                  }}
                  className="flex items-center gap-2 py-2 px-3 cursor-pointer rounded-lg text-amber-600"
                >
                  <PenLine className="w-4 h-4 text-amber-500 shrink-0" />
                  <span className="text-[0.8125rem] font-medium">{uiCopy("إدخال يدوي")}</span>
                </CommandItem>
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {(isManual || value === "manual") && (
        <Input
          id={id ? `${id}-manual` : undefined}
          aria-labelledby={ariaLabelledBy}
          aria-required={ariaRequired}
          disabled={disabled}
          placeholder={uiCopy("أدخل اللون يدوياً")}
          value={manualValue}
          onChange={(e) => {
            setManualValue(e.target.value);
            if (e.target.value) {
              onValueChange(e.target.value);
            }
          }}
          className="h-11 bg-background border-border/60 rounded-lg"
          autoFocus
        />
      )}
    </div>
  );
}
