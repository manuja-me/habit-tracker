'use client';

import { useCallback, useState } from 'react';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';

interface UseGoogleAuthOptions {
  onError: (message: string | null) => void;
}

export function useGoogleAuth({ onError }: UseGoogleAuthOptions) {
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const handleGoogleSignIn = useCallback(async () => {
    onError(null);
    const supabase = createBrowserSupabaseClient();
    if (!supabase) {
      onError('Authentication service is not configured.');
      return;
    }

    setIsGoogleLoading(true);
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (oauthError) {
        onError('Could not start Google sign-in. Please try again.');
        setIsGoogleLoading(false);
      }
    } catch {
      onError('Could not start Google sign-in. Please try again.');
      setIsGoogleLoading(false);
    }
  }, [onError]);

  return { isGoogleLoading, handleGoogleSignIn };
}
