import { useEffect, useState, type ElementType } from "react";
import { CounterIcon } from "@/components/counter/CounterIcon";
import { MILON_APP_ICONS_3D } from "@/lib/milonAppIcons3d";
import { LAUNCHER_IOS_ARTWORK } from "@/lib/launcherIosArtwork";
import { getMilonAppHue } from "@/lib/milonAppHues";
import { cn } from "@/lib/utils";
import "./launcher-ios.css";

export interface LauncherAppIconProps {
  href: string;
  icon: ElementType;
  className?: string;
  eager?: boolean;
}

/** Decorative only: the parent owns the link and its accessible label. */
export function LauncherAppIcon({
  href,
  icon,
  className,
  eager = false,
}: LauncherAppIconProps) {
  const isApprovedTile = Object.prototype.hasOwnProperty.call(LAUNCHER_IOS_ARTWORK, href);
  const artwork = isApprovedTile ? LAUNCHER_IOS_ARTWORK : MILON_APP_ICONS_3D;
  const imageUrl = Object.prototype.hasOwnProperty.call(artwork, href) ? artwork[href] : undefined;
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [href, imageUrl]);

  return (
    <span className={cn("launcher-3d-visual", className)} aria-hidden="true">
      {imageUrl && !imageFailed ? (
        <img
          key={imageUrl}
          src={imageUrl}
          alt=""
          aria-hidden="true"
          decoding="async"
          width={160}
          height={160}
          loading={eager ? "eager" : "lazy"}
          className={cn("launcher-3d-image", isApprovedTile && "launcher-ios-image")}
          onError={() => setImageFailed(true)}
        />
      ) : (
        <CounterIcon
          icon={icon}
          kind="application"
          className="launcher-icon-fallback"
          style={{ color: getMilonAppHue(href) }}
        />
      )}
    </span>
  );
}
