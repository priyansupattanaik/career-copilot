import { useRef } from "react";
import { motion } from "motion/react";
import { SPRING_SNAP } from "@/components/ui/motion-system";
import {
  PROFILE_SECTIONS,
  type ProfileSectionId,
} from "@/features/profile/model/profile-hash-navigation";

interface StickySectionTabsProps {
  activeSection: ProfileSectionId;
  onSelectSection: (id: ProfileSectionId) => void;
}

export function StickySectionTabs({
  activeSection,
  onSelectSection,
}: StickySectionTabsProps) {
  const tabListRef = useRef<HTMLDivElement>(null);

  function handleKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = -1;
    if (e.key === "ArrowRight") {
      nextIndex = (index + 1) % PROFILE_SECTIONS.length;
    } else if (e.key === "ArrowLeft") {
      nextIndex = (index - 1 + PROFILE_SECTIONS.length) % PROFILE_SECTIONS.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = PROFILE_SECTIONS.length - 1;
    }

    if (nextIndex !== -1) {
      e.preventDefault();
      const nextTab = PROFILE_SECTIONS[nextIndex];
      onSelectSection(nextTab.id);
      const targetBtn = tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex];
      targetBtn?.focus();
      targetBtn?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
  }

  return (
    <div
      ref={tabListRef}
      className="profile-section-tabs"
      role="tablist"
      aria-label="Profile sections"
    >
      {PROFILE_SECTIONS.map((section, index) => {
        const isActive = activeSection === section.id;
        return (
          <button
            key={section.id}
            id={`tab-${section.id}`}
            role="tab"
            type="button"
            aria-selected={isActive}
            aria-controls={`tabpanel-${section.id}`}
            tabIndex={isActive ? 0 : -1}
            onClick={event => {
              onSelectSection(section.id);
              event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
            }}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={`profile-section-tab-item ${isActive ? "is-active" : ""}`}
            style={{ position: "relative" }}
          >
            {isActive && (
              <motion.span
                layoutId="profile-section-active-pill"
                className="motion-tab-indicator"
                transition={SPRING_SNAP}
                aria-hidden="true"
              />
            )}
            <span style={{ position: "relative", zIndex: 1 }}>{section.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export const SectionTabs = StickySectionTabs;
