import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "../theme";

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { preference, cycleTheme } = useTheme();

  const Icon =
    preference === "dark" ? Moon : preference === "light" ? Sun : Monitor;
  const label =
    preference === "dark"
      ? "Dark"
      : preference === "light"
        ? "Light"
        : "System";

  return (
    <button
      type="button"
      onClick={cycleTheme}
      data-testid="theme-toggle"
      aria-label={`Switch theme (current: ${label})`}
      title={`Theme: ${label} (click to switch)`}
      className="inline-flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors cursor-pointer text-[12px] font-medium"
    >
      <Icon className="w-4 h-4" aria-hidden="true" />
      {!compact && <span className="hidden sm:inline">{label}</span>}
    </button>
  );
}
