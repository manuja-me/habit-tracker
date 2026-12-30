'use client';

import React, { useState } from 'react';
import { Sun, Moon, Eye, EyeOff, AlertCircle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import { useIsHydrated } from '@/lib/hooks/useIsHydrated';
import { useTheme } from '@/lib/theme';
import { formatDisplayDate, getTodayDateString } from '@/lib/utils/date';
import { FormField } from '@/components/ui/FormField';

interface AuthCardProps {
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function AuthCard({ title, description, children, footer }: AuthCardProps) {
  const { theme, toggleTheme } = useTheme();
  const isHydrated = useIsHydrated();

  const currentThemeIsDark = isHydrated && theme === 'dark';
  const todayLabel = isHydrated ? formatDisplayDate(getTodayDateString()) : '';

  return (
    <div className="min-h-[100dvh] w-full bg-main text-main flex flex-col">
      <div className="flex justify-end p-4 sm:p-6">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={currentThemeIsDark ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-pressed={currentThemeIsDark}
          className="btn-icon"
        >
          {currentThemeIsDark ? (
            <Sun className="w-[18px] h-[18px]" aria-hidden="true" />
          ) : (
            <Moon className="w-[18px] h-[18px]" aria-hidden="true" />
          )}
        </button>
      </div>

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 flex items-center justify-center px-4 pb-12 sm:px-6 sm:pb-16"
      >
        <div className="w-full max-w-[420px] bg-card border border-main rounded-[12px] p-6 sm:p-8">
          <div className="flex items-center justify-between gap-3 pb-5 border-b border-subtle">
            <span className="font-serif text-xl font-semibold tracking-[-0.02em] leading-none text-main">
              Zenith
            </span>
            <time
              className="font-mono text-xs tabular-nums text-muted whitespace-nowrap min-h-[1rem]"
              suppressHydrationWarning
            >
              {todayLabel}
            </time>
          </div>

          <header className="pt-6 pb-5">
            <h1 className="font-serif text-[1.75rem] leading-[1.2] tracking-[-0.02em] font-medium text-main">
              {title}
            </h1>
            {description && <p className="mt-2 text-sm leading-relaxed text-sub">{description}</p>}
          </header>

          <div>{children}</div>

          {footer && (
            <div className="mt-6 pt-5 border-t border-subtle text-sm text-sub">{footer}</div>
          )}
        </div>
      </main>
    </div>
  );
}

interface GoogleAuthButtonProps {
  label?: string;
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
}

export function GoogleAuthButton({
  label = 'Continue with Google',
  onClick,
  disabled = false,
  loading = false,
}: GoogleAuthButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || loading}
      className="btn-secondary w-full min-h-[44px]"
    >
      {loading ? (
        <Loader2 className="w-4 h-4 animate-spin text-sub" aria-hidden="true" />
      ) : (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          aria-hidden="true"
          focusable="false"
          className="shrink-0"
        >
          <path
            fill="#4285F4"
            d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24Z"
          />
          <path
            fill="#FBBC05"
            d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09Z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96Z"
          />
        </svg>
      )}
      <span>{label}</span>
    </button>
  );
}

interface AuthAlertProps {
  id?: string;
  variant: 'error' | 'success' | 'info';
  children: React.ReactNode;
}

export function AuthAlert({ id, variant, children }: AuthAlertProps) {
  const isError = variant === 'error';
  const Icon = variant === 'error' ? AlertCircle : variant === 'success' ? CheckCircle2 : Info;

  const styleClass =
    variant === 'error'
      ? 'bg-destructive-soft border-destructive/40 text-destructive'
      : variant === 'success'
        ? 'bg-positive-soft border-positive/40 text-positive'
        : 'bg-subtle border-main text-sub';

  return (
    <div
      id={id}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className={`flex items-start gap-2.5 rounded-[8px] border px-3.5 py-3 text-sm leading-snug ${styleClass}`}
    >
      <Icon className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

interface AuthDividerProps {
  ariaLabel: string;
  label?: string;
}

export function AuthDivider({ ariaLabel, label = 'or with email' }: AuthDividerProps) {
  return (
    <div className="flex items-center gap-3" role="separator" aria-label={ariaLabel}>
      <div className="h-px flex-1 bg-border-subtle" />
      <span className="text-xs text-muted whitespace-nowrap">{label}</span>
      <div className="h-px flex-1 bg-border-subtle" />
    </div>
  );
}

interface EmailFieldProps {
  id: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  hint?: string;
  error?: string | null;
  describedBy?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}

export function EmailField({
  id,
  label = 'Email',
  value,
  onChange,
  placeholder = 'you@example.com',
  required = true,
  disabled = false,
  hint,
  error,
  describedBy,
  inputRef,
}: EmailFieldProps) {
  return (
    <FormField
      id={id}
      label={label}
      hint={hint}
      error={error}
      describedBy={describedBy}
      inputRef={inputRef}
      name="email"
      type="email"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      autoComplete="email"
      inputMode="email"
      placeholder={placeholder}
      required={required}
      disabled={disabled}
    />
  );
}

interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  hint?: string;
  hintPlacement?: 'label' | 'below';
  error?: string | null;
  describedBy?: string;
  maxLength?: number;
  labelClassName?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}

export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  required = true,
  disabled = false,
  hint,
  hintPlacement = 'label',
  error,
  describedBy,
  maxLength,
  labelClassName,
  inputRef,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);

  return (
    <FormField
      id={id}
      label={label}
      hint={hint}
      hintPlacement={hintPlacement}
      error={error}
      describedBy={describedBy}
      labelClassName={labelClassName}
    >
      {(controlProps) => (
        <div className="relative">
          <input
            ref={inputRef}
            {...controlProps}
            name={id}
            type={visible ? 'text' : 'password'}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            autoComplete={autoComplete}
            placeholder={placeholder}
            required={required}
            disabled={disabled}
            maxLength={maxLength}
            className="input-editorial pr-12"
          />
          <button
            type="button"
            onClick={() => setVisible((prev) => !prev)}
            disabled={disabled}
            aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            aria-pressed={visible}
            className="absolute right-0 top-0 flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-muted hover:text-main transition-colors touch-manipulation"
          >
            {visible ? (
              <EyeOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Eye className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      )}
    </FormField>
  );
}
