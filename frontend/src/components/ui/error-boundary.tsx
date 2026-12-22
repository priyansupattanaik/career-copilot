import { Component, type ErrorInfo, type ReactNode } from "react";
import { isDevBuild } from "@/shared/config/env";
import { logger } from "@/shared/lib/logger";
import { captureException } from "@/shared/lib/telemetry";
import { SystemErrorPanel } from "./error-6";

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  onReset?: () => void;
  workspace?: boolean;
  /** When any value in resetKeys changes, a caught error automatically resets. */
  resetKeys?: ReadonlyArray<unknown>;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const scope = this.props.workspace ? "error-boundary.workspace" : "error-boundary";
    logger.error(scope, "Render error caught", error, {
      componentStack: isDevBuild ? errorInfo.componentStack : undefined,
    });
    captureException(error, { scope });
    if (this.props.onError) {
      this.props.onError(error, errorInfo);
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (!this.state.hasError || !this.props.resetKeys || !prevProps.resetKeys) return;
    const changed =
      this.props.resetKeys.length !== prevProps.resetKeys.length ||
      this.props.resetKeys.some((item, index) => !Object.is(item, prevProps.resetKeys?.[index]));
    if (changed) {
      this.setState({ hasError: false, error: null });
    }
  }

  handleReset = (): void => {
    this.setState({ hasError: false, error: null });
    if (this.props.onReset) {
      this.props.onReset();
    } else if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <SystemErrorPanel
          as={this.props.workspace ? "section" : "main"}
          code="500"
          eyebrow="Application Error"
          title="Something unexpected happened"
          description={
            isDevBuild &&
            !this.props.workspace &&
            this.state.error?.message &&
            !this.state.error.message.includes("Object")
              ? this.state.error.message
              : "We encountered an unexpected issue while rendering this section. Your stored data is unaffected."
          }
          buttonLabel="Reload application"
          onAction={this.handleReset}
          secondaryLabel="Return to Dashboard"
          secondaryHref="/dashboard"
        />
      );
    }

    return this.props.children;
  }
}

export { SystemErrorPanel } from "./error-6";
