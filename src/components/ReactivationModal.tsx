'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Clock, RefreshCw, LogOut, CheckCircle2 } from 'lucide-react';
import { ModalShell } from './ui/ModalShell';

interface ReactivationModalProps {
  isOpen: boolean;
  username: string;
  deactivatedAt: string;
  initialRemainingMs: number;
  onReactivate: () => Promise<void> | void;
  onKeepDeactivated: () => Promise<void> | void;
  isProcessing?: boolean;
}

export function ReactivationModal({
  isOpen,
  username,
  deactivatedAt,
  initialRemainingMs,
  onReactivate,
  onKeepDeactivated,
  isProcessing = false,
}: ReactivationModalProps) {
  const calculateRemaining = useCallback(() => {
    try {
      const start = new Date(deactivatedAt).getTime();
      if (isNaN(start)) {
        return Math.max(0, Number(initialRemainingMs) || 0);
      }
      const expiration = start + 7 * 24 * 60 * 60 * 1000;
      const diff = expiration - Date.now();
      return isNaN(diff) ? Math.max(0, Number(initialRemainingMs) || 0) : Math.max(0, diff);
    } catch {
      return Math.max(0, Number(initialRemainingMs) || 0);
    }
  }, [deactivatedAt, initialRemainingMs]);

  const [remainingMs, setRemainingMs] = useState<number>(calculateRemaining);

  useEffect(() => {
    if (!isOpen) return;
    const interval = setInterval(() => {
      setRemainingMs(calculateRemaining());
    }, 1000);

    return () => clearInterval(interval);
  }, [isOpen, calculateRemaining]);

  const safeMs = Math.max(0, isNaN(remainingMs) ? 0 : remainingMs);
  const days = Math.floor(safeMs / (1000 * 60 * 60 * 24));
  const hours = Math.floor((safeMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((safeMs % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((safeMs % (1000 * 60)) / 1000);

  const isExpired = safeMs <= 0;

  const handleClose = () => {
    if (!isProcessing) {
      onKeepDeactivated();
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={handleClose}
      hideCloseButton={isProcessing}
      title="Account deactivated"
      description="This account is in a 7-day grace period before permanent deletion."
      maxWidth="md"
    >
      <div className="space-y-5">
        <p className="text-sm text-sub leading-relaxed">
          Account <span className="font-medium text-main">@{username}</span> is currently deactivated.
          {isExpired
            ? ' The 7-day grace period has ended.'
            : ' Reactivate it below to restore access and cancel deletion.'}
        </p>

        {/* Countdown */}
        <div className="rounded-[8px] border border-main bg-subtle/35 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs text-sub">
            <span className="inline-flex items-center gap-1.5 font-medium text-main">
              <Clock className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
              Time remaining until deletion
            </span>
            <span className={`font-mono ${isExpired ? 'text-destructive' : 'text-muted'}`}>
              {isExpired ? 'Expired' : 'Active'}
            </span>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center">
            {[
              { label: 'Days', value: days },
              { label: 'Hours', value: hours },
              { label: 'Minutes', value: minutes },
              { label: 'Seconds', value: seconds },
            ].map((unit) => (
              <div
                key={unit.label}
                className="rounded-[6px] border border-subtle bg-card py-2.5 px-1"
              >
                <div className="font-serif text-2xl font-medium tabular-nums text-main leading-none">
                  {String(unit.value).padStart(2, '0')}
                </div>
                <div className="mt-1 font-mono text-[11px] text-muted">
                  {unit.label}
                </div>
              </div>
            ))}
          </div>

          <p className="text-xs text-sub leading-relaxed">
            If the account is not reactivated before this timer expires, your habits, completion history, streaks, and planner notes will be{' '}
            <span className="font-medium text-destructive">permanently deleted</span>.
          </p>
        </div>

        {/* Actions */}
        <div className="space-y-2.5">
          <button
            type="button"
            disabled={isProcessing || isExpired}
            onClick={() => onReactivate()}
            className="btn-primary w-full min-h-[44px]"
          >
            {isProcessing ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Reactivating account...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>Reactivate account</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={isProcessing}
            onClick={() => onKeepDeactivated()}
            className="btn-secondary w-full min-h-[44px]"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>Keep deactivated and sign out</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
