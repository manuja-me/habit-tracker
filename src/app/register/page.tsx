'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { AuthAlert, AuthCard, GoogleAuthButton, PasswordField } from '@/components/AuthCard';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import { signUpWithPasswordAction } from '@/lib/server/auth';
import { isValidEmail, validateDisplayName, validatePassword } from '@/lib/auth/validation';

export default function RegisterPage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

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

    const cleanName = displayName.trim();
    const nameCheck = validateDisplayName(cleanName);
    if (!nameCheck.valid) {
      setError(nameCheck.error ?? 'Display name must be at least 2 characters.');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    const passwordCheck = validatePassword(password);
    if (!passwordCheck.valid) {
      setError(passwordCheck.error ?? 'Password must be at least 8 characters.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await signUpWithPasswordAction(cleanEmail, password, cleanName);
      if (!result.success) {
        setError(result.error ?? 'Could not create account. Please try again.');
        setIsSubmitting(false);
        return;
      }

      if (result.needsEmailConfirmation) {
        setNeedsConfirmation(true);
        setIsSubmitting(false);
        return;
      }

      router.replace('/');
      router.refresh();
    } catch {
      setError('Could not create account. Please try again.');
      setIsSubmitting(false);
    }
  };

  if (needsConfirmation) {
    return (
      <AuthCard
        title="Check your email"
        description="One quick step before your ledger is ready."
        footer={
          <p className="text-center">
            <Link
              href="/login"
              className="font-medium text-accent hover:text-accent-hover underline underline-offset-4 transition-colors"
            >
              Back to sign in
            </Link>
          </p>
        }
      >
        <AuthAlert variant="success">
          Check your email to confirm your account. Open the link we sent to finish signing in.
        </AuthAlert>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Create account"
      description="Start a quiet daily record of your habits."
      footer={
        <p className="text-center">
          Already have an account?{' '}
          <Link
            href="/login"
            className="font-medium text-accent hover:text-accent-hover underline underline-offset-4 transition-colors"
          >
            Sign in
          </Link>
        </p>
      }
    >
      <div className="space-y-5">
        {error && <AuthAlert variant="error">{error}</AuthAlert>}

        <GoogleAuthButton
          label="Continue with Google"
          onClick={handleGoogleSignIn}
          disabled={isBusy}
          loading={isGoogleLoading}
        />

        <div className="flex items-center gap-3" role="separator" aria-label="Or create an account with email">
          <div className="h-px flex-1 bg-border-subtle" />
          <span className="text-xs text-muted whitespace-nowrap">or with email</span>
          <div className="h-px flex-1 bg-border-subtle" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="register-name" className="block text-sm font-medium text-main">
              Display name
            </label>
            <input
              id="register-name"
              name="displayName"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              autoComplete="name"
              placeholder="Your name"
              required
              disabled={isBusy}
              className="input-editorial"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="register-email" className="block text-sm font-medium text-main">
              Email
            </label>
            <input
              id="register-email"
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
            id="register-password"
            label="Password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            placeholder="Create a password"
            hint="8+ characters"
            disabled={isBusy}
          />

          <PasswordField
            id="register-confirm-password"
            label="Confirm password"
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
            placeholder="Re-enter your password"
            disabled={isBusy}
          />

          <button
            type="submit"
            disabled={isBusy}
            className="btn-primary w-full min-h-[44px]"
          >
            {isSubmitting && (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            )}
            <span>{isSubmitting ? 'Creating account...' : 'Create account'}</span>
          </button>
        </form>
      </div>
    </AuthCard>
  );
}
