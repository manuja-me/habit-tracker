'use client';

import React, { useState } from 'react';
import { Bell, Check, Clock, ShieldAlert } from 'lucide-react';
import { ModalShell } from './ui/ModalShell';

interface NotificationModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const NOTIF_TIME_KEY = 'zenith_reminder_time';
const NOTIF_ENABLED_KEY = 'zenith_reminder_enabled';

export function NotificationModal(props: NotificationModalProps) {
  if (!props.isOpen) return null;
  return <NotificationModalDialog {...props} />;
}

function NotificationModalDialog({ isOpen, onClose }: NotificationModalProps) {
  const isSupported = typeof window !== 'undefined' && 'Notification' in window;
  const [permission, setPermission] = useState<NotificationPermission>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
    return 'default';
  });
  const [enabled, setEnabled] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem(NOTIF_ENABLED_KEY) === 'true';
    }
    return false;
  });
  const [time, setTime] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem(NOTIF_TIME_KEY) || '20:30';
    }
    return '20:30';
  });
  const [saved, setSaved] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleRequestPermission = async () => {
    if (!isSupported) return;
    setErrorMsg(null);
    try {
      const res = await Notification.requestPermission();
      setPermission(res);
      if (res === 'granted') {
        setEnabled(true);
        localStorage.setItem(NOTIF_ENABLED_KEY, 'true');
        new Notification('Zenith reminder enabled', {
          body: `Daily check-in alert scheduled for ${time}.`,
          icon: '/icon.png',
        });
      } else if (res === 'denied') {
        setEnabled(false);
        localStorage.setItem(NOTIF_ENABLED_KEY, 'false');
      }
    } catch {
      setErrorMsg('Could not request notification permission in this browser.');
    }
  };

  const handleSave = () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem(NOTIF_ENABLED_KEY, String(enabled && permission === 'granted'));
      localStorage.setItem(NOTIF_TIME_KEY, time);
    }
    setSaved(true);
    window.setTimeout(() => {
      setSaved(false);
      onClose();
    }, 650);
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="md"
      title="Daily reminder"
      description="Browser alert when habits remain incomplete while Zenith is open."
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-secondary min-h-[44px]">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!isSupported || permission !== 'granted'}
            className="btn-primary min-h-[44px]"
          >
            {saved ? <Check className="h-4 w-4" aria-hidden="true" /> : null}
            <span>{saved ? 'Saved' : 'Save settings'}</span>
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {!isSupported ? (
          <div
            role="status"
            className="rounded-[8px] border border-destructive/30 bg-destructive-soft p-3.5 text-sm text-destructive"
          >
            Browser notifications are not supported in this environment.
          </div>
        ) : permission === 'denied' ? (
          <div
            role="status"
            className="space-y-2 rounded-[8px] border border-destructive/30 bg-destructive-soft p-3.5"
          >
            <div className="flex items-center gap-2 text-sm font-medium text-destructive">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Notifications are blocked</span>
            </div>
            <p className="text-xs leading-relaxed text-sub">
              Your browser blocked notifications for this site. Re-enable them in your browser site
              settings, then reopen this dialog.
            </p>
          </div>
        ) : permission === 'default' ? (
          <div className="space-y-3 rounded-[8px] border border-subtle bg-main/60 p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-main">
              <Bell className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <span>Permission required</span>
            </div>
            <p className="text-xs leading-relaxed text-sub">
              Allow browser notifications so Zenith can send a reminder at your chosen time if
              habits are still unchecked.
            </p>
            <button
              type="button"
              onClick={handleRequestPermission}
              className="btn-primary min-h-[44px] w-full"
            >
              Allow notifications
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4 rounded-[8px] border border-subtle bg-main/60 p-3.5">
              <div>
                <div className="text-sm font-medium text-main">Reminder status</div>
                <p className="text-xs text-sub">
                  Notify once per day if habits are still pending.
                </p>
              </div>
              <button
                type="button"
                aria-pressed={enabled}
                onClick={() => setEnabled((prev) => !prev)}
                className={`min-h-[44px] shrink-0 rounded-[8px] border px-4 text-xs font-medium transition-colors ${
                  enabled
                    ? 'border-positive bg-positive text-[var(--positive-fg)]'
                    : 'border-main bg-card text-sub hover:border-strong hover:text-main'
                }`}
              >
                {enabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            <div>
              <label
                htmlFor="reminder-time"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-sub"
              >
                <Clock className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>Reminder time (24-hour)</span>
              </label>
              <input
                id="reminder-time"
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="input-editorial font-mono tabular-nums"
              />
            </div>

            <p className="text-xs text-muted">
              Permission is granted. Alerts trigger while Zenith is open in your browser.
            </p>
          </div>
        )}

        {errorMsg ? (
          <p role="alert" className="text-xs font-medium text-destructive">
            {errorMsg}
          </p>
        ) : null}
      </div>
    </ModalShell>
  );
}
