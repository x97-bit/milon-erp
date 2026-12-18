import type { LucideProps } from "lucide-react";
import type { ElementType } from "react";
import { cn } from "@/lib/utils";

const iconSizes = {
  heading: 26,
  navigation: 21,
  action: 18,
  metric: 20,
  application: 28,
} as const;

/** One optical family. Decorative by default; the owning control supplies its accessible name. */
export function CounterIcon({
  icon: Icon,
  kind = "action",
  className,
  ...props
}: Omit<LucideProps, "size"> & {
  icon: ElementType;
  kind?: keyof typeof iconSizes;
}) {
  return (
    <Icon
      size={iconSizes[kind]}
      strokeWidth={1.8}
      aria-hidden="true"
      focusable="false"
      className={cn("counter-icon", className)}
      data-counter-icon={kind}
      {...props}
    />
  );
}
