import * as React from "react";

type SpinnerProps = React.ComponentProps<"svg"> & { size?: number };

/** The surrounding status or button usually owns the announcement. Supply
 * a localized aria-label when this is the only indication of progress. */
export function Spinner({ size = 20, className = "", ...props }: SpinnerProps) {
  const id = `xm-spin-${React.useId()}`;
  const named = props["aria-label"] || props["aria-labelledby"];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      focusable="false"
      role={named ? "status" : undefined}
      aria-hidden={named ? undefined : true}
      className={`xm-spinner ${className}`.trim()}
      {...props}
    >
      <defs>
        <linearGradient id={`${id}-red`} x2="0" y2="1">
          <stop stopColor="var(--xm-spin-top)" />
          <stop offset=".5" stopColor="var(--xm-spin-mid)" />
          <stop offset="1" stopColor="var(--xm-spin-base)" />
        </linearGradient>
        <linearGradient id={`${id}-tail`} gradientUnits="userSpaceOnUse" x1="10" y1="42" x2="121" y2="34">
          <stop stopColor="var(--xm-spin-fade)" stopOpacity=".2" />
          <stop offset=".55" stopColor="var(--xm-spin-band)" />
          <stop offset="1" stopColor="var(--xm-spin-end)" />
        </linearGradient>
        <linearGradient id={`${id}-light`}>
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".55" stopColor="white" stopOpacity=".29" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <path id={`${id}-x`} d="M34.4 34.1H50.3L64 51.6 77.7 34.1H93.6L71.4 63.1 96 93.9H79.5L64 72.9 48.5 93.9H32L56.6 63.1Z" />
        <clipPath id={`${id}-cut`}><use href={`#${id}-x`} /></clipPath>
        <g id={`${id}-ribbon`}>
          <path fill={`url(#${id}-tail)`} d="M11.43 37.21A59 59 0 0 1 122.27 54.77L112.78 50.93C110.1 37.46 101.95 25.28 89.78 17.5C77.6 9.72 62.42 7.04 47.68 10.61C32.93 14.17 19.88 23.71 11.88 37.44Z" />
          <path fill="var(--xm-spin-tip)" d="M122.86 59.88A59 59 0 0 1 122.68 70.17L114.5 64A50.5 50.5 0 0 0 113.73 55.23Z" />
        </g>
      </defs>
      <g className="xm-spin-orbit">
        <use href={`#${id}-ribbon`} />
        <use href={`#${id}-ribbon`} transform="rotate(180 64 64)" />
      </g>
      <g className="xm-spin-mark">
        <use href={`#${id}-x`} fill={`url(#${id}-red)`} />
        <path fill="var(--xm-spin-center)" d="M64 51.6 72.5 61.7 64 72.9 55.5 61.7Z" />
        <g clipPath={`url(#${id}-cut)`}>
          <g className="xm-spin-glint">
            <rect x="68" y="28" width="34" height="72" transform="skewX(-18)" fill={`url(#${id}-light)`} />
          </g>
        </g>
      </g>
    </svg>
  );
}
