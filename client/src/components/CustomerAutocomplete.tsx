import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * CustomerAutocomplete - Inline autocomplete for customer name fields
 * Shows suggestions from previous customers as user types (min 1 char)
 * Allows free-text entry while suggesting existing customers
 */
import { useState, useRef, useEffect, useCallback } from "react";
import { User, Phone } from "lucide-react";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

interface CustomerAutocompleteProps {
  value: string;
  onChange: (name: string, phone?: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
  name?: string;
}

export function CustomerAutocomplete({
  value,
  onChange,
  placeholder = "اسم الزبون",
  className,
  disabled = false,
  id,
  name,
}: CustomerAutocompleteProps) {
  const uiCopy = useDisplayCopy();
  const [isOpen, setIsOpen] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Debounced query - only search when user has typed at least 1 char
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const handleInputChange = useCallback((newValue: string) => {
    onChange(newValue);
    // Debounce the search query
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedQuery(newValue.trim());
    }, 200); // 200ms debounce for fast responsiveness
  }, [onChange]);

  // Query backend for suggestions
  const { data: suggestions = [], isFetching } = trpc.externalMaintenance.searchCustomers.useQuery(
    { query: debouncedQuery },
    {
      enabled: debouncedQuery.length >= 1 && inputFocused,
      staleTime: 30000, // Cache for 30s
      refetchOnWindowFocus: false,
    }
  );

  // Show dropdown when we have suggestions and input is focused
  useEffect(() => {
    if (suggestions.length > 0 && inputFocused && debouncedQuery.length >= 1) {
      setIsOpen(true);
    } else {
      setIsOpen(false);
    }
  }, [suggestions, inputFocused, debouncedQuery]);

  // Close on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setInputFocused(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Keyboard navigation
  const [selectedIndex, setSelectedIndex] = useState(-1);

  useEffect(() => {
    setSelectedIndex(-1);
  }, [suggestions]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen || suggestions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
    } else if (e.key === "Enter" && selectedIndex >= 0) {
      e.preventDefault();
      const selected = suggestions[selectedIndex];
      if (selected) {
        onChange(selected.name, selected.phone || undefined);
        setIsOpen(false);
        setDebouncedQuery("");
      }
    } else if (e.key === "Escape") {
      setIsOpen(false);
    }
  };

  const handleSelect = (customer: { name: string; phone: string | null }) => {
    onChange(customer.name, customer.phone || undefined);
    setIsOpen(false);
    setDebouncedQuery("");
    inputRef.current?.focus();
  };

  return (
    <div ref={containerRef} className="relative">
      <Input
        ref={inputRef}
        id={id}
        name={name}
        value={value}
        onChange={(e) => handleInputChange(e.target.value)}
        onFocus={() => {
          setInputFocused(true);
          if (value.trim().length >= 1) {
            setDebouncedQuery(value.trim());
          }
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={cn("h-12", className)}
        disabled={disabled}
        required
        autoComplete="off"
      />

      {/* Suggestions Dropdown */}
      {isOpen && suggestions.length > 0 && (
        <div className="absolute z-50 top-full mt-1 w-full bg-card border border-border/60 rounded-xl shadow-lg overflow-hidden animate-in fade-in-0 zoom-in-95 duration-150">
          <div className="max-h-[220px] overflow-y-auto py-1">
            {suggestions.map((customer, index) => (
              <button
                key={`${customer.name}-${index}`}
                type="button"
                onClick={() => handleSelect(customer)}
                onMouseEnter={() => setSelectedIndex(index)}
                className={cn(
                  "w-full flex items-center gap-3 px-4 py-2.5 text-right transition-colors cursor-pointer",
                  selectedIndex === index
                    ? "bg-primary/10 text-primary"
                    : "hover:bg-muted/50 text-foreground"
                )}
              >
                <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                  <User className="w-4 h-4 text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{customer.name}</p>
                  {customer.phone && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                      <Phone className="w-3 h-3" />
                      {customer.phone}
                    </p>
                  )}
                </div>
              </button>
            ))}
          </div>
          <div className="border-t border-border/30 px-3 py-1.5 bg-muted/30">
            <p className="text-[0.75rem] text-muted-foreground text-center">
              {isFetching ? uiCopy("جاري البحث...") : uiCopy`${suggestions.length} زبون سابق`}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
