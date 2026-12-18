import type { SVGProps } from "react";
import type { IconWeight } from "@phosphor-icons/react";
import { careerIcons, type CareerIconName } from "@/shared/ui/icon-map";

export type CopilotIconName = CareerIconName;

const ALIASES: Record<string, CopilotIconName> = {
  opportunities: "jobs",
  signal: "skills",
  sparkles: "assist",
  people: "applicants",
  users: "applicants",
  bookmark: "save",
  eye: "show",
  "eye-off": "hide",
  video: "lesson",
  inbox: "empty",
  plus: "add",
  pencil: "edit",
  "map-pin": "pin",
  building: "company",
  briefcase: "jobs",
  "thumbs-down": "reject",
  x: "close",
  chevronright: "next",
  chevronleft: "back",
  chevrondown: "expand",
  "chevron-down": "expand",
  arrowright: "go",
  user: "account",
  "user-round": "account",
  "log-out": "logout",
  "shield-check": "privacy",
  "file-text": "resume",
  "cloud-upload": "upload",
  "rotate-ccw": "refresh",
  "check-circle": "check",
} as const;

export type CopilotIconAlias = keyof typeof ALIASES;
export type CopilotIconValidName = CopilotIconName | CopilotIconAlias;

export function resolveCopilotIconName(name: string): CopilotIconName {
  if (name in ALIASES) return ALIASES[name as CopilotIconAlias];
  return name as CopilotIconName;
}

export type CopilotIconProps = {
  name: CopilotIconValidName;
  size?: number | string;
  className?: string;
  /** Force a Phosphor weight. Defaults to "regular" (or "fill" when active). */
  weight?: IconWeight;
  /** Active navigation marks use the filled weight for a stronger state. */
  active?: boolean;
  /** Kept for loading indicators; spins the icon unless reduced motion is set. */
  loop?: boolean;
  title?: string;
} & Omit<SVGProps<SVGSVGElement>, "name" | "ref" | "children">;

export function CopilotIcon({
  name,
  size = 20,
  className,
  weight,
  active = false,
  loop,
  title,
  ...svgProps
}: CopilotIconProps) {
  const resolved = resolveCopilotIconName(String(name));
  const Icon = careerIcons[resolved];
  if (!Icon) return null;
  const labelled = Boolean(title || (svgProps as { "aria-label"?: string })["aria-label"]);
  const spinning = Boolean(loop || resolved === "loader" || className?.includes("spin"));
  return (
    <span
      className={["copilot-icon", className].filter(Boolean).join(" ")}
      data-icon={resolved}
      data-active={active ? "true" : undefined}
      data-spin={spinning ? "true" : undefined}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        verticalAlign: "middle",
        lineHeight: 0,
        width: size,
        height: size,
        color: "currentColor",
        flexShrink: 0,
      }}
      aria-hidden={labelled ? undefined : true}
    >
      <Icon
        size={size}
        weight={weight ?? (active ? "fill" : "regular")}
        aria-hidden={labelled ? undefined : true}
        role={labelled ? "img" : undefined}
        aria-label={labelled ? title ?? (svgProps as { "aria-label"?: string })["aria-label"] : undefined}
        focusable="false"
      />
    </span>
  );
}
