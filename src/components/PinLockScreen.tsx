'use client';

import React, { useState, useEffect, useRef, useCallback, useId, useSyncExternalStore } from 'react';
import { verifyPinAction, reactivateAccountAction, lockSessionAction, changePinAction, type SessionUser } from '../lib/server/auth';
import { AlertCircle, Delete, Clock, X, Sun, Moon, Loader2 } from 'lucide-react';
import { ReactivationModal } from './ReactivationModal';
import { ZenithLogo } from './ui/ZenithLogo';
import { useTheme } from '../lib/theme';

interface PinLockScreenProps {
  onUnlock: (user?: SessionUser) => void;
  onCancel?: () => void;
  className?: string;
}

const emptySubscribe = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

export function PinLockScreen({ onUnlock, onCancel, className }: PinLockScreenProps) {
  const { theme, toggleTheme } = useTheme();
  const isHydrated = useIsHydrated();
  const pinInputId = useId();
  const titleId = useId();
  const descId = useId();

  const [pin, setPin] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState<number | null>(null);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [legacyPinToUpgrade, setLegacyPinToUpgrade] = useState<string | null>(null);
  const [pendingNewPin, setPendingNewPin] = useState<string | null>(null);
  const [reactivationInfo, setReactivationInfo] = useState<{
    username: string;
    deactivatedAt: string;
    remainingMs: number;
  } | null>(null);
  const [isReactivating, setIsReactivating] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const authenticatedUserRef = useRef<SessionUser | undefined>(undefined);
  const pinRef = useRef(pin);
  const isVerifyingRef = useRef(isVerifying);
  const lockoutSecondsRef = useRef(lockoutSeconds);
  const reactivationInfoRef = useRef(reactivationInfo);
  const legacyPinRef = useRef(legacyPinToUpgrade);
  const pendingNewPinRef = useRef(pendingNewPin);

  useEffect(() => {
    pinRef.current = pin;
    isVerifyingRef.current = isVerifying;
    lockoutSecondsRef.current = lockoutSeconds;
    reactivationInfoRef.current = reactivationInfo;
    legacyPinRef.current = legacyPinToUpgrade;
    pendingNewPinRef.current = pendingNewPin;
  }, [pin, isVerifying, lockoutSeconds, reactivationInfo, legacyPinToUpgrade, pendingNewPin]);

  useEffect(() => {
    containerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (lockoutSeconds !== null && lockoutSeconds > 0) {
      const timer = setInterval(() => {
        setLockoutSeconds((prev) => {
          const next = prev !== null && prev > 1 ? prev - 1 : null;
          lockoutSecondsRef.current = next;
          return next;
        });
      }, 1000);
      return () => clearInterval(timer);
    }
  }, [lockoutSeconds]);

  const submitPinUpgrade = useCallback(async (oldPin: string, newSixDigitPin: string) => {
    isVerifyingRef.current = true;
    setIsVerifying(true);
    setErrorMsg(null);
    try {
      const res = await changePinAction(oldPin, newSixDigitPin);
      if (res.success) {
        onUnlock(authenticatedUserRef.current);
      } else {
        setErrorMsg(res.error || 'Could not update your PIN. Please try again.');
        pendingNewPinRef.current = null;
        setPendingNewPin(null);
        pinRef.current = '';
        setPin('');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message || 'Could not update your PIN. Please try again.');
      pendingNewPinRef.current = null;
      setPendingNewPin(null);
      pinRef.current = '';
      setPin('');
    } finally {
      isVerifyingRef.current = false;
      setIsVerifying(false);
    }
  }, [onUnlock]);

  const verifyAndSubmit = useCallback(async (enteredPin: string) => {
    if (
      (enteredPin.length !== 6 && enteredPin.length !== 4) ||
      isVerifyingRef.current ||
      lockoutSecondsRef.current !== null ||
      reactivationInfoRef.current !== null
    ) {
      return;
    }
    isVerifyingRef.current = true;
    setIsVerifying(true);
    setErrorMsg(null);

    try {
      const result = await verifyPinAction(enteredPin);
      if (result.success) {
        authenticatedUserRef.current = result.user;
        if (result.requiresReactivation && result.deactivatedAt) {
          setReactivationInfo({
            username: result.user?.username || 'member',
            deactivatedAt: result.deactivatedAt,
            remainingMs: result.remainingMs || 0,
          });
          return;
        }
        if (result.isLegacyPin) {
          legacyPinRef.current = enteredPin;
          setLegacyPinToUpgrade(enteredPin);
          pinRef.current = '';
          setPin('');
          return;
        }
        onUnlock(result.user);
      } else {
        setErrorMsg(result.error || 'Incorrect PIN. Please try again.');
        if (result.waitSeconds) {
          setLockoutSeconds(result.waitSeconds);
          lockoutSecondsRef.current = result.waitSeconds;
        }
        pinRef.current = '';
        setPin('');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('verifyPinAction client exception:', message);
      setErrorMsg(message ? `Verification failed: ${message}` : 'Could not verify your PIN. Please try again.');
      pinRef.current = '';
      setPin('');
    } finally {
      isVerifyingRef.current = false;
      setIsVerifying(false);
    }
  }, [onUnlock]);

  const handleConfirmReactivation = async () => {
    if (isReactivating) return;
    setIsReactivating(true);
    try {
      const res = await reactivateAccountAction();
      if (res.success) {
        setReactivationInfo(null);
        pinRef.current = '';
        setPin('');
        onUnlock(res.user || authenticatedUserRef.current);
      } else {
        setErrorMsg(res.error || 'Could not reactivate your account.');
        setReactivationInfo(null);
        pinRef.current = '';
        setPin('');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message || 'Could not reactivate your account.');
      setReactivationInfo(null);
      pinRef.current = '';
      setPin('');
    } finally {
      setIsReactivating(false);
    }
  };

  const handleKeepDeactivated = async () => {
    setReactivationInfo(null);
    pinRef.current = '';
    setPin('');
    try {
      const previousUser = authenticatedUserRef.current;
      if (previousUser) await lockSessionAction(previousUser.userId);
    } catch {}
    setErrorMsg('Your account remains deactivated.');
  };

  const applyPinValue = useCallback((nextPin: string) => {
    pinRef.current = nextPin;
    setPin(nextPin);
    if (nextPin.length === 6) {
      if (legacyPinRef.current) {
        if (!pendingNewPinRef.current) {
          pendingNewPinRef.current = nextPin;
          setPendingNewPin(nextPin);
          pinRef.current = '';
          setPin('');
          setErrorMsg(null);
        } else if (pendingNewPinRef.current === nextPin) {
          void submitPinUpgrade(legacyPinRef.current, nextPin);
        } else {
          setErrorMsg('PINs do not match. Enter your new 6-digit PIN again.');
          pendingNewPinRef.current = null;
          setPendingNewPin(null);
          pinRef.current = '';
          setPin('');
        }
      } else {
        void verifyAndSubmit(nextPin);
      }
    }
  }, [verifyAndSubmit, submitPinUpgrade]);

  const handleDigitPress = useCallback((digit: string) => {
    if (lockoutSecondsRef.current !== null || isVerifyingRef.current) return;
    const currentPin = pinRef.current;
    if (currentPin.length < 6) {
      setErrorMsg(null);
      applyPinValue(currentPin + digit);
    }
  }, [applyPinValue]);

  const handleBackspace = useCallback(() => {
    if (lockoutSecondsRef.current !== null || isVerifyingRef.current) return;
    const nextPin = pinRef.current.slice(0, -1);
    pinRef.current = nextPin;
    setPin(nextPin);
    setErrorMsg(null);
  }, []);

  const handleClear = useCallback(() => {
    if (lockoutSecondsRef.current !== null || isVerifyingRef.current) return;
    pinRef.current = '';
    setPin('');
    setErrorMsg(null);
  }, []);

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (
        lockoutSecondsRef.current !== null ||
        isVerifyingRef.current ||
        reactivationInfoRef.current !== null
      ) {
        return;
      }

      if (e.target === inputRef.current) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (pinRef.current) {
            handleClear();
          } else if (onCancel) {
            onCancel();
          }
        } else if (
          e.key === 'Enter' &&
          !legacyPinRef.current &&
          (pinRef.current.length === 4 || pinRef.current.length === 6)
        ) {
          e.preventDefault();
          void verifyAndSubmit(pinRef.current);
        }
        return;
      }

      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleDigitPress(e.key);
      } else if (
        e.key === 'Enter' &&
        !legacyPinRef.current &&
        (pinRef.current.length === 4 || pinRef.current.length === 6)
      ) {
        e.preventDefault();
        void verifyAndSubmit(pinRef.current);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape' || e.key.toLowerCase() === 'c') {
        e.preventDefault();
        if (pinRef.current) {
          handleClear();
        } else if (onCancel) {
          onCancel();
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [handleDigitPress, handleBackspace, handleClear, verifyAndSubmit, onCancel]);

  const handlePaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData('text').trim();
    if (legacyPinRef.current) return;
    if (/^\d{4}$|^\d{6}$/.test(text) && lockoutSecondsRef.current === null && !isVerifyingRef.current) {
      e.preventDefault();
      pinRef.current = text;
      setPin(text);
      void verifyAndSubmit(text);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (lockoutSecondsRef.current !== null || isVerifyingRef.current) return;
    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
    setErrorMsg(null);
    applyPinValue(digits);
  };

  const formatLockout = (seconds: number) => {
    if (seconds >= 3600) {
      return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
    }
    if (seconds >= 60) {
      return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
    }
    return `${seconds}s`;
  };

  const isOverlay = Boolean(className);
  const currentThemeIsDark = isHydrated && theme === 'dark';

  const headingText = legacyPinToUpgrade
    ? pendingNewPin
      ? 'Confirm new PIN'
      : 'Update your PIN'
    : 'Unlock ledger';

  const subtitleText = legacyPinToUpgrade
    ? pendingNewPin
      ? 'Re-enter your new 6-digit PIN to save and unlock.'
      : 'Your 4-digit PIN is verified. Choose a new 6-digit PIN to upgrade your account.'
    : 'Personal habits, daily planner, and projects.';

  const todayLabel = isHydrated
    ? new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date())
    : '';

  const labelText = legacyPinToUpgrade
    ? pendingNewPin
      ? 'Confirm 6-digit PIN'
      : 'New 6-digit PIN'
    : '6-digit PIN';

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      onPaste={handlePaste}
      className={
        className ||
        'relative min-h-[100dvh] w-full bg-main text-main flex flex-col items-center justify-center px-4 py-10 sm:p-6'
      }
      style={isOverlay ? { backgroundColor: 'var(--scrim)' } : undefined}
      role={isOverlay ? 'dialog' : undefined}
      aria-modal={isOverlay ? true : undefined}
      aria-labelledby={isOverlay ? titleId : undefined}
      aria-describedby={isOverlay ? descId : undefined}
    >
      {!isOverlay && (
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
      )}

      <div
        className={`w-full max-w-[380px] bg-card border border-main rounded-[12px] p-6 sm:p-8 space-y-6 ${
          isOverlay ? 'shadow-dialog dialog-panel-in' : ''
        }`}
      >
        <div className="border-b border-main pb-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <ZenithLogo className="w-7 h-7 flex-shrink-0" />
              <span className="font-sans text-sm font-semibold text-main">
                Zenith
              </span>
            </div>
            <div className="flex items-center gap-2">
              {todayLabel && !onCancel && (
                <span className="font-mono text-xs text-muted tabular-nums">
                  {todayLabel}
                </span>
              )}
              {onCancel && (
                <button
                  type="button"
                  onClick={onCancel}
                  aria-label="Close"
                  className="-mr-2 flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <h1
              id={titleId}
              className="font-serif text-[26px] sm:text-[28px] font-medium tracking-[-0.025em] leading-[1.15] text-main"
            >
              {headingText}
            </h1>
            <p id={descId} className="text-sm text-sub leading-[1.45]">
              {subtitleText}
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <div className="relative">
            <label
              htmlFor={pinInputId}
              className="block space-y-2.5 cursor-text"
            >
              <span className="block text-sm font-medium text-sub">
                {labelText}
              </span>

              <span className="grid grid-cols-6 gap-1.5 sm:gap-2 w-full min-w-0" aria-hidden="true">
                {[0, 1, 2, 3, 4, 5].map((index) => {
                  const isFilled = pin.length > index;
                  const isCurrent = pin.length === index && lockoutSeconds === null && !isVerifying;
                  return (
                    <span
                      key={index}
                      className={`min-w-0 w-full h-12 sm:h-14 rounded-[8px] flex items-center justify-center border transition-colors ${
                        errorMsg
                          ? 'border-destructive bg-destructive-soft'
                          : isFilled
                          ? 'border-accent bg-subtle'
                          : isCurrent
                          ? 'border-strong bg-input ring-1 ring-[var(--border-strong)]'
                          : 'border-[var(--border-strong)]/70 bg-input'
                      }`}
                    >
                      {isFilled ? (
                        <span className="text-xl leading-none text-accent select-none">
                          &bull;
                        </span>
                      ) : null}
                    </span>
                  );
                })}
              </span>
            </label>

            <input
              ref={inputRef}
              id={pinInputId}
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              maxLength={6}
              disabled={lockoutSeconds !== null || isVerifying}
              value={pin}
              onChange={handleInputChange}
              aria-invalid={Boolean(errorMsg)}
              aria-describedby={errorMsg ? `${pinInputId}-error` : undefined}
              className="sr-only"
            />
          </div>

          {!legacyPinToUpgrade && pin.length === 4 && !isVerifying && lockoutSeconds === null && (
            <button
              type="button"
              onClick={() => void verifyAndSubmit(pin)}
              className="btn-secondary w-full min-h-[44px] text-xs"
            >
              Unlock with 4-digit PIN
            </button>
          )}

          {legacyPinToUpgrade && !isVerifying && (
            <button
              type="button"
              onClick={() => onUnlock(authenticatedUserRef.current)}
              className="btn-ghost w-full min-h-[44px] text-xs"
            >
              Skip for now and upgrade later in Settings
            </button>
          )}

          {errorMsg && (
            <div
              id={`${pinInputId}-error`}
              role="alert"
              className="p-3 rounded-[8px] bg-destructive-soft border border-destructive/30 text-destructive text-sm flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {lockoutSeconds !== null && (
            <div
              role="status"
              aria-live="polite"
              className="p-3 rounded-[8px] bg-subtle border border-main text-sub text-sm flex items-center justify-center gap-2"
            >
              <Clock className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                Too many attempts. Try again in {formatLockout(lockoutSeconds)}.
              </span>
            </div>
          )}

          {isVerifying && (
            <div
              role="status"
              aria-live="polite"
              className="p-3 rounded-[8px] bg-subtle border border-subtle text-sm text-sub flex items-center justify-center gap-2"
            >
              <Loader2 className="w-4 h-4 animate-spin text-accent" aria-hidden="true" />
              <span>Checking PIN...</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 pt-1" role="group" aria-label="PIN keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={lockoutSeconds !== null || isVerifying}
              onClick={() => handleDigitPress(digit)}
              className="h-14 min-h-[52px] rounded-[8px] bg-input hover:bg-subtle active:bg-accent-soft border border-main hover:border-strong text-xl font-medium tabular-nums text-main transition-colors disabled:opacity-40 touch-manipulation select-none flex items-center justify-center"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            disabled={lockoutSeconds !== null || isVerifying}
            onClick={handleClear}
            className="h-14 min-h-[52px] rounded-[8px] bg-input hover:bg-subtle border border-main hover:border-strong text-sm font-medium text-sub hover:text-main transition-colors disabled:opacity-40 touch-manipulation select-none flex items-center justify-center"
          >
            Clear
          </button>
          <button
            type="button"
            disabled={lockoutSeconds !== null || isVerifying}
            onClick={() => handleDigitPress('0')}
            className="h-14 min-h-[52px] rounded-[8px] bg-input hover:bg-subtle active:bg-accent-soft border border-main hover:border-strong text-xl font-medium tabular-nums text-main transition-colors disabled:opacity-40 touch-manipulation select-none flex items-center justify-center"
          >
            0
          </button>
          <button
            type="button"
            disabled={lockoutSeconds !== null || isVerifying}
            onClick={handleBackspace}
            aria-label="Backspace"
            className="h-14 min-h-[52px] rounded-[8px] bg-input hover:bg-subtle border border-main hover:border-strong text-sub hover:text-main transition-colors disabled:opacity-40 touch-manipulation select-none flex items-center justify-center"
          >
            <Delete className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {reactivationInfo && (
        <ReactivationModal
          isOpen={Boolean(reactivationInfo)}
          username={reactivationInfo.username}
          deactivatedAt={reactivationInfo.deactivatedAt}
          initialRemainingMs={reactivationInfo.remainingMs}
          onReactivate={handleConfirmReactivation}
          onKeepDeactivated={handleKeepDeactivated}
          isProcessing={isReactivating}
        />
      )}
    </div>
  );
}
