import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Supplier Selection Combobox with Search
 * Searchable dropdown with supplier names, currency badges, and add new option
 */
import { useState, type ButtonHTMLAttributes } from "react";
import { Check, ChevronsUpDown, UserPlus, Truck } from "lucide-react";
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

interface SupplierOption {
  id: string;
  name: string;
  preferredCurrency?: string | null;
  phone?: string | null;
  [key: string]: any;
}

interface SupplierComboboxProps extends Pick<ButtonHTMLAttributes<HTMLButtonElement>, "id" | "aria-labelledby" | "aria-required"> {
  suppliers: SupplierOption[];
  value: string;
  onValueChange: (value: string) => void;
  onAddNew?: () => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

export function SupplierCombobox({
  suppliers,
  value,
  onValueChange,
  onAddNew,
  placeholder = "ابحث واختر المورد...",
  disabled = false,
  className,
  id,
  "aria-labelledby": ariaLabelledBy,
  "aria-required": ariaRequired,
}: SupplierComboboxProps) {
  const uiCopy = useDisplayCopy();
  const [open, setOpen] = useState(false);

  const selectedSupplier = suppliers.find((s) => s.id === value);

  return (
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
          {selectedSupplier ? (
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <Truck className="w-3.5 h-3.5 text-primary" />
              </div>
              <span className="truncate font-medium">{selectedSupplier.name}</span>
              <span className={cn(
                "text-[0.75rem] px-1.5 py-0.5 rounded-full font-medium shrink-0",
                selectedSupplier.preferredCurrency === "IQD"
                  ? "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"
                  : "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
              )}>
                {selectedSupplier.preferredCurrency === "IQD" ? "IQD" : "USD"}
              </span>
            </div>
          ) : (
            <span>{placeholder}</span>
          )}
          <ChevronsUpDown className="mr-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0 bg-card border-border/50" align="start">
        <Command className="bg-card" dir="rtl">
          <CommandInput placeholder={uiCopy("ابحث عن مورد...")} className="text-[0.8125rem] text-foreground" />
          <CommandList>
            <CommandEmpty className="text-muted-foreground text-[0.8125rem] py-4 text-center">{uiCopy("لا يوجد مورد مطابق")}</CommandEmpty>
            <CommandGroup heading="الموردين">
              {suppliers.map((supplier) => (
                <CommandItem
                  key={supplier.id}
                  value={`${supplier.name} ${supplier.phone || ""}`}
                  onSelect={() => {
                    onValueChange(supplier.id);
                    setOpen(false);
                  }}
                  className="flex items-center gap-3 py-2.5 px-3 cursor-pointer rounded-lg"
                >
                  {/* Supplier Icon */}
                  <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                    <Truck className="w-4 h-4 text-primary" />
                  </div>

                  {/* Supplier Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[0.8125rem] font-medium text-foreground truncate">
                        {supplier.name}
                      </span>
                      <span className={cn(
                        "text-[0.75rem] px-1.5 py-0.5 rounded-full font-medium shrink-0",
                        supplier.preferredCurrency === "IQD"
                          ? "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"
                          : "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                      )}>
                        {supplier.preferredCurrency === "IQD" ? "IQD" : "USD"}
                      </span>
                    </div>
                    {supplier.phone && (
                      <span className="text-[0.75rem] text-muted-foreground mt-0.5 block">
                        {supplier.phone}
                      </span>
                    )}
                  </div>

                  {/* Check Icon */}
                  <Check
                    className={cn(
                      "h-4 w-4 shrink-0",
                      value === supplier.id ? "opacity-100 text-primary" : "opacity-0"
                    )}
                  />
                </CommandItem>
              ))}
            </CommandGroup>
            {onAddNew && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    onSelect={() => {
                      onAddNew();
                      setOpen(false);
                    }}
                    className="flex items-center gap-3 py-2.5 px-3 cursor-pointer rounded-lg text-primary"
                  >
                    <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                      <UserPlus className="w-4 h-4 text-primary" />
                    </div>
                    <span className="text-[0.8125rem] font-medium">{uiCopy("إضافة مورد جديد")}</span>
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
