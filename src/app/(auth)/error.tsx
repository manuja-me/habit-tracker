'use client';

import { useEffect } from 'react';
import { RouteFallbackCard } from '@/components/RouteFallbackCard';

export default function AuthError({
  error,
  retry,
  reset,
}: {
  error: unknown;
  retry?: () => void;
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Auth route error:', error);
  }, [error]);

  const handleRetry = () => {
    if (retry) {
      retry();
      return;
    }
    reset();
  };

  return (
    <RouteFallbackCard
      eyebrow="Sign-in issue"
      title="Something went wrong"
      description="We ran into a temporary issue loading this screen. Try again or return to the sign-in page."
      primaryAction={{ label: 'Try again', onClick: handleRetry }}
      secondaryAction={{ label: 'Back to sign in', href: '/login' }}
    />
  );
}
