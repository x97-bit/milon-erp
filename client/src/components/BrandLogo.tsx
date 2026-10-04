import { BRAND_LOGO_DARK_URL, BRAND_LOGO_URL, BRAND_MARK_URL } from "@shared/brand";
import { useTheme } from "@/contexts/ThemeContext";
import { cn } from "@/lib/utils";

type BrandLogoProps = {
  /** "full": octopus + MILON STORE wordmark. "mark": octopus symbol only (small placements). */
  variant?: "full" | "mark";
  /**
   * Surface the logo sits on. "auto" follows the app theme; use "light" or "dark" for
   * surfaces whose colour does not change with the theme.
   */
  tone?: "auto" | "light" | "dark";
  className?: string;
  alt?: string;
};

/** Official Milon logo. Always use this component instead of a raw <img> for the brand. */
export function BrandLogo({ variant = "full", tone = "auto", className, alt = "Milon" }: BrandLogoProps) {
  const { theme } = useTheme();
  const surface = tone === "auto" ? theme : tone;
  const src = variant === "mark" ? BRAND_MARK_URL : surface === "dark" ? BRAND_LOGO_DARK_URL : BRAND_LOGO_URL;

  return <img src={src} alt={alt} draggable={false} className={cn("object-contain select-none", className)} />;
}

/** Octopus symbol on the dark brand tile — used for compact avatars such as the sidebar. */
export function BrandTile({ className, markClassName }: { className?: string; markClassName?: string }) {
  return (
    <div
      className={cn(
        "flex items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-[#1d1a3a] to-[#0e0d1c]",
        className,
      )}
    >
      <BrandLogo variant="mark" className={cn("w-[88%] h-[88%]", markClassName)} />
    </div>
  );
}
