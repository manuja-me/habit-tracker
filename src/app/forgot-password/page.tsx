'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { AuthAlert, AuthCard } from '@/components/AuthCard';
import { requestPasswordResetAction } from '@/lib/server/auth';
import { isValidEmail } from '@/lib/auth/validation';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await requestPasswordResetAction(cleanEmail);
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

          <div className="space-y-1.5">
            <label htmlFor="forgot-email" className="block text-sm font-medium text-main">
              Email
            </label>
            <input
              id="forgot-email"
              name="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              inputMode="email"
              placeholder="you@example.com"
              required
              disabled={isSubmitting}
              className="input-editorial"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="btn-primary w-full min-h-[44px]"
          >
            {isSubmitting && (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            )}
            <span>{isSubmitting ? 'Sending link...' : 'Send reset link'}</span>
          </button>
        </form>
      )}
    </AuthCard>
  );
}
