export const ALLOWED_IMPROVEMENT_SECTIONS = [
  "summary",
  "skills",
  "experience",
  "projects",
  "education",
  "certifications",
  "languages",
] as const;

export const MAX_IMPROVEMENT_SECTIONS = 4;

type VersionLike = {
  structured_content?: { sections?: Record<string, string[]> };
} | null;

type AnalysisLike = {
  parsed_inputs?: {
    resume?: {
      structured_content?: { sections?: Record<string, unknown> };
    } | null;
  } | null;
};

function hasSectionContent(value: unknown) {
  return Array.isArray(value) && value.some((line) => typeof line === "string" && line.trim());
}

/** Extract supported resume sections from a version or parsed report input. */
export function availableImprovementSections(
  version: VersionLike,
  analysis: AnalysisLike,
): string[] {
  const fromVersion = version?.structured_content?.sections;
  const fromParsed = analysis.parsed_inputs?.resume?.structured_content?.sections;
  const source = fromVersion && Object.keys(fromVersion).length ? fromVersion : fromParsed || {};
  return ALLOWED_IMPROVEMENT_SECTIONS.filter((key) => hasSectionContent(source[key]));
}
