'use client';

import React, { useRef, useState } from 'react';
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
import { FormField } from '@/components/ui/FormField';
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
  const [fieldErrors, setFieldErrors] = useState<{
    displayName?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const displayNameInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const confirmPasswordInputRef = useRef<HTMLInputElement>(null);
  const { isGoogleLoading, handleGoogleSignIn } = useGoogleAuth({ onError: setError });

  const isBusy = isSubmitting || isGoogleLoading;

  const handleDisplayNameChange = (value: string) => {
    setDisplayName(value);
    if (fieldErrors.displayName) {
      setFieldErrors((prev) => ({ ...prev, displayName: undefined }));
    }
  };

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

  const handleConfirmPasswordChange = (value: string) => {
    setConfirmPassword(value);
    if (fieldErrors.confirmPassword) {
      setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
    }
  };

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const nextErrors: {
      displayName?: string;
      email?: string;
      password?: string;
      confirmPassword?: string;
    } = {};

    const cleanName = displayName.trim();
    const nameCheck = validateDisplayName(cleanName);
    if (!nameCheck.valid) {
      nextErrors.displayName = nameCheck.error ?? 'Display name must be at least 2 characters.';
    }

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      nextErrors.email = emailCheck.error;
    }

    const passwordCheck = validatePassword(password);
    if (!passwordCheck.valid) {
      nextErrors.password = passwordCheck.error ?? 'Password must be at least 8 characters.';
    }

    if (!confirmPassword) {
      nextErrors.confirmPassword = 'Please confirm your password.';
    } else if (password !== confirmPassword) {
      nextErrors.confirmPassword = 'Passwords do not match.';
    }

    if (
      nextErrors.displayName ||
      nextErrors.email ||
      nextErrors.password ||
      nextErrors.confirmPassword
    ) {
      setFieldErrors(nextErrors);
      if (nextErrors.displayName) {
        displayNameInputRef.current?.focus();
      } else if (nextErrors.email) {
        emailInputRef.current?.focus();
      } else if (nextErrors.password) {
        passwordInputRef.current?.focus();
      } else {
        confirmPasswordInputRef.current?.focus();
      }
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);
    try {
      const normalizedEmail = emailCheck.valid ? emailCheck.email : email.trim().toLowerCase();
      const result = await signUpWithPasswordAction(normalizedEmail, password, cleanName);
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
        {error && (
          <AuthAlert id="register-form-error" variant="error">
            {error}
          </AuthAlert>
        )}

        <GoogleAuthButton
          label="Continue with Google"
          onClick={handleGoogleSignIn}
          disabled={isBusy}
          loading={isGoogleLoading}
        />

        <AuthDivider ariaLabel="Or create an account with email" />

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <FormField
            id="register-name"
            name="displayName"
            label="Display name"
            type="text"
            value={displayName}
            onChange={(e) => handleDisplayNameChange(e.target.value)}
            autoComplete="name"
            placeholder="Your name"
            required
            disabled={isBusy}
            error={fieldErrors.displayName}
            inputRef={displayNameInputRef}
          />

          <EmailField
            id="register-email"
            value={email}
            onChange={handleEmailChange}
            error={fieldErrors.email}
            inputRef={emailInputRef}
            disabled={isBusy}
          />

          <PasswordField
            id="register-password"
            label="Password"
            value={password}
            onChange={handlePasswordChange}
            autoComplete="new-password"
            placeholder="Create a password"
            hint="8+ characters"
            error={fieldErrors.password}
            inputRef={passwordInputRef}
            disabled={isBusy}
          />

          <PasswordField
            id="register-confirm-password"
            label="Confirm password"
            value={confirmPassword}
            onChange={handleConfirmPasswordChange}
            autoComplete="new-password"
            placeholder="Re-enter your password"
            error={fieldErrors.confirmPassword}
            inputRef={confirmPasswordInputRef}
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
