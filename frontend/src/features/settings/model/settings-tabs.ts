import type { CopilotIconName } from "@/components/ui/copilot-icons";

export type SettingsTabItem = {
  href: string;
  label: string;
  hint: string;
  icon: CopilotIconName;
};

export const SETTINGS_TABS: readonly SettingsTabItem[] = [
  { href: "/settings/profile", label: "Profile", hint: "Experience and skills", icon: "profile" },
  { href: "/settings/account", label: "Account", hint: "Sign-in and security", icon: "account" },
  { href: "/settings/preferences", label: "Preferences", hint: "Jobs and notifications", icon: "settings" },
  { href: "/settings/privacy", label: "Privacy", hint: "Visibility and data", icon: "evidence" },
] as const;
