import type { ReactNode } from "react";
import { Link } from "@/shared/ui/router-link";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { cn } from "@/shared/utils";

export interface ErrorHeroProps {
  as?: "main" | "section";
  code?: string;
  eyebrow?: string;
  title?: string;
  description?: string;
  buttonLabel?: string;
  buttonHref?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  secondaryHref?: string;
  onSecondaryAction?: () => void;
  icon?: ReactNode;
  className?: string;
}

function ErrorContent({
  eyebrow,
  title,
  description,
  buttonLabel,
  buttonHref,
  onAction,
  secondaryLabel,
  secondaryHref,
  onSecondaryAction,
  code,
}: Omit<ErrorHeroProps, "className" | "icon">) {
  const isRetry = Boolean(code && code.startsWith("5"));

  return (
    <div className="relative z-10 flex max-w-lg flex-col items-start justify-center gap-6 text-start">
      <div className="space-y-2">
        {eyebrow ? (
          <span className="text-sm font-semibold">
            {eyebrow}
          </span>
        ) : null}

        <h1 className="text-3xl font-bold tracking-tight text-[var(--text)] sm:text-4xl lg:text-5xl leading-tight">
          {title}
        </h1>

        <p className="max-w-md text-base leading-relaxed text-[var(--text-muted)]">
          {description}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-start gap-3 pointer-events-auto">
        {buttonHref ? (
          <Link
            href={buttonHref}
            className="button button-primary inline-flex min-h-[44px] items-center gap-2 px-5 py-2.5 text-sm font-semibold active:scale-[0.985] motion-reduce:active:scale-100"
          >
            <span>{buttonLabel}</span>
            <CopilotIcon name={isRetry ? "refresh" : "go"} size={16} />
          </Link>
        ) : onAction ? (
          <button
            type="button"
            onClick={onAction}
            className="button button-primary inline-flex min-h-[44px] items-center gap-2 px-5 py-2.5 text-sm font-semibold active:scale-[0.985] motion-reduce:active:scale-100"
          >
            <span>{buttonLabel}</span>
            <CopilotIcon name={isRetry ? "refresh" : "go"} size={16} />
          </button>
        ) : null}

        {secondaryHref ? (
          <Link
            href={secondaryHref}
            className="button button-secondary inline-flex min-h-[44px] items-center gap-2 px-4 py-2.5 text-sm font-medium active:scale-[0.985] motion-reduce:active:scale-100"
          >
            <span>{secondaryLabel}</span>
          </Link>
        ) : onSecondaryAction ? (
          <button
            type="button"
            onClick={onSecondaryAction}
            className="button button-secondary inline-flex min-h-[44px] items-center gap-2 px-4 py-2.5 text-sm font-medium active:scale-[0.985] motion-reduce:active:scale-100"
          >
            <span>{secondaryLabel}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function SystemErrorPanel({
  as: Container = "main",
  code = "404",
  eyebrow = code === "404" ? "Page Not Found" : "System Notice",
  title = "This destination isn’t accessible.",
  description = "The resource you attempted to open may have been moved, archived, or temporarily disconnected from the network.",
  buttonLabel = "Return to Dashboard",
  buttonHref,
  onAction,
  secondaryLabel = "Go back",
  secondaryHref,
  onSecondaryAction,
  className,
}: ErrorHeroProps) {
  const resolvedHref =
    buttonHref !== undefined ? buttonHref : onAction ? undefined : "/dashboard";

  const handleBack =
    onSecondaryAction ||
    (() => {
      if (typeof window !== "undefined" && window.history.length > 1) {
        window.history.back();
      } else if (typeof window !== "undefined") {
        window.location.href = "/";
      }
    });

  return (
    <Container
      className={cn(
        "error-6-screen relative flex min-h-[68dvh] w-full items-center justify-center p-4 pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:p-6 lg:p-10",
        className,
      )}
      aria-label={`${code} ${title}`}
    >
        <div className="ui-card ui-enter relative z-10 px-6 py-12 sm:px-10 lg:px-14 lg:py-16">
          <ErrorContent
            code={code}
            eyebrow={eyebrow}
            title={title}
            description={description}
            buttonLabel={buttonLabel}
            buttonHref={resolvedHref}
            onAction={onAction}
            secondaryLabel={secondaryLabel}
            secondaryHref={secondaryHref}
            onSecondaryAction={handleBack}
          />
        </div>
      
    </Container>
  );
}

export default SystemErrorPanel;
