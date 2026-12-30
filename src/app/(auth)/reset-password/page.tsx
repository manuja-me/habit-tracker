'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { AuthAlert, AuthCard, PasswordField } from '@/components/AuthCard';
import { updatePasswordAction } from '@/lib/server/auth';
import { validatePassword } from '@/lib/auth/validation';

function isSessionError(message: string | null): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return lower.includes('expired') || lower.includes('unauthorized') || lower.includes('new link');
}

export default function ResetPasswordPage() {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    newPassword?: string;
    confirmPassword?: string;
  }>({});
  const [updated, setUpdated] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const newPasswordInputRef = useRef<HTMLInputElement>(null);
  const confirmPasswordInputRef = useRef<HTMLInputElement>(null);

  const handleNewPasswordChange = (value: string) => {
    setNewPassword(value);
    if (fieldErrors.newPassword) {
      setFieldErrors((prev) => ({ ...prev, newPassword: undefined }));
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

    const nextErrors: { newPassword?: string; confirmPassword?: string } = {};
    const passwordCheck = validatePassword(newPassword);
    if (!passwordCheck.valid) {
      nextErrors.newPassword = passwordCheck.error ?? 'Password must be at least 8 characters.';
    }

    if (!confirmPassword) {
      nextErrors.confirmPassword = 'Please confirm your new password.';
    } else if (newPassword !== confirmPassword) {
      nextErrors.confirmPassword = 'Passwords do not match.';
    }

    if (nextErrors.newPassword || nextErrors.confirmPassword) {
      setFieldErrors(nextErrors);
      if (nextErrors.newPassword) {
        newPasswordInputRef.current?.focus();
      } else {
        confirmPasswordInputRef.current?.focus();
      }
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);
    try {
      const result = await updatePasswordAction(newPassword);
      if (!result.success) {
        setError(result.error ?? 'Could not update password. Please try again.');
        setIsSubmitting(false);
        return;
      }
      setUpdated(true);
      setIsSubmitting(false);
    } catch {
      setError('Could not update password. Please try again.');
      setIsSubmitting(false);
    }
  };

  if (updated) {
    return (
      <AuthCard title="Password updated" description="Your account password has been changed.">
        <div className="space-y-4">
          <AuthAlert variant="success">
            Your new password is saved. You can continue to your habit ledger now.
          </AuthAlert>
          <Link href="/" className="btn-primary w-full min-h-[44px]">
            Open Zenith
          </Link>
        </div>
      </AuthCard>
    );
  }

  const showResetLink = isSessionError(error);

  return (
    <AuthCard
      title="Set new password"
      description="Choose a new password for your Zenith account."
      footer={
        <p className="text-center">
          <Link
            href="/forgot-password"
            className="font-medium text-accent hover:text-accent-hover underline underline-offset-4 transition-colors"
          >
            Request a new reset link
          </Link>
        </p>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {error && (
          <AuthAlert id="reset-password-form-error" variant="error">
            <p>{error}</p>
            {showResetLink && (
              <Link
                href="/forgot-password"
                className="mt-1.5 inline-block font-medium underline underline-offset-4"
              >
                Request a new reset link
              </Link>
            )}
          </AuthAlert>
        )}

        <PasswordField
          id="reset-new-password"
          label="New password"
          value={newPassword}
          onChange={handleNewPasswordChange}
          autoComplete="new-password"
          placeholder="Enter a new password"
          hint="8+ characters"
          error={fieldErrors.newPassword}
          inputRef={newPasswordInputRef}
          disabled={isSubmitting}
        />

        <PasswordField
          id="reset-confirm-password"
          label="Confirm password"
          value={confirmPassword}
          onChange={handleConfirmPasswordChange}
          autoComplete="new-password"
          placeholder="Re-enter your new password"
          error={fieldErrors.confirmPassword}
          inputRef={confirmPasswordInputRef}
          disabled={isSubmitting}
        />

        <button type="submit" disabled={isSubmitting} className="btn-primary w-full min-h-[44px]">
          {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
          <span>{isSubmitting ? 'Updating password...' : 'Update password'}</span>
        </button>
      </form>
    </AuthCard>
  );
}
