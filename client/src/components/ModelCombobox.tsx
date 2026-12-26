import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Model Selection Combobox with Search
 * Searchable dropdown with iPhone models and manual input option
 */
import { useState, type ButtonHTMLAttributes } from "react";
import { Check, ChevronsUpDown, Smartphone, PenLine } from "lucide-react";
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

interface ModelOption {
  id: string;
  name: string;
  storage?: string[];
}

interface ModelComboboxProps extends Pick<ButtonHTMLAttributes<HTMLButtonElement>, "id" | "aria-labelledby" | "aria-required"> {
  models: ModelOption[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

export function ModelCombobox({
  models,
  value,
  onValueChange,
  placeholder = "ابحث واختر الموديل...",
  disabled = false,
  className,
  id,
  "aria-labelledby": ariaLabelledBy,
  "aria-required": ariaRequired,
}: ModelComboboxProps) {
  const uiCopy = useDisplayCopy();
  const [open, setOpen] = useState(false);
  const [isManual, setIsManual] = useState(false);
  const [manualValue, setManualValue] = useState("");

  const selectedModel = models.find((m) => m.name === value);
  const isCustomValue = value && !selectedModel && value !== "manual";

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
                <Smartphone className="w-4 h-4 text-primary shrink-0" />
                <span className="truncate font-medium">{isCustomValue ? value : selectedModel?.name}</span>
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
            <CommandInput placeholder={uiCopy("ابحث عن موديل...")} className="text-[0.8125rem] text-foreground" />
            <CommandList className="max-h-[250px]">
              <CommandEmpty className="text-muted-foreground text-[0.8125rem] py-4 text-center">{uiCopy("لا يوجد موديل مطابق")}</CommandEmpty>
              <CommandGroup heading="الموديلات">
                {models.map((model) => (
                  <CommandItem
                    key={model.id}
                    value={model.name}
                    onSelect={() => {
                      onValueChange(model.name);
                      setIsManual(false);
                      setOpen(false);
                    }}
                    className="flex items-center gap-2 py-2 px-3 cursor-pointer rounded-lg"
                  >
                    <Smartphone className="w-4 h-4 text-primary shrink-0" />
                    <span className="text-[0.8125rem] font-medium text-foreground flex-1">{model.name}</span>
                    <Check
                      className={cn(
                        "h-4 w-4 shrink-0",
                        value === model.name ? "opacity-100 text-primary" : "opacity-0"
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
          placeholder={uiCopy("أدخل الموديل يدوياً")}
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
