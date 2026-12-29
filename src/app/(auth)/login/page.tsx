'use client';

import React, { Suspense, useState } from 'react';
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
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { isGoogleLoading, handleGoogleSignIn } = useGoogleAuth({ onError: setError });

  const displayedError = error ?? callbackError;
  const isBusy = isSubmitting || isGoogleLoading;

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      setError(emailCheck.error);
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await signInWithPasswordAction(emailCheck.email, password);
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
        {displayedError && <AuthAlert variant="error">{displayedError}</AuthAlert>}

        <GoogleAuthButton
          label="Continue with Google"
          onClick={handleGoogleSignIn}
          disabled={isBusy}
          loading={isGoogleLoading}
        />

        <AuthDivider ariaLabel="Or sign in with email" />

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <EmailField id="login-email" value={email} onChange={setEmail} disabled={isBusy} />

          <PasswordField
            id="login-password"
            label="Password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            placeholder="Enter your password"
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
