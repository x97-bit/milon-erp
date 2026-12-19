import { BRAND_LOGO_DARK_URL, BRAND_LOGO_URL, BRAND_MARK_DARK_URL, BRAND_MARK_URL } from "@shared/brand";
import { cn } from "@/lib/utils";

type BrandLogoProps = {
  /** "full": approved horizontal X-Milon signature. "mark": X symbol in small slots. */
  variant?: "full" | "mark";
  /**
   * Colour of the surface behind the logo: use the matching approved X-Milon signature.
   * The mark remains the same red X on both light and dark surfaces.
   */
  tone?: "light" | "dark";
  className?: string;
  alt?: string;
  width?: number;
  height?: number;
  loading?: "eager" | "lazy";
};

/** Intrinsic sizes of the shipped files, used to reserve layout space and avoid shifts. */
const FULL_SIZE = { width: 777, height: 161 } as const;
const MARK_SIZE = { width: 320, height: 320 } as const;

export function brandLogoSrc(variant: "full" | "mark", tone: "light" | "dark"): string {
  if (variant === "mark") return tone === "dark" ? BRAND_MARK_DARK_URL : BRAND_MARK_URL;
  return tone === "dark" ? BRAND_LOGO_DARK_URL : BRAND_LOGO_URL;
}

/**
 * Official X-Milon horizontal signature. Transparent artwork rendered without any
 * box, circle or background so it sits directly on the surface.
 */
export function BrandLogo({
  variant = "full",
  tone = "light",
  className,
  alt = "X-Milon",
  width,
  height,
  loading = "eager",
}: BrandLogoProps) {
  const src = brandLogoSrc(variant, tone);
  const size = variant === "mark" ? MARK_SIZE : FULL_SIZE;
  return (
    <img
      data-xm-brand="platform"
      data-xm-brand-variant={variant}
      data-xm-brand-tone={tone}
      src={src}
      alt={alt}
      width={width ?? size.width}
      height={height ?? size.height}
      loading={loading}
      decoding="async"
      draggable={false}
      className={cn("select-none object-contain", className)}
    />
  );
}
