/**
 * Product photo tile for the cashier screen. Shows the stored inventory photo
 * on a quiet ivory tile (object-fit: contain, so the whole item is visible and
 * nothing is cropped), lazy-loaded. Without a photo, or when it fails to load,
 * the tile shows the product-type icon instead so rows never jump or break.
 */
import { useEffect, useState } from "react";
import * as React from "react";
import { cn } from "@/lib/utils";
import { PosIcon, type PosIconName } from "./posIcons";
import { productImageSrc } from "./posLogic";

const TYPE_ICON: Record<string, PosIconName> = {
  phone: "typePhone",
  accessory: "typeAccessory",
  spare_part: "typePart",
  other: "stock",
};

type PosThumbProps = {
  imageUrl?: string | null;
  productType?: string | null;
  /** Product name: becomes alt text in large views; small tiles stay decorative. */
  name?: string;
  size?: "sm" | "md" | "lg";
  /** Load immediately (preview panes) instead of lazily (long lists). */
  eager?: boolean;
  className?: string;
};

export function PosThumb({ imageUrl, productType, name, size = "sm", eager = false, className }: PosThumbProps) {
  const src = productImageSrc(imageUrl);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  const showPhoto = Boolean(src) && !failed;
  const icon = TYPE_ICON[productType || "phone"] || "stock";

  return (
    <span
      className={cn("pos-thumb", `pos-thumb-${size}`, showPhoto ? "has-photo" : "no-photo", className)}
      data-pos-thumb={showPhoto ? "photo" : "icon"}
      aria-hidden={size === "lg" && showPhoto ? undefined : true}
    >
      {showPhoto ? (
        <img
          src={src!}
          alt={size === "lg" && name ? name : ""}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <PosIcon className="type-ico" name={icon} />
      )}
    </span>
  );
}
