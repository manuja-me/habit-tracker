'use client';

import React, { useRef, useState } from 'react';
import { Check, Copy, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import { generateInviteAction } from '../lib/server/auth';
import { ModalShell } from './ui/ModalShell';

interface InviteFriendModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function InviteFriendModal({ isOpen, onClose }: InviteFriendModalProps) {
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inviteInputRef = useRef<HTMLInputElement>(null);

  const handleGenerate = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    setIsCopied(false);

    try {
      const res = await generateInviteAction();
      if (res.success && res.token) {
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        setInviteUrl(`${origin}/join?token=${res.token}`);
      } else {
        setErrorMsg(res.error || 'Could not generate an invitation link.');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message || 'A network error occurred while creating the link.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!inviteUrl) return;
    setErrorMsg(null);
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setIsCopied(true);
      window.setTimeout(() => setIsCopied(false), 2500);
    } catch {
      inviteInputRef.current?.select();
      setErrorMsg('Clipboard access failed. Copy the selected link manually.');
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="md"
      title="Invite a friend"
      description="Create a one-time link for a separate private account."
      footer={
        inviteUrl ? (
          <>
            <button
              type="button"
              onClick={handleGenerate}
              disabled={isLoading}
              className="btn-secondary min-h-[44px]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isLoading ? 'Generating...' : 'Regenerate'}</span>
            </button>
            <button type="button" onClick={onClose} className="btn-primary min-h-[44px]">
              Done
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={onClose} className="btn-secondary min-h-[44px]">
              Cancel
            </button>
            <button
              type="button"
              onClick={handleGenerate}
              disabled={isLoading}
              className="btn-primary min-h-[44px]"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>{isLoading ? 'Generating...' : 'Generate invite link'}</span>
            </button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-sub">
          Share this one-time link with a friend. When they open it, they pick their own display
          name and 6-digit PIN.
        </p>

        <div className="flex items-start gap-2.5 rounded-[8px] border border-subtle bg-main/60 p-3.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden="true" />
          <div className="text-xs leading-relaxed text-sub">
            <span className="font-medium text-main">Separate accounts.</span> Their habits, logs,
            and notes remain isolated from yours.
          </div>
        </div>

        {errorMsg ? (
          <p
            role="alert"
            className="rounded-[8px] border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
          >
            {errorMsg}
          </p>
        ) : null}

        {inviteUrl ? (
          <div className="space-y-2 border-t border-subtle pt-4">
            <label htmlFor="invite-url" className="block text-xs font-medium text-sub">
              One-time invitation link (expires in 7 days)
            </label>
            <div className="flex items-stretch gap-2">
              <input
                ref={inviteInputRef}
                id="invite-url"
                type="text"
                readOnly
                value={inviteUrl}
                className="input-editorial min-w-0 flex-1 font-mono text-xs select-all"
              />
              <button
                type="button"
                onClick={handleCopy}
                className="btn-secondary min-h-[44px] shrink-0"
              >
                {isCopied ? (
                  <>
                    <Check className="h-4 w-4 text-positive" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <p className="text-xs text-muted">
              Send via your preferred private messaging app.
            </p>
          </div>
        ) : null}
      </div>
    </ModalShell>
  );
}
