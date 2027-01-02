import { AlertCircle, RefreshCw, RotateCw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

const CHUNK_ERROR_PATTERN =
  /dynamically imported module|loading chunk|loading css chunk|unable to preload css|failed to fetch/i;

export function isChunkLoadError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: unknown; message?: unknown };
  if (typeof err.name === "string" && err.name === "ChunkLoadError") return true;
  if (typeof err.message === "string" && CHUNK_ERROR_PATTERN.test(err.message)) return true;
  return false;
}

export interface ChunkErrorBoundaryProps {
  resetKey?: string;
  portalLabel?: string;
  onError?: (error: Error, info: ErrorInfo) => void;
  children: ReactNode;
}

export interface ChunkErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
  message: string;
  lastResetKey?: string;
}

export class ChunkErrorBoundary extends Component<
  ChunkErrorBoundaryProps,
  ChunkErrorBoundaryState
> {
  override state: ChunkErrorBoundaryState = {
    hasError: false,
    isChunkError: false,
    message: "",
    lastResetKey: undefined,
  };

  static getDerivedStateFromError(error: unknown): ChunkErrorBoundaryState {
    const message =
      error instanceof Error && error.message
        ? error.message
        : "An unexpected error occurred while loading this page.";
    return {
      hasError: true,
      isChunkError: isChunkLoadError(error),
      message,
    };
  }

  static getDerivedStateFromProps(
    props: ChunkErrorBoundaryProps,
    state: ChunkErrorBoundaryState
  ): ChunkErrorBoundaryState | null {
    if (state.hasError && props.resetKey !== undefined && props.resetKey !== state.lastResetKey) {
      return {
        hasError: false,
        isChunkError: false,
        message: "",
        lastResetKey: props.resetKey,
      };
    }
    if (props.resetKey !== state.lastResetKey && !state.hasError) {
      return {
        ...state,
        lastResetKey: props.resetKey,
      };
    }
    return null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  handleRetry = (): void => {
    this.setState({
      hasError: false,
      isChunkError: false,
      message: "",
      lastResetKey: this.props.resetKey,
    });
  };

  handleReload = (): void => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const portal = this.props.portalLabel ?? "Page";
    const title = this.state.isChunkError
      ? "Page failed to load"
      : `Unable to load ${portal.toLowerCase()}`;
    const body = this.state.isChunkError
      ? "A newer version of this page may be available, or the network request was interrupted. Retry or reload to continue."
      : "Something interrupted rendering this view. Retry or reload the page to continue.";

    return (
      <div className="min-h-[360px] flex items-center justify-center px-4 py-12">
        <div
          role="alert"
          data-testid="chunk-error-fallback"
          className="w-full max-w-md rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-7 text-center space-y-4"
        >
          <div className="w-11 h-11 rounded-full bg-[var(--status-danger-bg)] mx-auto flex items-center justify-center">
            <AlertCircle
              className="w-5 h-5 text-[var(--status-danger-ink)]"
              aria-hidden="true"
            />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-[20px] font-bold text-[var(--text-primary)]">
              {title}
            </h2>
            <p className="text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
              {body}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              data-testid="chunk-error-retry"
              onClick={this.handleRetry}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[13.5px] font-semibold text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              Retry
            </button>
            <button
              type="button"
              data-testid="chunk-error-reload"
              onClick={this.handleReload}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13.5px] font-semibold transition-colors cursor-pointer"
            >
              <RotateCw className="w-4 h-4" aria-hidden="true" />
              Reload Page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
