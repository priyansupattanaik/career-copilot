import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { Link } from "@/shared/ui/router-link";

/** Shared Marked-Up Page parts. Screens use these class names and no private copies. */

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="ui-page-header">
      <div>
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="ui-page-actions">{actions}</div> : null}
    </header>
  );
}

const buttonClass = {
  primary: "ui-button ui-button-primary",
  secondary: "ui-button ui-button-secondary",
  quiet: "ui-button ui-button-quiet",
  danger: "ui-button ui-button-danger",
} as const;

export function Button({
  variant = "secondary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof buttonClass }) {
  return <button className={`${buttonClass[variant]} ${className}`.trim()} {...props} />;
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="ui-field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Tabs({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <nav className="ui-tabs" aria-label={label}>
      {children}
    </nav>
  );
}

export function StatusMark({
  tone,
  children,
}: {
  tone: "current" | "gap" | "done" | "action";
  children: ReactNode;
}) {
  return <span className={`ui-status ui-status-${tone}`}>{children}</span>;
}

export function ListRow({
  title,
  meta,
  action,
}: {
  title: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <article className="ui-row">
      <div>
        <h2>{title}</h2>
        {meta ? <p>{meta}</p> : null}
      </div>
      {action}
    </article>
  );
}

export function EmptyState({
  title,
  description,
  actionHref,
  actionLabel,
}: {
  title: string;
  description: string;
  actionHref?: string;
  actionLabel?: string;
}) {
  return (
    <div className="ui-state">
      <h2>{title}</h2>
      <p>{description}</p>
      {actionHref && actionLabel ? <Link className="ui-button ui-button-primary" href={actionHref}>{actionLabel}</Link> : null}
    </div>
  );
}

export function ErrorState({ title, description, onRetry }: { title: string; description: string; onRetry?: () => void }) {
  return (
    <div className="ui-state" role="alert">
      <h2>{title}</h2>
      <p>{description}</p>
      {onRetry ? <button type="button" className="ui-button ui-button-secondary" onClick={onRetry}>Try again</button> : null}
    </div>
  );
}

export function LoadingSkeleton({ label }: { label: string }) {
  return <div className="ui-skeleton" role="status" aria-label={label} />;
}

export function DialogFrame({ title, children, ...props }: HTMLAttributes<HTMLDivElement> & { title: string }) {
  return (
    <div className="ui-dialog" role="dialog" aria-modal="true" aria-label={title} {...props}>
      <h2>{title}</h2>
      {children}
    </div>
  );
}
