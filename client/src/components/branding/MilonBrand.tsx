import { useDisplayCopy } from "@/lib/displayCopy";
import { BrandLogo } from "@/components/branding/BrandLogo";

interface MilonBrandProps {
  inverted?: boolean;
  compact?: boolean;
}

/** The approved 3.1 horizontal signature already contains the red X. */
export function MilonBrand({ inverted = false, compact = false }: MilonBrandProps) {
  const uiCopy = useDisplayCopy();
  return (
    <span
      className={`milon-brand inline-flex items-center gap-2${inverted ? " milon-brand--inverted" : ""}`}
      data-xm-brand="platform"
      data-xm-brand-compact={compact || undefined}
      dir="ltr"
      role="img"
      aria-label="X-Milon"
    >
      <span className="flex flex-col items-start leading-none" aria-hidden="true">
        <span className="xm-platform-signature-slot">
          <BrandLogo
            variant="full"
            tone={inverted ? "dark" : "light"}
            width={138}
            height={34}
            className="xm-platform-signature h-full w-full"
          />
        </span>
        <span className={`mt-1 text-[0.75rem] font-extrabold ${inverted ? "text-[#f2a560]" : "text-[#d96d16]"}`} dir="rtl">{uiCopy("ميلون")}</span>
      </span>
    </span>
  );
}
