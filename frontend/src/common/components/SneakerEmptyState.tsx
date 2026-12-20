import type { ReactNode } from "react";

interface SneakerEmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
}

/** Minimal 1.5px-stroke geometric sneaker outline SVG empty state (DESIGN.md 21A). */
export function SneakerEmptyState({
  title,
  description,
  action,
}: SneakerEmptyStateProps) {
  return (
    <div
      className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
      role="status"
    >
      <svg
        width="64"
        height="48"
        viewBox="0 0 64 48"
        fill="none"
        aria-hidden="true"
        className="mb-4"
      >
        <path
          d="M8 34L11 16C14 14 19 19 23 20C28 21 34 20 42 20C49 21 55 25 56 32L56 36C56 37.657 54.657 39 53 39H11C9.343 39 8 37.657 8 36V34Z"
          stroke="var(--text-muted)"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M8 33H56"
          stroke="var(--text-muted)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M27 21L38 25"
          stroke="var(--brand-primary)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M31 20L29.5 23.5M35.5 21.8L34 25.2"
          stroke="var(--brand-primary)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="14" cy="36" r="1.2" fill="var(--brand-primary)" />
      </svg>
      <h2 className="text-[18px] font-semibold text-[var(--text-primary)]">
        {title}
      </h2>
      <p className="mt-1.5 text-[14px] text-[var(--text-secondary)] max-w-md">
        {description}
      </p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
