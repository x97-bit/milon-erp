/**
 * Professional Store Selection Combobox
 * Searchable dropdown with store icons, status badges, and member counts
 */
import { useState } from "react";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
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
  id?: string;
}

export function StoreCombobox({
  stores,
  value,
  onValueChange,
  placeholder,
  disabled = false,
  className,
  id,
}: StoreComboboxProps) {
  const [open, setOpen] = useState(false);
  const { text, isRtl } = useWorkspaceLanguage();

  const selectedStore = stores.find((store) => store.id === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={text("اختيار المتجر", "Select store")}
          dir={isRtl ? "rtl" : "ltr"}
          disabled={disabled}
          className={cn(
            "w-full min-h-12 h-auto justify-between bg-[var(--milon-surface)] border-[var(--milon-line)] text-[var(--milon-ink)] rounded-xl py-2 text-base font-normal hover:bg-[var(--milon-hover)]",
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
              <span dir="auto" className="break-words whitespace-normal font-medium">{selectedStore.name}</span>
              {selectedStore.city && (
                <span className="text-muted-foreground text-[0.75rem] truncate">• {selectedStore.city}</span>
              )}
            </div>
          ) : (
            <span>{placeholder ?? text("ابحث واختر المتجر...", "Search and select a store…")}</span>
          )}
          <ChevronsUpDown className="ms-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-2rem)] p-0 bg-[var(--milon-surface)] border-[var(--milon-line)]" align="start" dir={isRtl ? "rtl" : "ltr"}>
        <Command className="bg-card" dir={isRtl ? "rtl" : "ltr"}>
          <CommandInput aria-label={text("بحث عن متجر", "Search stores")} placeholder={text("ابحث عن متجر...", "Search stores…")} className="text-base text-foreground" />
          <CommandList>
            <CommandEmpty className="text-muted-foreground text-[0.8125rem] py-4">
              {text("لا توجد متاجر مطابقة", "No matching stores")}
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
                      ? "bg-[var(--milon-selected)] text-[var(--milon-action)]"
                      : "milon-v8-status--danger"
                  )}>
                    <Store className="w-4 h-4" />
                  </div>

                  {/* Store Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span dir="auto" className="text-base font-medium text-foreground break-words">{store.name}</span>
                      {store.isActive === false && (
                        <span className="text-sm milon-v8-status--danger px-1.5 py-0.5 rounded-full">{text("معطّل", "Inactive")}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-0.5">
                      {store.city && (
                        <span className="text-[0.75rem] text-muted-foreground flex items-center gap-0.5">
                          <MapPin className="w-3 h-3" />
                          {store.city}
                        </span>
                      )}
                      {(store.userCount !== undefined || store.memberCount !== undefined) && (
                        <span className="text-[0.75rem] text-muted-foreground flex items-center gap-0.5">
                          <Users className="w-3 h-3" />
                          <bdi>{store.userCount ?? store.memberCount ?? 0}</bdi> {text("مستخدم", "users")}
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
