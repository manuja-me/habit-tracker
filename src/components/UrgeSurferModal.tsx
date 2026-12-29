'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { Play, Pause, ShieldCheck, ArrowRight, Check } from 'lucide-react';
import { Habit } from '../lib/types';
import { ModalShell } from './ui/ModalShell';
import { Progress } from './ui/progress';
import { useLiveAnnouncer } from './ui/LiveAnnouncer';

interface UrgeSurferModalProps {
  isOpen: boolean;
  onClose: () => void;
  habit: Habit;
  replacementHabit?: Habit | null;
  isReplacementCompleted?: boolean;
  onCompleteReplacement?: (replacementHabitId: string) => void;
}

type BreathPhase = 'inhale' | 'hold1' | 'exhale' | 'hold2';

const TOTAL_DURATION_SECONDS = 180;
const PHASES: BreathPhase[] = ['inhale', 'hold1', 'exhale', 'hold2'];

const PHASE_CONFIG: Record<
  BreathPhase,
  { label: string; desc: string; scaleClass: string; color: string }
> = {
  inhale: {
    label: 'Inhale',
    desc: 'Slow breath in through your nose',
    scaleClass: 'scale-105',
    color: 'var(--accent)',
  },
  hold1: {
    label: 'Hold',
    desc: 'Pause gently with lungs full',
    scaleClass: 'scale-105',
    color: 'var(--text-main)',
  },
  exhale: {
    label: 'Exhale',
    desc: 'Release steadily through your mouth',
    scaleClass: 'scale-95',
    color: 'var(--positive)',
  },
  hold2: {
    label: 'Rest',
    desc: 'Wait softly before the next breath',
    scaleClass: 'scale-95',
    color: 'var(--text-sub)',
  },
};

