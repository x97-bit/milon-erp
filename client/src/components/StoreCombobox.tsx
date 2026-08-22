/**
 * Professional Store Selection Combobox
 * Searchable dropdown with store icons, status badges, and member counts
 */
import { useState } from "react";
import { Store, Check, ChevronsUpDown, Users, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

interface StoreOption {
  id: string;
  name: string;
  city?: string;
  isActive?: boolean;
  userCount?: number;
  memberCount?: number;
}

interface StoreComboboxProps {
  stores: StoreOption[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

export function StoreCombobox({
  stores,
  value,
  onValueChange,
  placeholder = "ابحث واختر المتجر...",
  disabled = false,
  className,
}: StoreComboboxProps) {
  const [open, setOpen] = useState(false);

  const selectedStore = stores.find((store) => store.id === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            "w-full justify-between bg-muted border-border/50 text-foreground rounded-lg h-10 text-[13px] font-normal hover:bg-muted/80",
            !value && "text-muted-foreground",
            className
          )}
        >
          {selectedStore ? (
            <div className="flex items-center gap-2 min-w-0">
              <div className={cn(
                "w-6 h-6 rounded-md flex items-center justify-center shrink-0",
                selectedStore.isActive !== false ? "bg-primary/15 text-primary" : "bg-red-500/15 text-red-500"
              )}>
                <Store className="w-3.5 h-3.5" />
              </div>
              <span className="truncate font-medium">{selectedStore.name}</span>
              {selectedStore.city && (
                <span className="text-muted-foreground text-[11px] truncate">• {selectedStore.city}</span>
              )}
            </div>
          ) : (
            <span>{placeholder}</span>
          )}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0 bg-card border-border/50" align="start">
        <Command className="bg-card" dir="rtl">
          <CommandInput placeholder="ابحث عن متجر..." className="text-[13px] text-foreground" />
          <CommandList>
            <CommandEmpty className="text-muted-foreground text-[13px] py-4">
              لا توجد متاجر مطابقة
            </CommandEmpty>
            <CommandGroup>
              {stores.map((store) => (
                <CommandItem
                  key={store.id}
                  value={`${store.name} ${store.city || ""}`}
                  onSelect={() => {
                    onValueChange(store.id);
                    setOpen(false);
                  }}
                  className="flex items-center gap-3 py-2.5 px-3 cursor-pointer rounded-lg"
                >
                  {/* Store Icon */}
                  <div className={cn(
                    "w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
                    store.isActive !== false 
                      ? "bg-gradient-to-br from-emerald-500/20 to-teal-500/20 text-primary" 
                      : "bg-red-500/15 text-red-500"
                  )}>
                    <Store className="w-4 h-4" />
                  </div>

                  {/* Store Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-foreground truncate">{store.name}</span>
                      {store.isActive === false && (
                        <span className="text-[10px] bg-red-500/15 text-red-400 px-1.5 py-0.5 rounded-full">معطّل</span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-0.5">
                      {store.city && (
                        <span className="text-[11px] text-muted-foreground flex items-center gap-0.5">
                          <MapPin className="w-3 h-3" />
                          {store.city}
                        </span>
                      )}
                      {(store.userCount !== undefined || store.memberCount !== undefined) && (
                        <span className="text-[11px] text-muted-foreground flex items-center gap-0.5">
                          <Users className="w-3 h-3" />
                          {store.userCount ?? store.memberCount ?? 0} مستخدم
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Check Icon */}
                  <Check
                    className={cn(
                      "h-4 w-4 shrink-0",
                      value === store.id ? "opacity-100 text-primary" : "opacity-0"
                    )}
                  />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
