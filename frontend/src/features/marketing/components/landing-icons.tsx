import type { SVGProps } from "react";

export type LandingIconName =
  | "document"
  | "line"
  | "search"
  | "mic"
  | "camera"
  | "wave"
  | "route"
  | "node"
  | "book"
  | "briefcase"
  | "bookmark"
  | "check"
  | "dash-missing"
  | "eye"
  | "spark"
  | "arrow";

export interface LandingIconProps extends SVGProps<SVGSVGElement> {
  name: LandingIconName;
  size?: number;
  filled?: boolean;
}

/**
 * V10 — 16 consistent 2px round-cap stroke icons built for the Neon/AMOLED landing system.
 */
export function LandingIcon({
  name,
  size = 20,
  filled = false,
  className,
  ...rest
}: LandingIconProps) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    className,
    ...rest,
  };

  switch (name) {
    case "document":
      return (
        <svg {...common}>
          <path d="M6 3h8l4 4v14H6z" />
          <path d="M14 3v4h4" />
          <path d="M9 12h6M9 16h4" />
        </svg>
      );
    case "line":
      return (
        <svg {...common}>
          <path d="M4 7h16" />
          <path d="M4 12h12" />
          <path d="M4 17h8" />
        </svg>
      );
    case "search":
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      );
    case "mic":
      return (
        <svg {...common}>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0" />
          <path d="M12 18v3M9 21h6" />
        </svg>
      );
    case "camera":
      return (
        <svg {...common}>
          <rect x="3" y="6" width="13" height="12" rx="3" />
          <path d="m16 10 5-3v10l-5-3z" />
        </svg>
      );
    case "wave":
      return (
        <svg {...common}>
          <path d="M3 12v0M7 8v8M11 5v14M15 8v8M19 10v4" />
        </svg>
      );
    case "route":
      return (
        <svg {...common}>
          <circle cx="6" cy="18" r="2.5" />
          <circle cx="18" cy="6" r="2.5" />
          <path d="M8.5 18H13a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h4.5" />
        </svg>
      );
    case "node":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="4" fill={filled ? "currentColor" : "none"} />
          <circle cx="12" cy="12" r="9" strokeDasharray="3 4" />
        </svg>
      );
    case "book":
      return (
        <svg {...common}>
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22z" />
          <path d="M8 7h8M8 11h6" />
        </svg>
      );
    case "briefcase":
      return (
        <svg {...common}>
          <rect x="3" y="7" width="18" height="13" rx="3" />
          <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
          <path d="M3 13h18" />
        </svg>
      );
    case "bookmark":
      return (
        <svg {...common}>
          <path
            d="M6 4h12v17l-6-4-6 4z"
            fill={filled ? "currentColor" : "none"}
          />
        </svg>
      );
    case "check":
      return (
        <svg {...common}>
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      );
    case "dash-missing":
      return (
        <svg {...common}>
          <path d="M5 12h4M11 12h2M15 12h4" />
        </svg>
      );
    case "eye":
      return (
        <svg {...common}>
          <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" />
          <circle cx="12" cy="12" r="2.5" />
        </svg>
      );
    case "spark":
      return (
        <svg {...common}>
          <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" />
        </svg>
      );
    case "arrow":
      return (
        <svg {...common}>
          <path d="M5 12h14" />
          <path d="m13 6 6 6-6 6" />
        </svg>
      );
  }
}
