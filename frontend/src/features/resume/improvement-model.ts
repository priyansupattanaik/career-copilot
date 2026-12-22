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

export const DEFAULT_EMPTY_IMPROVEMENT_MESSAGE =
  "No safe improvements were generated from the available evidence.";

export type ImprovementOutcome<TRun, TSuggestion> =
  | { kind: "suggestions"; run: TRun; suggestions: TSuggestion[] }
  | { kind: "empty"; run: TRun | null; message: string }
  | { kind: "error"; message: string };

/** Normalize a create-improvement API payload into a renderable UI state. */
export function resolveImprovementOutcome<TRun, TSuggestion>(result: {
  run?: TRun | null;
  suggestions?: TSuggestion[] | null;
  message?: string | null;
}): ImprovementOutcome<TRun, TSuggestion> {
  const nextRun = result.run ?? null;
  const nextSuggestions = Array.isArray(result.suggestions) ? result.suggestions : [];
  if (nextSuggestions.length === 0) {
    return {
      kind: "empty",
      run: nextRun,
      message: result.message || DEFAULT_EMPTY_IMPROVEMENT_MESSAGE,
    };
  }
  if (!nextRun) {
    return {
      kind: "error",
      message:
        result.message ||
        "Suggestions were returned without an improvement run. Please try again.",
    };
  }
  return { kind: "suggestions", run: nextRun, suggestions: nextSuggestions };
}