export function UrgeSurferModal({
  isOpen,
  onClose,
  habit,
  replacementHabit,
  isReplacementCompleted = false,
  onCompleteReplacement,
}: UrgeSurferModalProps) {
  const { announcePolite } = useLiveAnnouncer();
  const [remainingSeconds, setRemainingSeconds] = useState(TOTAL_DURATION_SECONDS);
  const [isActive, setIsActive] = useState(true);
  const [isCompleted, setIsCompleted] = useState(false);
  const [replacementDone, setReplacementDone] = useState(isReplacementCompleted);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const remainingRef = useRef(remainingSeconds);
  const targetEndTimeRef = useRef<number | null>(null);
  const prevPhaseRef = useRef<BreathPhase>('inhale');
  const prevCompletedRef = useRef<boolean>(false);

  useEffect(() => {
    remainingRef.current = remainingSeconds;
  }, [remainingSeconds]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setPrefersReducedMotion(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const handleFinish = useCallback(() => {
    setIsCompleted(true);
    setIsActive(false);
    targetEndTimeRef.current = null;
  }, []);

  // Anchor countdown end time only when running state starts or resumes
  useEffect(() => {
    if (!isOpen || !isActive || isCompleted) {
      targetEndTimeRef.current = null;
      return;
    }

    targetEndTimeRef.current = Date.now() + remainingRef.current * 1000;

    const tick = () => {
      if (!targetEndTimeRef.current) return;
      const left = Math.max(0, Math.ceil((targetEndTimeRef.current - Date.now()) / 1000));
      setRemainingSeconds(left);
      if (left <= 0) {
        handleFinish();
      }
    };

    const intervalId = setInterval(tick, 250);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isOpen, isActive, isCompleted, handleFinish]);

  const elapsedSeconds = TOTAL_DURATION_SECONDS - remainingSeconds;
  const cycleSecond = elapsedSeconds % 16;
  const phaseIndex = Math.min(3, Math.floor(cycleSecond / 4));
  const phaseSeconds = 4 - (cycleSecond % 4);
  const currentPhase = PHASES[phaseIndex];
  const phaseData = PHASE_CONFIG[currentPhase];

  // Announce breathing phase transitions without per-second timer chatter
  useEffect(() => {
    if (!isOpen || !isActive || isCompleted) {
      prevPhaseRef.current = currentPhase;
      return;
    }
    if (prevPhaseRef.current !== currentPhase) {
      prevPhaseRef.current = currentPhase;
      announcePolite(`${phaseData.label}. ${phaseData.desc}.`);
    }
  }, [
    isOpen,
    isActive,
    isCompleted,
    currentPhase,
    phaseData.label,
    phaseData.desc,
    announcePolite,
  ]);

  // Announce completion state once when the session finishes
  useEffect(() => {
    if (!isOpen) {
      prevCompletedRef.current = false;
      return;
    }
    if (isCompleted && !prevCompletedRef.current) {
      prevCompletedRef.current = true;
      announcePolite('Urge passed. Breathing session complete.');
    }
  }, [isOpen, isCompleted, announcePolite]);

  const handleToggleActive = () => {
    const nextActive = !isActive;
    setIsActive(nextActive);
    announcePolite(
      nextActive
        ? `Resumed. ${phaseData.label}. ${phaseData.desc}.`
        : 'Paused. Resume when you are ready.'
    );
  };

  const handleCompleteReplacementClick = () => {
    if (replacementHabit && onCompleteReplacement) {
      onCompleteReplacement(replacementHabit.id);
      setReplacementDone(true);
    }
  };

  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  const timeFormatted = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title={`Urge surfer: ${habit.title}`}
      description="Three-minute box breathing to let the urge rise and pass."
      maxWidth="md"
      focusTransitionKey={isCompleted}
    >
      {!isCompleted ? (
        <div className="flex flex-col items-center text-center space-y-5 py-1">
          <h3 tabIndex={-1} data-modal-focus-target="" className="sr-only">
            Box breathing session
          </h3>
          <p className="text-sm text-sub max-w-sm leading-relaxed">
            Cravings rise and fade like waves. Stay with the breath for three minutes without
            fighting it or acting on it.
          </p>

          {/* Calm Breathing Guide */}
          <div className="flex flex-col items-center justify-center py-2">
            <div
              className={`w-40 h-40 rounded-full border-2 flex flex-col items-center justify-center bg-subtle/40 ${
                prefersReducedMotion || !isActive
                  ? ''
                  : `transition-transform duration-700 ease-in-out ${phaseData.scaleClass}`
              }`}
              style={{ borderColor: phaseData.color }}
            >
              <span className="font-serif text-2xl font-medium" style={{ color: phaseData.color }}>
                {phaseData.label}
              </span>
              <span className="mt-1 font-mono text-xl font-semibold tabular-nums text-main">
                {phaseSeconds}s
              </span>
            </div>

            <p className="mt-4 text-sm font-medium text-main min-h-[1.25rem]">
              {isActive ? phaseData.desc : 'Paused. Resume when you are ready.'}
            </p>
          </div>

          {/* Remaining Timer & Progress */}
          <div className="w-full max-w-xs space-y-2">
            <div className="flex items-center justify-between text-xs text-sub">
              <span>Time remaining</span>
              <span className="font-mono text-sm font-semibold tabular-nums text-main">
                {timeFormatted}
              </span>
            </div>
            <Progress
              value={elapsedSeconds}
              max={TOTAL_DURATION_SECONDS}
              size="sm"
              label="Breathing session progress"
              indicatorColor="var(--accent)"
            />
          </div>

          {/* Controls */}
          <div className="flex items-center gap-3 w-full pt-2">
            <button
              type="button"
              onClick={handleToggleActive}
              className="btn-secondary flex-1 min-h-[44px]"
            >
              {isActive ? (
                <>
                  <Pause className="w-4 h-4" aria-hidden="true" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" aria-hidden="true" />
                  <span>Resume</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleFinish}
              className="btn-primary flex-1 min-h-[44px]"
            >
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              <span>Wave crested</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center text-center space-y-5 py-2">
          <div className="w-12 h-12 rounded-full bg-positive-soft text-positive flex items-center justify-center">
            <ShieldCheck className="w-6 h-6" aria-hidden="true" />
          </div>

          <div className="space-y-1.5">
            <h3
              tabIndex={-1}
              data-modal-focus-target=""
              className="font-serif text-xl font-medium text-main focus:outline-none"
            >
              Urge passed
            </h3>
            <p className="text-sm text-sub max-w-sm leading-relaxed">
              You noticed the craving and waited it out without acting on it. Each pause makes the
              next one easier.
            </p>
          </div>

          {replacementHabit && (
            <div className="w-full rounded-[8px] border border-main bg-subtle/35 p-4 text-left space-y-3">
              <div className="space-y-1">
                <p className="text-xs font-medium text-sub">Linked replacement habit</p>
                <p className="text-sm text-main">
                  Redirect this moment by completing your replacement routine.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-subtle bg-card p-3">
                <div className="min-w-0 flex-1">
                  <span className="text-sm font-medium text-main block truncate">
                    {replacementHabit.title}
                  </span>
                  {replacementHabit.description && (
                    <span className="text-xs text-sub block truncate mt-0.5">
                      {replacementHabit.description}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleCompleteReplacementClick}
                  disabled={replacementDone}
                  className={
                    replacementDone
                      ? 'inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-[8px] bg-positive-soft text-positive text-xs font-medium'
                      : 'btn-primary min-h-[40px] px-3 text-xs'
                  }
                >
                  {replacementDone ? (
                    <>
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Completed</span>
                    </>
                  ) : (
                    <>
                      <span>Mark done</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          <button type="button" onClick={onClose} className="btn-secondary w-full min-h-[44px]">
            Return to habits
          </button>
        </div>
      )}
    </ModalShell>
  );
}
