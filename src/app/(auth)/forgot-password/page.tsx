'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { AuthAlert, AuthCard, EmailField } from '@/components/AuthCard';
import { requestPasswordResetAction } from '@/lib/server/auth';
import { validateEmail } from '@/lib/auth/validation';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      setError(emailCheck.error);
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await requestPasswordResetAction(emailCheck.email);
      if (!result.success) {
        setError(result.error ?? 'Could not request a reset link. Please try again.');
        setIsSubmitting(false);
        return;
      }
      setSubmitted(true);
      setIsSubmitting(false);
    } catch {
      setError('Could not request a reset link. Please try again.');
      setIsSubmitting(false);
    }
  };

  return (
    <AuthCard
      title="Reset password"
      description="Enter your email and we will send a link to choose a new password."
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
      {submitted ? (
        <AuthAlert variant="success">
          If an account exists for that email address, a password reset link is on its way.
        </AuthAlert>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {error && <AuthAlert variant="error">{error}</AuthAlert>}

          <EmailField id="forgot-email" value={email} onChange={setEmail} disabled={isSubmitting} />

          <button type="submit" disabled={isSubmitting} className="btn-primary w-full min-h-[44px]">
            {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            <span>{isSubmitting ? 'Sending link...' : 'Send reset link'}</span>
          </button>
        </form>
      )}
    </AuthCard>
  );
}
