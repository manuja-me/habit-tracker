'use client';

import { useMemo, useState } from 'react';
import { Check, Copy, Download, PlusCircle, ShieldOff } from 'lucide-react';
import { Habit, HabitLog, HabitStats } from '../lib/types';
import { calculateHabitStats, formatHabitStreak, isDaySuccessful } from '../lib/utils/streaks';
import { formatDisplayDate, formatShortDate, getTodayDateString } from '../lib/utils/date';
import { calculateGamificationProfile, GamificationProfile } from '../lib/utils/gamification';
import { ModalShell } from './ui/ModalShell';
import { useLiveAnnouncer } from './ui/LiveAnnouncer';

interface ShareStreakModalProps {
  isOpen: boolean;
  onClose: () => void;
  habits: Habit[];
  logs: Record<string, HabitLog>;
  profile?: GamificationProfile;
  statsMap?: Record<string, HabitStats>;
}

export function ShareStreakModal(props: ShareStreakModalProps) {
  if (!props.isOpen) return null;
  return <ShareStreakModalDialog {...props} />;
}

function ShareStreakModalDialog({
  isOpen,
  onClose,
  habits,
  logs,
  profile: propProfile,
  statsMap,
}: ShareStreakModalProps) {
  const { announcePolite } = useLiveAnnouncer();
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const todayStr = getTodayDateString();

  const profile = useMemo(() => {
    return propProfile || calculateGamificationProfile(habits, logs, todayStr, statsMap);
  }, [propProfile, habits, logs, todayStr, statsMap]);

  const activeHabits = useMemo(() => habits.filter((h) => !h.archived), [habits]);
  const statsList = useMemo(
    () =>
      activeHabits.map((h) => ({
        habit: h,
        stats: statsMap?.[h.id] ?? calculateHabitStats(h, logs),
      })),
    [activeHabits, logs, statsMap]
  );

  const bestStreak = profile.stats.bestStreak;
  const activeStreak = profile.stats.activeStreak;
  const avg30DayRate = profile.stats.avg30DayRate;
  const completedToday = activeHabits.filter((h) => isDaySuccessful(h, todayStr, logs)).length;

  const handleCopyText = async () => {
    setErrorMsg(null);
    const lines = [
      `Zenith habit ledger (${formatDisplayDate(todayStr)})`,
      `Level ${profile.level} ${profile.tier.name} (${profile.totalXp.toLocaleString()} XP)`,
      `Discipline score: ${profile.discipline.totalScore}/1,000 (Grade ${profile.discipline.grade})`,
      `Active streak: ${activeStreak} ${activeStreak === 1 ? 'day' : 'days'} | Best streak: ${bestStreak} ${bestStreak === 1 ? 'day' : 'days'}`,
      `30-day rate: ${avg30DayRate}% | Today: ${completedToday}/${activeHabits.length} completed`,
    ];

    if (activeHabits.length > 0) {
      lines.push('');
      activeHabits.slice(0, 5).forEach((h) => {
        const s = statsList.find((x) => x.habit.id === h.id)?.stats;
        lines.push(
          `- ${h.title}: ${formatHabitStreak(h, s?.currentStreak || 0, 'short')} streak (${s?.completionRate30Days || 0}%)`
        );
      });
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      announcePolite('Summary copied to clipboard.');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg('Clipboard access is unavailable in this browser.');
    }
  };

  const handleDownloadImage = () => {
    setErrorMsg(null);
    setIsGenerating(true);

    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 680;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setErrorMsg('Canvas rendering is unavailable in this browser.');
        setIsGenerating(false);
        return;
      }

      // Warm archival paper card palette matching DESIGN.md light tokens.
      const bgMain = '#F5F2EB';
      const bgCard = '#FAF8F4';
      const borderMain = '#CFC7B8';
      const borderSubtle = '#E2DCD0';
      const textMain = '#1C1917';
      const textSub = '#4A453F';
      const textMuted = '#5A534A';
      const accent = '#A83B24';
      const positive = '#2A5C43';
      const destructive = '#9E2A2B';

      ctx.fillStyle = bgMain;
      ctx.fillRect(0, 0, 1200, 680);

      ctx.fillStyle = bgCard;
      ctx.fillRect(36, 36, 1128, 608);
      ctx.strokeStyle = borderMain;
      ctx.lineWidth = 2;
      ctx.strokeRect(36, 36, 1128, 608);

      // Header
      ctx.fillStyle = textMain;
      ctx.font = '600 32px Georgia, serif';
      ctx.fillText('Zenith', 72, 99);

      ctx.fillStyle = textSub;
      ctx.font = '500 16px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(formatDisplayDate(todayStr), 1128, 96);
      ctx.textAlign = 'left';

      ctx.strokeStyle = borderSubtle;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(72, 130);
      ctx.lineTo(1128, 130);
      ctx.stroke();

      // Summary metrics
      const metrics = [
        {
          label: 'Active streak',
          value: `${activeStreak} ${activeStreak === 1 ? 'day' : 'days'}`,
          sub: `Best ${bestStreak} ${bestStreak === 1 ? 'day' : 'days'}`,
          color: accent,
        },
        {
          label: '30-day rate',
          value: `${avg30DayRate}%`,
          sub: 'Consistency',
          color: positive,
        },
        {
          label: 'Today',
          value: `${completedToday}/${activeHabits.length}`,
          sub: 'Completed',
          color: textMain,
        },
        {
          label: 'Discipline',
          value: `${profile.discipline.totalScore}`,
          sub: `Grade ${profile.discipline.grade}`,
          color: textMain,
        },
      ];

      metrics.forEach((m, idx) => {
        const x = 72 + idx * 270;
        ctx.fillStyle = bgMain;
        ctx.fillRect(x, 158, 246, 110);
        ctx.strokeStyle = borderMain;
        ctx.lineWidth = 1;
        ctx.strokeRect(x, 158, 246, 110);

        ctx.fillStyle = textMuted;
        ctx.font = '500 14px sans-serif';
        ctx.fillText(m.label, x + 20, 188);

        ctx.fillStyle = m.color;
        ctx.font = '600 30px monospace';
        ctx.fillText(m.value, x + 20, 226);

        ctx.fillStyle = textSub;
        ctx.font = '400 13px sans-serif';
        ctx.fillText(m.sub, x + 20, 250);
      });

      // Habit rows
      ctx.fillStyle = textMuted;
      ctx.font = '500 14px sans-serif';
      ctx.fillText('Active habits', 72, 312);

      const shownHabits = activeHabits.slice(0, 5);
      if (shownHabits.length === 0) {
        ctx.fillStyle = textSub;
        ctx.font = '400 16px sans-serif';
        ctx.fillText('No active habits yet.', 72, 356);
      } else {
        shownHabits.forEach((h, idx) => {
          const y = 328 + idx * 50;
          const s = statsList.find((x) => x.habit.id === h.id)?.stats;

          ctx.strokeStyle = borderSubtle;
          ctx.beginPath();
          ctx.moveTo(72, y + 42);
          ctx.lineTo(1128, y + 42);
          ctx.stroke();

          const isQuit = h.nature === 'dont';
          const markerColor = h.nature === 'dont' ? destructive : accent;

          // Distinct shape marker: diamond with slash for Quit, circle with plus for Build.
          ctx.fillStyle = markerColor;
          ctx.beginPath();
          if (isQuit) {
            ctx.moveTo(79, y + 12);
            ctx.lineTo(86, y + 19);
            ctx.lineTo(79, y + 26);
            ctx.lineTo(72, y + 19);
            ctx.closePath();
          } else {
            ctx.arc(79, y + 19, 6.5, 0, Math.PI * 2);
          }
          ctx.fill();

          ctx.strokeStyle = bgCard;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          if (isQuit) {
            ctx.moveTo(76, y + 19);
            ctx.lineTo(82, y + 19);
          } else {
            ctx.moveTo(76, y + 19);
            ctx.lineTo(82, y + 19);
            ctx.moveTo(79, y + 16);
            ctx.lineTo(79, y + 22);
          }
          ctx.stroke();

          // Explicit text badge alongside shape marker (WCAG 1.4.1).
          ctx.fillStyle = isQuit ? 'rgba(158, 42, 43, 0.1)' : 'rgba(168, 59, 36, 0.1)';
          ctx.fillRect(94, y + 9, 48, 20);
          ctx.strokeStyle = markerColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(94, y + 9, 48, 20);

          ctx.fillStyle = markerColor;
          ctx.font = '600 12px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(isQuit ? 'Quit' : 'Build', 118, y + 23);
          ctx.textAlign = 'left';

          ctx.fillStyle = textMain;
          ctx.font = '500 18px sans-serif';
          ctx.fillText(h.title.slice(0, 38), 154, y + 25);

          ctx.fillStyle = textMuted;
          ctx.font = '400 14px sans-serif';
          ctx.fillText(h.category, 660, y + 25);

          ctx.fillStyle = positive;
          ctx.font = '500 16px monospace';
          ctx.textAlign = 'right';
          ctx.fillText(
            `${formatHabitStreak(h, s?.currentStreak || 0, 'short')} streak`,
            980,
            y + 25
          );

          ctx.fillStyle = textSub;
          ctx.fillText(`${s?.completionRate30Days || 0}%`, 1128, y + 25);
          ctx.textAlign = 'left';
        });
      }

      // Footer
      ctx.fillStyle = textMuted;
      ctx.font = '400 14px sans-serif';
      ctx.fillText(`Level ${profile.level} ${profile.tier.name}`, 72, 610);

      ctx.textAlign = 'right';
      ctx.font = '500 14px monospace';
      ctx.fillText(`${profile.totalXp.toLocaleString()} XP`, 1128, 610);
      ctx.textAlign = 'left';

      const link = document.createElement('a');
      link.download = `zenith-summary-${todayStr}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();

      setDownloaded(true);
      announcePolite('Summary PNG downloaded.');
      window.setTimeout(() => setDownloaded(false), 2000);
    } catch {
      setErrorMsg('Could not generate the PNG card in this browser.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title="Share summary"
      description="Copy your stats as plain text or download an archival paper PNG card."
      footer={
        <>
          <button type="button" onClick={handleCopyText} className="btn-secondary min-h-[44px]">
            {copied ? (
              <Check className="h-4 w-4 text-positive" aria-hidden="true" />
            ) : (
              <Copy className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{copied ? 'Copied' : 'Copy text'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadImage}
            disabled={isGenerating}
            className="btn-primary min-h-[44px]"
          >
            {downloaded ? (
              <Check className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              {isGenerating ? 'Generating...' : downloaded ? 'Downloaded' : 'Download PNG'}
            </span>
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-[8px] border border-main bg-main p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3 border-b border-subtle pb-3">
            <span className="font-serif text-lg font-semibold tracking-[-0.02em] leading-none text-main">
              Zenith
            </span>
            <div className="flex items-center gap-2.5 text-xs text-sub">
              <span className="font-mono tabular-nums">Level {profile.level}</span>
              <span className="text-muted" aria-hidden="true">
                |
              </span>
              <span className="font-mono tabular-nums">{formatShortDate(todayStr)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 py-4 sm:grid-cols-4">
            <div className="rounded-[8px] border border-subtle bg-card p-3">
              <div className="text-xs text-sub">Streak</div>
              <div className="mt-1 font-mono text-lg font-medium text-accent tabular-nums">
                {activeStreak}d
              </div>
              <div className="mt-0.5 text-[11px] text-muted tabular-nums">Best {bestStreak}d</div>
            </div>
            <div className="rounded-[8px] border border-subtle bg-card p-3">
              <div className="text-xs text-sub">30-day rate</div>
              <div className="mt-1 font-mono text-lg font-medium text-positive tabular-nums">
                {avg30DayRate}%
              </div>
              <div className="mt-0.5 text-[11px] text-muted">Adherence</div>
            </div>
            <div className="rounded-[8px] border border-subtle bg-card p-3">
              <div className="text-xs text-sub">Today</div>
              <div className="mt-1 font-mono text-lg font-medium text-main tabular-nums">
                {completedToday}/{activeHabits.length}
              </div>
              <div className="mt-0.5 text-[11px] text-muted">Completed</div>
            </div>
            <div className="rounded-[8px] border border-subtle bg-card p-3">
              <div className="text-xs text-sub">Discipline</div>
              <div className="mt-1 font-mono text-lg font-medium text-main tabular-nums">
                {profile.discipline.totalScore}
              </div>
              <div className="mt-0.5 text-[11px] text-muted">Grade {profile.discipline.grade}</div>
            </div>
          </div>

          {activeHabits.length > 0 ? (
            <ul className="divide-y divide-(--border-subtle) border-t border-subtle">
              {activeHabits.slice(0, 5).map((h) => {
                const s = statsList.find((x) => x.habit.id === h.id)?.stats;
                const isQuit = h.nature === 'dont';
                return (
                  <li key={h.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="flex min-w-0 items-center gap-2 text-main">
                      {isQuit ? (
                        <ShieldOff
                          className="h-3.5 w-3.5 shrink-0 text-destructive"
                          aria-hidden="true"
                        />
                      ) : (
                        <PlusCircle
                          className="h-3.5 w-3.5 shrink-0 text-accent"
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate">{h.title}</span>
                      <span
                        className={`shrink-0 rounded-[4px] border px-1.5 py-0.5 text-[10px] font-medium leading-none ${
                          isQuit
                            ? 'border-(--destructive)/40 bg-destructive-soft text-destructive'
                            : 'border-accent-soft bg-accent-soft text-accent'
                        }`}
                      >
                        {isQuit ? 'Quit' : 'Build'}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-xs text-positive tabular-nums">
                      {formatHabitStreak(h, s?.currentStreak || 0, 'short')} (
                      {s?.completionRate30Days || 0}%)
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="border-t border-subtle pt-3 text-sm text-sub">
              Add habits to populate your summary card.
            </p>
          )}
        </div>

        {errorMsg ? (
          <p role="alert" className="text-xs font-medium text-destructive">
            {errorMsg}
          </p>
        ) : null}
      </div>
    </ModalShell>
  );
}
