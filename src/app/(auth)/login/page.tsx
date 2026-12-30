'use client';

import React, { Suspense, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import {
  AuthAlert,
  AuthCard,
  AuthDivider,
  EmailField,
  GoogleAuthButton,
  PasswordField,
} from '@/components/AuthCard';
import { useGoogleAuth } from '@/lib/hooks/useGoogleAuth';
import { signInWithPasswordAction } from '@/lib/server/auth';
import { validateEmail } from '@/lib/auth/validation';

function getCallbackErrorMessage(code: string | null): string | null {
  if (!code) return null;
  if (code === 'auth_callback_failed') {
    return 'Sign-in could not be completed. Please try again.';
  }
  return 'Authentication failed. Please sign in again.';
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackError = getCallbackErrorMessage(searchParams.get('error'));

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const { isGoogleLoading, handleGoogleSignIn } = useGoogleAuth({ onError: setError });

  const displayedError = error ?? callbackError;
  const isBusy = isSubmitting || isGoogleLoading;

  const handleEmailChange = (value: string) => {
    setEmail(value);
    if (fieldErrors.email) {
      setFieldErrors((prev) => ({ ...prev, email: undefined }));
    }
  };

  const handlePasswordChange = (value: string) => {
    setPassword(value);
    if (fieldErrors.password) {
      setFieldErrors((prev) => ({ ...prev, password: undefined }));
    }
  };

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const nextErrors: { email?: string; password?: string } = {};
    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      nextErrors.email = emailCheck.error;
    }
    if (!password) {
      nextErrors.password = 'Please enter your password.';
    }

    if (nextErrors.email || nextErrors.password) {
      setFieldErrors(nextErrors);
      if (nextErrors.email) {
        emailInputRef.current?.focus();
      } else {
        passwordInputRef.current?.focus();
      }
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);
    try {
      const normalizedEmail = emailCheck.valid ? emailCheck.email : email.trim().toLowerCase();
      const result = await signInWithPasswordAction(normalizedEmail, password);
      if (!result.success) {
        setError(result.error ?? 'Invalid email or password.');
        setIsSubmitting(false);
        return;
      }
      router.replace('/');
      router.refresh();
    } catch {
      setError('Could not sign in. Please try again.');
      setIsSubmitting(false);
    }
  };

  return (
    <AuthCard
      title="Sign in"
      description="Open your daily habit ledger."
      footer={
        <p className="text-center">
          New to Zenith?{' '}
          <Link
            href="/register"
            className="font-medium text-accent hover:text-accent-hover underline underline-offset-4 transition-colors"
          >
            Create an account
          </Link>
        </p>
      }
    >
      <div className="space-y-5">
        {displayedError && (
          <AuthAlert id="login-form-error" variant="error">
            {displayedError}
          </AuthAlert>
        )}

        <GoogleAuthButton
          label="Continue with Google"
          onClick={handleGoogleSignIn}
          disabled={isBusy}
          loading={isGoogleLoading}
        />

        <AuthDivider ariaLabel="Or sign in with email" />

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <EmailField
            id="login-email"
            value={email}
            onChange={handleEmailChange}
            error={fieldErrors.email}
            inputRef={emailInputRef}
            disabled={isBusy}
          />

          <PasswordField
            id="login-password"
            label="Password"
            value={password}
            onChange={handlePasswordChange}
            autoComplete="current-password"
            placeholder="Enter your password"
            error={fieldErrors.password}
            inputRef={passwordInputRef}
            disabled={isBusy}
          />

          <div className="flex justify-end">
            <Link
              href="/forgot-password"
              className="inline-flex min-h-[32px] items-center text-sm text-sub hover:text-main underline underline-offset-4 transition-colors"
            >
              Forgot password?
            </Link>
          </div>

          <button type="submit" disabled={isBusy} className="btn-primary w-full min-h-[44px]">
            {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            <span>{isSubmitting ? 'Signing in...' : 'Sign in'}</span>
          </button>
        </form>
      </div>
    </AuthCard>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthCard title="Sign in" description="Open your daily habit ledger.">
          <div className="py-8 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted" aria-hidden="true" />
          </div>
        </AuthCard>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
