/**
 * Barcode Scan Input - Lightweight inline barcode input
 * Works with hardware barcode scanners (USB/Bluetooth gun scanners)
 * Also supports manual IMEI entry
 * 
 * How hardware scanners work:
 * - They emulate keyboard input at very high speed
 * - Characters arrive in rapid succession (< 50ms between keystrokes)
 * - Input ends with Enter key
 * - This component detects the rapid input pattern
 */

import { useState, useRef, useCallback, useEffect } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ScanBarcode, Search, Zap } from "lucide-react";
import { playScanDetectedSound } from "@/lib/scanSounds";

interface BarcodeScanInputProps {
  onScan: (barcode: string) => void;
  placeholder?: string;
  disabled?: boolean;
}

export function BarcodeScanInput({
  onScan,
  placeholder = "امسح الباركود أو أدخل IMEI...",
  disabled = false,
}: BarcodeScanInputProps) {
  const [value, setValue] = useState("");
  const [isScanning, setIsScanning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastKeystrokeRef = useRef<number>(0);
  const rapidCountRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Detect rapid input (scanner) vs manual typing
  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const trimmed = (e.target as HTMLInputElement).value.trim();
      if (trimmed.length >= 5) {
        onScan(trimmed);
        setValue("");
        setIsScanning(false);
        rapidCountRef.current = 0;
      }
      return;
    }

    const now = Date.now();
    const timeSinceLast = now - lastKeystrokeRef.current;
    lastKeystrokeRef.current = now;

    // If keystrokes are coming in very fast, it's a scanner
    if (timeSinceLast < 50 && e.key.length === 1) {
      rapidCountRef.current++;
      if (rapidCountRef.current === 4) {
        setIsScanning(true);
        playScanDetectedSound();
      }
    } else if (timeSinceLast > 200) {
      rapidCountRef.current = 0;
      setIsScanning(false);
    }

    // Auto-submit after scanner stops sending characters
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      if (rapidCountRef.current > 5) {
        const currentValue = inputRef.current?.value.trim() || "";
        if (currentValue.length >= 5) {
          onScan(currentValue);
          setValue("");
        }
      }
      rapidCountRef.current = 0;
      setIsScanning(false);
    }, 100);
  }, [onScan]);

  // Handle paste (some scanners paste)
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const pasted = e.clipboardData.getData("text").trim();
    if (pasted.length >= 5) {
      e.preventDefault();
      onScan(pasted);
      setValue("");
    }
  }, [onScan]);

  // Manual submit
  const handleSubmit = useCallback(() => {
    const trimmed = value.trim();
    if (trimmed.length >= 5) {
      onScan(trimmed);
      setValue("");
    }
  }, [value, onScan]);

  // Cleanup timer
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <div className="relative flex items-center gap-2">
      <div className="relative flex-1">
        <Input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={placeholder}
          disabled={disabled}
          dir="ltr"
          className={`h-10 pl-9 pr-3 bg-card border rounded-lg text-[14px] font-mono text-foreground placeholder:text-muted-foreground transition-all ${
            isScanning
              ? "border-amber-500 ring-2 ring-[#ff9500]/20"
              : "border-border focus:border-primary focus:ring-2 focus:ring-[#0071e3]/20"
          }`}
        />
        <div className="absolute left-2.5 top-1/2 -translate-y-1/2">
          {isScanning ? (
            <Zap className="w-4 h-4 text-amber-500 animate-pulse" strokeWidth={2} />
          ) : (
            <ScanBarcode className="w-4 h-4 text-muted-foreground" strokeWidth={1.75} />
          )}
        </div>
      </div>
      <Button
        type="button"
        onClick={handleSubmit}
        disabled={!value.trim() || value.trim().length < 5 || disabled}
        className="h-10 px-3 bg-primary hover:bg-primary text-white rounded-lg text-[13px] font-medium disabled:opacity-50 shrink-0"
      >
        <Search className="w-4 h-4" strokeWidth={2} />
      </Button>
    </div>
  );
}
