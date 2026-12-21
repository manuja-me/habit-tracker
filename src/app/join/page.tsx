'use client';

import React, { useState, useEffect, Suspense, useId, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { validateInviteTokenAction, completeInviteSetupAction } from '../../lib/server/auth';
import { ShieldCheck, AlertCircle, ArrowRight, Check, Sun, Moon, Loader2 } from 'lucide-react';
import { ZenithLogo } from '../../components/ui/ZenithLogo';
import { unlockTab } from '../../lib/utils/tab-session';
import { useTheme } from '../../lib/theme';

const emptySubscribe = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

function JoinForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';
  return <InviteSetup key={token} token={token} />;
}

function InviteSetup({ token }: { token: string }) {
  const router = useRouter();
  const nameId = useId();
  const pinId = useId();
  const confirmPinId = useId();

  const [isValidating, setIsValidating] = useState<boolean>(() => Boolean(token));
  const [isValidToken, setIsValidToken] = useState<boolean>(false);
  const [tokenError, setTokenError] = useState<string | null>(() => {
    return token ? null : 'No invitation token was provided in this link.';
  });

  const [username, setUsername] = useState<string>('');
  const [pin, setPin] = useState<string>('');
  const [confirmPin, setConfirmPin] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isSuccess, setIsSuccess] = useState<boolean>(false);

  useEffect(() => {
    if (!token) return;

    let ignore = false;
    validateInviteTokenAction(token)
      .then((res) => {
        if (ignore) return;
        setIsValidating(false);
        if (res.valid) {
          setIsValidToken(true);
        } else {
          setIsValidToken(false);
          setTokenError(res.error || 'This invitation is invalid or has already been used.');
        }
      })
      .catch(() => {
        if (ignore) return;
        setIsValidating(false);
        setIsValidToken(false);
        setTokenError('Could not validate this invitation link.');
      });

    return () => {
      ignore = true;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidToken || isSubmitting || isSuccess) return;
    setErrorMsg(null);

    const cleanName = username.trim();
    if (cleanName.length < 2 || cleanName.length > 80) {
      setErrorMsg('Enter a display name between 2 and 80 characters.');
      return;
    }

    if (!pin || pin.length !== 6 || !/^\d{6}$/.test(pin)) {
      setErrorMsg('PIN must be 6 digits.');
      return;
    }

    if (pin !== confirmPin) {
      setErrorMsg('PINs do not match.');
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await completeInviteSetupAction(token, cleanName, pin);
      if (res.success) {
        setIsSuccess(true);
        if (res.user) unlockTab(res.user.userId);
        router.replace('/');
      } else {
        setErrorMsg(res.error || 'Could not complete registration.');
        setIsSubmitting(false);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message || 'A network error occurred.');
      setIsSubmitting(false);
    }
  };

  if (isValidating) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col items-center gap-3 text-sub"
      >
        <Loader2 className="w-6 h-6 animate-spin text-accent" aria-hidden="true" />
        <span className="text-sm font-medium">Checking invitation...</span>
      </div>
    );
  }

  if (!isValidToken) {
    return (
      <div className="w-full max-w-md bg-card border border-main rounded-[12px] p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-2.5 pb-4 border-b border-main">
          <ZenithLogo className="w-7 h-7 flex-shrink-0" />
          <span className="font-sans text-sm font-semibold text-main">Zenith</span>
        </div>
        <div className="space-y-4 text-center">
          <div className="w-11 h-11 rounded-[8px] bg-destructive-soft border border-destructive/30 text-destructive flex items-center justify-center mx-auto">
            <AlertCircle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-serif text-[26px] font-medium tracking-[-0.02em] leading-[1.15] text-main">
              Invitation invalid
            </h1>
            <p className="text-sm text-sub leading-[1.5]">
              {tokenError || 'This invitation link is expired, invalid, or has already been used.'}
            </p>
          </div>
        </div>
        <Link
          href="/"
          className="btn-primary w-full min-h-[44px]"
        >
          Return to Zenith home
        </Link>
      </div>
    );
  }

  return (
    <div className="w-full max-w-md bg-card border border-main rounded-[12px] p-6 sm:p-8 space-y-6">
      <div className="pb-5 border-b border-subtle space-y-3">
        <div className="flex items-center gap-2.5">
          <ZenithLogo className="w-7 h-7 flex-shrink-0" />
          <span className="font-sans text-sm font-semibold text-sub">Zenith</span>
        </div>
        <div className="space-y-1">
          <h1 className="font-serif text-[26px] font-medium tracking-[-0.025em] leading-[1.15] text-main">
            Set up your account
          </h1>
          <p className="text-sm text-sub leading-[1.45]">
            Choose a display name and a 6-digit PIN to get started.
          </p>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-[8px] bg-destructive-soft border border-destructive/30 text-destructive text-sm flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {isSuccess && (
        <div
          role="status"
          aria-live="polite"
          className="p-3 rounded-[8px] bg-positive-soft border border-positive/30 text-positive text-sm flex items-center gap-2"
        >
          <Check className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
          <span>Account created. Opening Zenith...</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor={nameId} className="block text-sm font-medium text-main">
            Display name
          </label>
          <input
            id={nameId}
            type="text"
            required
            maxLength={80}
            autoComplete="username"
            disabled={isSubmitting || isSuccess}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Alex"
            className="input-editorial"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={pinId} className="block text-sm font-medium text-main">
            6-digit PIN
          </label>
          <input
            id={pinId}
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            required
            disabled={isSubmitting || isSuccess}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            className="input-editorial font-mono tabular-nums tracking-[0.2em]"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={confirmPinId} className="block text-sm font-medium text-main">
            Confirm PIN
          </label>
          <input
            id={confirmPinId}
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            required
            disabled={isSubmitting || isSuccess}
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            className="input-editorial font-mono tabular-nums tracking-[0.2em]"
          />
        </div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={isSubmitting || isSuccess}
            className="btn-primary w-full min-h-[44px]"
          >
            {isSubmitting ? (
              <span>Creating account...</span>
            ) : (
              <>
                <span>Create account</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </form>

      <div className="p-3.5 rounded-[8px] bg-subtle border border-subtle text-xs text-sub space-y-1">
        <div className="flex items-center gap-1.5 font-medium text-main">
          <ShieldCheck className="w-3.5 h-3.5 text-positive" aria-hidden="true" />
          <span>Private by default</span>
        </div>
        <p className="leading-[1.45]">
          Your PIN is stored as a salted hash. Other users cannot view your habits or streaks in the app.
        </p>
      </div>
    </div>
  );
}

export default function JoinPage() {
  const { theme, toggleTheme } = useTheme();
  const isHydrated = useIsHydrated();
  const currentThemeIsDark = isHydrated && theme === 'dark';

  return (
    <main className="relative min-h-[100dvh] w-full bg-main text-main flex flex-col items-center justify-center px-4 py-12">
      <div className="absolute top-4 right-4 sm:top-6 sm:right-6">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={currentThemeIsDark ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-pressed={currentThemeIsDark}
          className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-main bg-card text-sub hover:text-main hover:bg-subtle transition-colors"
        >
          {currentThemeIsDark ? (
            <Sun className="w-[18px] h-[18px]" aria-hidden="true" />
          ) : (
            <Moon className="w-[18px] h-[18px]" aria-hidden="true" />
          )}
        </button>
      </div>

      <Suspense
        fallback={
          <div role="status" aria-live="polite" className="text-sm text-sub">
            Checking invitation...
          </div>
        }
      >
        <JoinForm />
      </Suspense>
    </main>
  );
}
