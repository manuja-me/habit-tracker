'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
import { signUpWithPasswordAction } from '@/lib/server/auth';
import { validateDisplayName, validateEmail, validatePassword } from '@/lib/auth/validation';

export default function RegisterPage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { isGoogleLoading, handleGoogleSignIn } = useGoogleAuth({ onError: setError });

  const isBusy = isSubmitting || isGoogleLoading;

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const cleanName = displayName.trim();
    const nameCheck = validateDisplayName(cleanName);
    if (!nameCheck.valid) {
      setError(nameCheck.error ?? 'Display name must be at least 2 characters.');
      return;
    }

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      setError(emailCheck.error);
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
      const result = await signUpWithPasswordAction(emailCheck.email, password, cleanName);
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

        <AuthDivider ariaLabel="Or create an account with email" />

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

          <EmailField id="register-email" value={email} onChange={setEmail} disabled={isBusy} />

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

          <button type="submit" disabled={isBusy} className="btn-primary w-full min-h-[44px]">
            {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            <span>{isSubmitting ? 'Creating account...' : 'Create account'}</span>
          </button>
        </form>
      </div>
    </AuthCard>
  );
}
