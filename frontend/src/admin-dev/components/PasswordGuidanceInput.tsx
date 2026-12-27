import { Check, Eye, EyeOff, X } from "lucide-react";
import { useState } from "react";

export interface PasswordRuleResult {
  id: string;
  label: string;
  passed: boolean;
}

export function evaluateStaffPassword(password: string): {
  rules: PasswordRuleResult[];
  score: number;
  isValid: boolean;
  strengthLabel: string;
} {
  const rules: PasswordRuleResult[] = [
    { id: "len", label: "At least 12 characters", passed: password.length >= 12 },
    { id: "lower", label: "Lowercase letter (a–z)", passed: /[a-z]/.test(password) },
    { id: "upper", label: "Uppercase letter (A–Z)", passed: /[A-Z]/.test(password) },
    { id: "digit", label: "Number (0–9)", passed: /\d/.test(password) },
    { id: "symbol", label: "Special symbol (!@#$%...)", passed: /[^A-Za-z0-9]/.test(password) },
  ];
  const score = rules.filter((r) => r.passed).length;
  const strengthLabel =
    score === 0 ? "Enter password" : score <= 2 ? "Weak" : score <= 4 ? "Fair" : "Strong";
  return { rules, score, isValid: score === rules.length, strengthLabel };
}

interface PasswordGuidanceInputProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  testId?: string;
  autoComplete?: string;
}

export function PasswordGuidanceInput({
  id,
  label,
  value,
  onChange,
  placeholder = "Minimum 12 characters",
  testId,
  autoComplete = "new-password",
}: PasswordGuidanceInputProps) {
  const [visible, setVisible] = useState(false);
  const evaluation = evaluateStaffPassword(value);
  const barTone =
    evaluation.score <= 2
      ? "bg-[var(--status-danger-solid)]"
      : evaluation.score <= 4
        ? "bg-[var(--status-warning-ink)]"
        : "bg-[var(--status-success-ink)]";

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          data-testid={testId}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full h-10 pl-3 pr-10 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-[var(--radius-sm)] hover:bg-[var(--bg-muted)] flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
        >
          {visible ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
        </button>
      </div>

      {/* Live strength meter */}
      <div className="space-y-1" aria-live="polite">
        <div className="flex items-center justify-between text-[11.5px]">
          <span className="text-[var(--text-muted)]">Password strength</span>
          <span
            data-testid={testId ? `${testId}-strength` : undefined}
            className="font-semibold text-[var(--text-primary)]"
          >
            {evaluation.strengthLabel}
          </span>
        </div>
        <div className="grid grid-cols-5 gap-1" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((idx) => (
            <span
              key={idx}
              className={`h-1.5 rounded-full transition-colors ${
                idx < evaluation.score ? barTone : "bg-[var(--bg-muted)]"
              }`}
            />
          ))}
        </div>
      </div>

      {/* Live checklist */}
      <ul
        className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11.5px]"
        aria-label="Password requirements checklist"
      >
        {evaluation.rules.map((r) => (
          <li
            key={r.id}
            data-passed={r.passed ? "true" : "false"}
            className={`inline-flex items-center gap-1.5 ${
              r.passed ? "text-[var(--status-success-ink)] font-medium" : "text-[var(--text-muted)]"
            }`}
          >
            {r.passed ? (
              <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{r.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
