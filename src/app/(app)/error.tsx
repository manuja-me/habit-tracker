'use client';

import { useEffect } from 'react';
import { RouteFallbackCard } from '@/components/RouteFallbackCard';

export default function AppError({
  error,
  retry,
  reset,
}: {
  error: unknown;
  retry?: () => void;
  reset: () => void;
}) {
  useEffect(() => {
    console.error('App route error:', error);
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
      eyebrow="Error"
      title="We couldn't load your ledger"
      description="Something interrupted this page. Your saved habits are intact — try reloading this view or return home."
      primaryAction={{ label: 'Try again', onClick: handleRetry }}
      secondaryAction={{ label: 'Return home', href: '/' }}
    />
  );
}
