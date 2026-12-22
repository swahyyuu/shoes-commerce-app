import type { InputHTMLAttributes, ReactNode } from "react";

export interface FloatingInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "placeholder"> {
  id: string;
  label: string;
  helperText?: string;
  error?: string;
  endAdornment?: ReactNode;
  inputClassName?: string;
}

/**
 * Reusable floating-label input (v1.2.0 #29):
 * Label starts inside the field and floats to the top border on focus or when filled.
 * Example/helper copy renders outside below the field linked via aria-describedby.
 */
export function FloatingInput({
  id,
  label,
  helperText,
  error,
  endAdornment,
  inputClassName = "",
  className = "",
  ...rest
}: FloatingInputProps) {
  const helperId = helperText ? `${id}-helper` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [helperId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="aus-floating-field relative">
        <input
          {...rest}
          id={id}
          placeholder=" "
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          className={`aus-floating-input peer w-full h-12 rounded-[var(--radius-md)] border bg-[var(--bg-elevated)] text-[14px] text-[var(--text-primary)] px-3.5 transition-colors disabled:opacity-60 ${
            error
              ? "border-[var(--status-danger-solid)]"
              : "border-[var(--border-strong)] focus:border-[var(--brand-primary-aa)]"
          } ${endAdornment ? "pr-11" : ""} ${inputClassName}`}
        />
        <label
          htmlFor={id}
          className="aus-floating-label pointer-events-none absolute left-3 px-1 text-[14px] leading-none text-[var(--text-muted)] bg-[var(--bg-elevated)] origin-left"
        >
          {label}
        </label>
        {endAdornment && (
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center">
            {endAdornment}
          </div>
        )}
      </div>
      {helperText && (
        <p id={helperId} className="text-[12px] text-[var(--text-muted)] leading-snug">
          {helperText}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-[12px] text-[var(--status-danger-ink)] leading-snug">
          {error}
        </p>
      )}
    </div>
  );
}
