'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { AuthAlert, AuthCard, GoogleAuthButton, PasswordField } from '@/components/AuthCard';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import { signInWithPasswordAction } from '@/lib/server/auth';
import { isValidEmail } from '@/lib/auth/validation';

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
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const displayedError = error ?? callbackError;
  const isBusy = isSubmitting || isGoogleLoading;

  const handleGoogleSignIn = async () => {
    setError(null);
    const supabase = createBrowserSupabaseClient();
    if (!supabase) {
      setError('Authentication service is not configured.');
      return;
    }

    setIsGoogleLoading(true);
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=/`,
        },
      });
      if (oauthError) {
        setError('Could not start Google sign-in. Please try again.');
        setIsGoogleLoading(false);
      }
    } catch {
      setError('Could not start Google sign-in. Please try again.');
      setIsGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await signInWithPasswordAction(cleanEmail, password);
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

        <div className="flex items-center gap-3" role="separator" aria-label="Or sign in with email">
          <div className="h-px flex-1 bg-border-subtle" />
          <span className="text-xs text-muted whitespace-nowrap">or with email</span>
          <div className="h-px flex-1 bg-border-subtle" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="login-email" className="block text-sm font-medium text-main">
              Email
            </label>
            <input
              id="login-email"
              name="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              inputMode="email"
              placeholder="you@example.com"
              required
              disabled={isBusy}
              className="input-editorial"
            />
          </div>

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

          <button
            type="submit"
            disabled={isBusy}
            className="btn-primary w-full min-h-[44px]"
          >
            {isSubmitting && (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            )}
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
