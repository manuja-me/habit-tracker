'use client';

import React, { useState, useSyncExternalStore } from 'react';
import {
  Habit,
  HabitCategory,
  HabitFrequency,
  HabitNature,
  HabitTimeOfDay,
  HabitType,
} from '../lib/types';
import { AVAILABLE_ICONS } from '../lib/utils/icons';
import { DEFAULT_HABIT_COLOR, HABIT_CATEGORIES } from '../lib/utils/categories';
import { getTimedUnitKind, isTimedHabit } from '../lib/utils/session-timer';
import { HABIT_TIME_OF_DAY_OPTIONS, normalizeHabitTimeOfDay } from '../lib/utils/time-of-day';
import {
  Archive,
  ChevronRight,
  Minus,
  Plus,
  PlusCircle,
  ShieldAlert,
  ShieldOff,
  Timer,
} from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { Select } from './ui/Select';

export type WeaningProtocolType = 'exponential' | 'linear' | 'rapid' | 'none';

export interface HabitFormData {
  nature?: HabitNature;
  weaning?: {
    enabled: boolean;
    protocol: WeaningProtocolType;
  };
  replacement_habit_id?: string;
  title: string;
  description: string;
  category: HabitCategory;
  time_of_day?: HabitTimeOfDay;
  color: string;
  icon: string;
  type: HabitType;
  target_value: number;
  target_unit?: string;
  frequency: HabitFrequency;
  custom_days?: number[];
  weekly_target?: number;
}

export interface HabitModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (habitData: HabitFormData) => void;
  onArchive?: (habitId: string) => void;
  editingHabit?: Habit | null;
  initialNature?: HabitNature;
  availableHabits?: Habit[];
}

const DAYS_OF_WEEK = [
  { day: 1, short: 'M', label: 'Monday' },
  { day: 2, short: 'T', label: 'Tuesday' },
  { day: 3, short: 'W', label: 'Wednesday' },
  { day: 4, short: 'T', label: 'Thursday' },
  { day: 5, short: 'F', label: 'Friday' },
  { day: 6, short: 'S', label: 'Saturday' },
  { day: 0, short: 'S', label: 'Sunday' },
];

const WEEKLY_TARGETS = [1, 2, 3, 4, 5, 6, 7] as const;

const WEANING_PROTOCOLS: { id: WeaningProtocolType; title: string; desc: string }[] = [
  { id: 'exponential', title: 'Exponential', desc: '1d, 2d, 4d, 7d, 14d, 21d, 30d' },
  { id: 'linear', title: 'Linear step', desc: '1d, 2d, 3d, 4d, 5d, 6d...' },
  { id: 'rapid', title: 'Rapid fading', desc: '2d, 5d, 10d, 20d, 30d' },
  { id: 'none', title: 'Strict', desc: 'Clean every day, no tapering' },
];

const FORM_ID = 'habit-modal-form';
const SM_VIEWPORT_QUERY = '(min-width: 640px)';

function subscribeSmViewport(callback: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mql = window.matchMedia(SM_VIEWPORT_QUERY);
  mql.addEventListener('change', callback);
  return () => mql.removeEventListener('change', callback);
}

function getSmViewportSnapshot() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(SM_VIEWPORT_QUERY).matches;
}

function getSmViewportServerSnapshot() {
  return false;
}

export function shouldExpandHabitDetails(editingHabit?: Habit | null): boolean {
  if (!editingHabit) return false;
  const defaultNat = editingHabit.nature || 'do';
  const defaultCategory: HabitCategory = defaultNat === 'dont' ? 'health' : 'productivity';
  const defaultIcon = defaultNat === 'dont' ? 'ShieldOff' : 'Flame';
  return Boolean(
    editingHabit.description?.trim() ||
    editingHabit.type === 'number' ||
    editingHabit.category !== defaultCategory ||
    (editingHabit.time_of_day && editingHabit.time_of_day !== 'anytime') ||
    (editingHabit.icon && editingHabit.icon !== defaultIcon) ||
    (defaultNat === 'dont' && editingHabit.replacement_habit_id)
  );
}

export function HabitModal(props: HabitModalProps) {
  if (!props.isOpen) return null;
  const mountKey = props.editingHabit?.id || `new-${props.initialNature || 'do'}`;
  return <HabitModalDialog key={mountKey} {...props} />;
}

function HabitModalDialog({
  isOpen,
  onClose,
  onSave,
  onArchive,
  editingHabit,
  initialNature = 'do',
  availableHabits = [],
}: HabitModalProps) {
  const defaultNat = editingHabit?.nature || initialNature || 'do';
  const [nature, setNature] = useState<HabitNature>(defaultNat);
  const [weaningProtocol, setWeaningProtocol] = useState<WeaningProtocolType>(() => {
    if (editingHabit?.weaning && !editingHabit.weaning.enabled) return 'none';
    if (editingHabit?.weaning?.enabled && editingHabit.weaning.protocol !== 'custom') {
      return editingHabit.weaning.protocol as WeaningProtocolType;
    }
    return 'exponential';
  });
  const [replacementHabitId, setReplacementHabitId] = useState<string>(
    editingHabit?.replacement_habit_id || ''
  );
  const [title, setTitle] = useState(editingHabit?.title || '');
  const [description, setDescription] = useState(editingHabit?.description || '');
  const [category, setCategory] = useState<HabitCategory>(
    editingHabit?.category || (defaultNat === 'dont' ? 'health' : 'productivity')
  );
  const [timeOfDay, setTimeOfDay] = useState<HabitTimeOfDay>(
    normalizeHabitTimeOfDay(editingHabit?.time_of_day)
  );
  const color = editingHabit?.color?.trim() || DEFAULT_HABIT_COLOR;
  const [icon, setIcon] = useState(
    editingHabit?.icon || (defaultNat === 'dont' ? 'ShieldOff' : 'Flame')
  );
  const [type, setType] = useState<HabitType>(editingHabit?.type || 'boolean');
  const [targetValue, setTargetValue] = useState<string>(String(editingHabit?.target_value ?? 1));
  const [targetUnit, setTargetUnit] = useState(editingHabit?.target_unit || '');
  const [lastNonTimeUnit, setLastNonTimeUnit] = useState<string>(() =>
    getTimedUnitKind(editingHabit?.target_unit) ? '' : editingHabit?.target_unit || ''
  );
  const [frequency, setFrequency] = useState<HabitFrequency>(
    defaultNat === 'dont' && editingHabit?.frequency === 'weekly'
      ? 'daily'
      : editingHabit?.frequency || 'daily'
  );
  const [customDays, setCustomDays] = useState<number[]>(
    editingHabit?.custom_days || [1, 2, 3, 4, 5]
  );
  const [weeklyTarget, setWeeklyTarget] = useState<number>(
    editingHabit?.weekly_target &&
      Number.isInteger(editingHabit.weekly_target) &&
      editingHabit.weekly_target >= 1 &&
      editingHabit.weekly_target <= 7
      ? editingHabit.weekly_target
      : 3
  );

  const [titleError, setTitleError] = useState<string | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [customDaysError, setCustomDaysError] = useState<string | null>(null);
  const [isDetailsExpanded, setIsDetailsExpanded] = useState<boolean>(() =>
    shouldExpandHabitDetails(editingHabit)
  );
  const isSmViewport = useSyncExternalStore(
    subscribeSmViewport,
    getSmViewportSnapshot,
    getSmViewportServerSnapshot
  );

  const handleSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    let hasError = false;

    if (!title.trim()) {
      setTitleError('Enter a name for this habit.');
      hasError = true;
    } else {
      setTitleError(null);
    }

    const parsedTarget = Number(targetValue);
    if (type === 'number' && (!Number.isFinite(parsedTarget) || parsedTarget < 1)) {
      setTargetError('Enter a target of 1 or more.');
      setIsDetailsExpanded(true);
      hasError = true;
    } else {
      setTargetError(null);
    }

    if (frequency === 'custom' && customDays.length === 0) {
      setCustomDaysError('Select at least one day of the week.');
      hasError = true;
    } else {
      setCustomDaysError(null);
    }

    if (hasError) return;

    const effectiveFrequency: HabitFrequency =
      nature === 'dont' && frequency === 'weekly' ? 'daily' : frequency;

    onSave({
      nature,
      weaning:
        nature === 'dont'
          ? {
              enabled: weaningProtocol !== 'none',
              protocol: weaningProtocol,
            }
          : undefined,
      replacement_habit_id:
        nature === 'dont' && replacementHabitId ? replacementHabitId : undefined,
      title: title.trim(),
      description: description.trim(),
      category,
      time_of_day: timeOfDay,
      color,
      icon,
      type,
      target_value: type === 'number' ? parsedTarget : 1,
      target_unit: type === 'number' ? targetUnit.trim() : undefined,
      frequency: effectiveFrequency,
      custom_days: effectiveFrequency === 'custom' ? customDays : undefined,
      weekly_target: effectiveFrequency === 'weekly' ? weeklyTarget : undefined,
    });
    onClose();
  };

  const toggleCustomDay = (day: number) => {
    setCustomDays((prev) => {
      const next = prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day];
      if (next.length > 0) setCustomDaysError(null);
      return next;
    });
  };

  const replacementOptions = availableHabits.filter(
    (h) => h.nature !== 'dont' && h.id !== editingHabit?.id && !h.archived
  );

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title={editingHabit ? 'Edit habit' : 'New habit'}
      description={
        nature === 'do'
          ? 'Define a positive routine to check off on your schedule.'
          : 'Track an unwanted habit with optional tapering and a replacement.'
      }
      footer={
        editingHabit && !editingHabit.archived && onArchive ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onArchive(editingHabit.id);
                onClose();
              }}
              className="btn-ghost min-h-[44px] border border-control text-sub hover:border-strong hover:bg-subtle hover:text-main"
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Archive</span>
            </button>
            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} className="btn-secondary min-h-[44px]">
                Cancel
              </button>
              <button type="submit" form={FORM_ID} className="btn-primary min-h-[44px]">
                Save changes
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary min-h-[44px] flex-1 sm:flex-none"
            >
              Cancel
            </button>
            <button
              type="submit"
              form={FORM_ID}
              className="btn-primary min-h-[44px] flex-1 sm:flex-none"
            >
              {editingHabit ? 'Save changes' : 'Create habit'}
            </button>
          </>
        )
      }
    >
      <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="space-y-5">
        {/* Routine nature */}
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-sub">Routine type</legend>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              aria-pressed={nature === 'do'}
              onClick={() => {
                setNature('do');
                if (icon === 'ShieldOff') setIcon('Flame');
              }}
              className={`min-h-[60px] rounded-[8px] border p-3 text-left transition-colors ${
                nature === 'do'
                  ? 'border-accent bg-accent-soft text-main'
                  : 'border-control bg-input text-sub hover:border-strong hover:text-main'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-medium text-main">
                <PlusCircle
                  className={`h-4 w-4 ${nature === 'do' ? 'text-accent' : 'text-muted'}`}
                  aria-hidden="true"
                />
                <span>Build</span>
              </div>
              <p className="mt-1 text-xs leading-snug text-sub">
                Positive habit to perform and log.
              </p>
            </button>

            <button
              type="button"
              aria-pressed={nature === 'dont'}
              onClick={() => {
                setNature('dont');
                setIcon('ShieldOff');
                if (frequency === 'weekly') {
                  setFrequency('daily');
                }
              }}
              className={`min-h-[60px] rounded-[8px] border p-3 text-left transition-colors ${
                nature === 'dont'
                  ? 'border-destructive bg-destructive-soft text-main'
                  : 'border-control bg-input text-sub hover:border-strong hover:text-main'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-medium text-main">
                <ShieldOff
                  className={`h-4 w-4 ${nature === 'dont' ? 'text-destructive' : 'text-muted'}`}
                  aria-hidden="true"
                />
                <span>Quit</span>
              </div>
              <p className="mt-1 text-xs leading-snug text-sub">
                Marked clean unless you log a slip.
              </p>
            </button>
          </div>
        </fieldset>

        {/* Name */}
        <div className="border-t border-subtle pt-4">
          <label htmlFor="habit-title" className="mb-1.5 block text-xs font-medium text-sub">
            {nature === 'do' ? 'Habit name' : 'Habit to quit'}
            <span className="ml-1 text-destructive" aria-hidden="true">
              *
            </span>
          </label>
          <input
            id="habit-title"
            type="text"
            required
            value={title}
            aria-invalid={Boolean(titleError)}
            aria-describedby={titleError ? 'habit-title-error' : undefined}
            onChange={(e) => {
              setTitle(e.target.value);
              if (titleError && e.target.value.trim()) setTitleError(null);
            }}
            placeholder={
              nature === 'do' ? 'Read 20 pages, morning walk' : 'Late-night phone, sugary drinks'
            }
            className="input-editorial"
          />
          {titleError ? (
            <p
              id="habit-title-error"
              role="alert"
              className="mt-1.5 text-xs font-medium text-destructive"
            >
              {titleError}
            </p>
          ) : null}
        </div>

        {/* Quit habit tapering */}
        {nature === 'dont' ? (
          <div className="border-t border-subtle pt-4">
            <fieldset className="space-y-2">
              <legend className="flex items-center gap-1.5 text-xs font-medium text-sub">
                <ShieldAlert className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                <span>Weaning schedule</span>
              </legend>
              <p className="text-xs leading-relaxed text-muted">
                Gradually widen clean intervals between slips instead of stopping abruptly.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {WEANING_PROTOCOLS.map((protocol) => {
                  const isSelected = weaningProtocol === protocol.id;
                  return (
                    <button
                      type="button"
                      key={protocol.id}
                      aria-pressed={isSelected}
                      onClick={() => setWeaningProtocol(protocol.id)}
                      className={`min-h-[52px] rounded-[8px] border px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-destructive bg-destructive-soft text-main'
                          : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                      }`}
                    >
                      <div className="text-xs font-medium text-main">{protocol.title}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-sub tabular-nums">
                        {protocol.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          </div>
        ) : null}

        {/* Frequency */}
        <div className="space-y-3 border-t border-subtle pt-4">
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-sub">Frequency</legend>
            <div
              className={`grid gap-2 ${nature === 'do' ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}
            >
              {(nature === 'do'
                ? ([
                    { id: 'daily', label: 'Daily' },
                    { id: 'weekdays', label: 'Weekdays' },
                    { id: 'weekly', label: 'Weekly' },
                    { id: 'custom', label: 'Custom' },
                  ] as const)
                : ([
                    { id: 'daily', label: 'Daily' },
                    { id: 'weekdays', label: 'Weekdays' },
                    { id: 'custom', label: 'Custom' },
                  ] as const)
              ).map((freq) => {
                const isSelected = frequency === freq.id;
                return (
                  <button
                    type="button"
                    key={freq.id}
                    aria-pressed={isSelected}
                    onClick={() => {
                      setFrequency(freq.id);
                      if (freq.id !== 'custom') setCustomDaysError(null);
                    }}
                    className={`min-h-[44px] rounded-[8px] border px-2 text-xs font-medium transition-colors ${
                      isSelected
                        ? 'border-accent bg-accent-soft text-main'
                        : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                    }`}
                  >
                    {freq.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {nature === 'do' && frequency === 'weekly' ? (
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-sub">
                Weekly target ({weeklyTarget} {weeklyTarget === 1 ? 'day' : 'days'} per week)
              </legend>
              <p className="text-xs text-muted">
                Complete on any {weeklyTarget} {weeklyTarget === 1 ? 'day' : 'days'} from Monday to
                Sunday to keep your weekly streak.
              </p>
              <div className="grid grid-cols-7 gap-1.5">
                {WEEKLY_TARGETS.map((count) => {
                  const isSelected = weeklyTarget === count;
                  return (
                    <button
                      type="button"
                      key={count}
                      aria-label={`${count} ${count === 1 ? 'time' : 'times'} per week`}
                      aria-pressed={isSelected}
                      onClick={() => setWeeklyTarget(count)}
                      className={`flex min-h-[44px] items-center justify-center rounded-[8px] border font-mono text-xs font-medium tabular-nums transition-colors ${
                        isSelected
                          ? 'border-accent bg-accent text-(--accent-fg)'
                          : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                      }`}
                    >
                      {count}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}

          {frequency === 'custom' ? (
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-sub">Scheduled days</legend>
              <div className="grid grid-cols-7 gap-1.5">
                {DAYS_OF_WEEK.map((item) => {
                  const isSelected = customDays.includes(item.day);
                  return (
                    <button
                      type="button"
                      key={item.day}
                      aria-label={item.label}
                      aria-pressed={isSelected}
                      onClick={() => toggleCustomDay(item.day)}
                      className={`flex min-h-[44px] items-center justify-center rounded-[8px] border font-mono text-xs font-medium transition-colors ${
                        isSelected
                          ? 'border-accent bg-accent text-(--accent-fg)'
                          : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                      }`}
                    >
                      {item.short}
                    </button>
                  );
                })}
              </div>
              {customDaysError ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {customDaysError}
                </p>
              ) : null}
            </fieldset>
          ) : null}
        </div>

        {/* Progressive disclosure: Customize details */}
        <div className="border-t border-subtle pt-4">
          <button
            type="button"
            aria-expanded={isDetailsExpanded}
            aria-controls="habit-customize-details"
            onClick={() => setIsDetailsExpanded((prev) => !prev)}
            className="flex w-full min-h-[44px] items-center justify-between gap-3 rounded-[12px] border border-control bg-input px-4 py-3 text-left transition-colors hover:border-strong hover:bg-subtle/60"
          >
            <div className="min-w-0">
              <span className="block text-sm font-medium text-main">Customize details</span>
              <span className="mt-0.5 block text-xs text-sub">
                {isSmViewport
                  ? 'Notes, category, time of day, count target, symbol'
                  : 'Notes, category, time of day, count target'}
              </span>
            </div>
            <ChevronRight
              className={`h-4 w-4 shrink-0 text-sub transition-transform duration-150 ${
                isDetailsExpanded ? 'rotate-90' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {isDetailsExpanded ? (
            <div id="habit-customize-details" className="mt-4 space-y-5">
              {/* Notes */}
              <div>
                <label
                  htmlFor="habit-description"
                  className="mb-1.5 block text-xs font-medium text-sub"
                >
                  Notes (optional)
                </label>
                <textarea
                  id="habit-description"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Context, cues, or why this matters"
                  className="input-editorial resize-y py-2.5"
                />
              </div>

              {/* Replacement habit (Quit only) */}
              {nature === 'dont' ? (
                <div className="border-t border-subtle pt-4">
                  <label
                    id="habit-replacement-label"
                    htmlFor="habit-replacement"
                    className="mb-1.5 block text-xs font-medium text-sub"
                  >
                    Replacement habit (optional)
                  </label>
                  <p className="mb-2 text-xs text-muted">
                    Pair a build habit to practice when cravings appear.
                  </p>
                  <Select
                    id="habit-replacement"
                    aria-labelledby="habit-replacement-label"
                    value={replacementHabitId}
                    onChange={setReplacementHabitId}
                    options={[
                      { value: '', label: 'None' },
                      ...replacementOptions.map((h) => ({
                        value: h.id,
                        label: `${h.title} (${h.category})`,
                      })),
                    ]}
                  />
                </div>
              ) : null}

              {/* Category */}
              <fieldset className="space-y-2 border-t border-subtle pt-4">
                <legend className="text-xs font-medium text-sub">Category</legend>
                <div className="flex flex-wrap gap-2">
                  {HABIT_CATEGORIES.map((cat) => {
                    const isSelected = category === cat.id;
                    return (
                      <button
                        type="button"
                        key={cat.id}
                        aria-pressed={isSelected}
                        onClick={() => setCategory(cat.id)}
                        className={`min-h-[44px] rounded-[8px] border px-3.5 text-xs font-medium transition-colors sm:min-h-[38px] ${
                          isSelected
                            ? 'border-accent bg-accent text-(--accent-fg)'
                            : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                        }`}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {/* Time of day */}
              <fieldset className="space-y-2 border-t border-subtle pt-4">
                <legend className="text-xs font-medium text-sub">Time of day</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {HABIT_TIME_OF_DAY_OPTIONS.map((option) => {
                    const isSelected = timeOfDay === option.id;
                    return (
                      <button
                        type="button"
                        key={option.id}
                        aria-pressed={isSelected}
                        onClick={() => setTimeOfDay(option.id)}
                        className={`min-h-[44px] rounded-[8px] border px-3 text-xs font-medium transition-colors ${
                          isSelected
                            ? 'border-accent bg-accent-soft text-main'
                            : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {/* Tracking type */}
              <div className="space-y-3 border-t border-subtle pt-4">
                <fieldset className="space-y-2">
                  <legend className="text-xs font-medium text-sub">Tracking type</legend>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-pressed={type === 'boolean'}
                      onClick={() => {
                        setType('boolean');
                        setTargetError(null);
                      }}
                      className={`min-h-[44px] rounded-[8px] border px-3 text-xs font-medium transition-colors ${
                        type === 'boolean'
                          ? 'border-accent bg-accent-soft text-main'
                          : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                      }`}
                    >
                      Yes / No
                    </button>
                    <button
                      type="button"
                      aria-pressed={type === 'number'}
                      onClick={() => setType('number')}
                      className={`min-h-[44px] rounded-[8px] border px-3 text-xs font-medium transition-colors ${
                        type === 'number'
                          ? 'border-accent bg-accent-soft text-main'
                          : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                      }`}
                    >
                      Count
                    </button>
                  </div>
                </fieldset>

                {type === 'number' ? (
                  <div className="grid grid-cols-1 gap-3 rounded-[8px] border border-subtle bg-main/60 p-3.5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="habit-target-value"
                        className="mb-1.5 block text-xs font-medium text-sub"
                      >
                        {nature === 'dont' ? 'Daily limit' : 'Target value'}
                      </label>
                      {(() => {
                        const parsedTarget = Number(targetValue);
                        const canDecrement = Number.isFinite(parsedTarget) && parsedTarget > 1;
                        const stepTarget = (delta: number) => {
                          const base = Number.isFinite(parsedTarget) ? parsedTarget : 1;
                          const next = Math.max(1, Math.round((base + delta) * 1000) / 1000);
                          setTargetValue(String(next));
                          if (targetError) setTargetError(null);
                        };
                        return (
                          <div className="flex items-stretch gap-1.5">
                            <button
                              type="button"
                              disabled={!canDecrement}
                              onClick={() => stepTarget(-1)}
                              aria-label={`Decrease ${nature === 'dont' ? 'daily limit' : 'target value'} by 1`}
                              className="flex min-h-[44px] w-11 shrink-0 items-center justify-center rounded-[8px] border border-control bg-input text-sub hover:border-strong hover:bg-subtle hover:text-main disabled:opacity-45 transition-colors touch-manipulation"
                            >
                              <Minus className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <input
                              id="habit-target-value"
                              type="number"
                              inputMode="decimal"
                              min={1}
                              step="any"
                              required
                              value={targetValue}
                              aria-invalid={Boolean(targetError)}
                              aria-describedby={targetError ? 'habit-target-error' : undefined}
                              onChange={(e) => {
                                setTargetValue(e.target.value);
                                const n = Number(e.target.value);
                                if (targetError && Number.isFinite(n) && n >= 1)
                                  setTargetError(null);
                              }}
                              className="input-editorial min-w-0 flex-1 text-center font-mono tabular-nums"
                            />
                            <button
                              type="button"
                              onClick={() => stepTarget(1)}
                              aria-label={`Increase ${nature === 'dont' ? 'daily limit' : 'target value'} by 1`}
                              className="flex min-h-[44px] w-11 shrink-0 items-center justify-center rounded-[8px] border border-control bg-input text-sub hover:border-strong hover:bg-subtle hover:text-main disabled:opacity-45 transition-colors touch-manipulation"
                            >
                              <Plus className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        );
                      })()}
                      {targetError ? (
                        <p
                          id="habit-target-error"
                          role="alert"
                          className="mt-1.5 text-xs font-medium text-destructive"
                        >
                          {targetError}
                        </p>
                      ) : null}
                    </div>
                    <div>
                      <label
                        htmlFor="habit-target-unit"
                        className="mb-1.5 block text-xs font-medium text-sub"
                      >
                        Unit (optional)
                      </label>
                      <input
                        id="habit-target-unit"
                        type="text"
                        value={targetUnit}
                        onChange={(e) => {
                          const nextUnit = e.target.value;
                          setTargetUnit(nextUnit);
                          if (!getTimedUnitKind(nextUnit)) {
                            setLastNonTimeUnit(nextUnit);
                          }
                        }}
                        placeholder={
                          nature === 'dont' ? 'min, cups, drinks' : 'min, hr, pages, reps'
                        }
                        className="input-editorial"
                      />
                    </div>

                    {/* Optional Inline Session Timer Toggle */}
                    {(() => {
                      const timerUnitKind = getTimedUnitKind(targetUnit);
                      const isTimerEnabled = isTimedHabit({
                        type: 'number',
                        target_unit: targetUnit,
                      });
                      return (
                        <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-3">
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <Timer
                              className={`mt-0.5 h-4 w-4 shrink-0 ${
                                isTimerEnabled ? 'text-accent' : 'text-muted'
                              }`}
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-main">
                                Inline session timer
                              </div>
                              <p className="text-xs text-sub">
                                {isTimerEnabled
                                  ? 'Enabled automatically for minute and hour units.'
                                  : 'Enable to time sessions directly from today’s row.'}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {isTimerEnabled && (
                              <div
                                role="group"
                                aria-label="Timer unit"
                                className="inline-flex items-center rounded-[8px] border border-control bg-input p-0.5"
                              >
                                {(['min', 'hr'] as const).map((unitOption) => {
                                  const active =
                                    (unitOption === 'min' && timerUnitKind === 'minutes') ||
                                    (unitOption === 'hr' && timerUnitKind === 'hours');
                                  return (
                                    <button
                                      key={unitOption}
                                      type="button"
                                      aria-pressed={active}
                                      onClick={() => setTargetUnit(unitOption)}
                                      className={`min-h-[36px] min-w-[40px] rounded-[6px] px-2 font-mono text-xs font-medium transition-colors ${
                                        active
                                          ? 'bg-accent-soft text-accent'
                                          : 'text-sub hover:text-main'
                                      }`}
                                    >
                                      {unitOption}
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            <button
                              type="button"
                              role="switch"
                              aria-checked={isTimerEnabled}
                              aria-label="Inline session timer"
                              onClick={() => {
                                if (isTimerEnabled) {
                                  setTargetUnit(lastNonTimeUnit);
                                } else {
                                  setTargetUnit('min');
                                }
                              }}
                              className={`min-h-[44px] rounded-[8px] border px-3 text-xs font-medium transition-colors touch-manipulation ${
                                isTimerEnabled
                                  ? 'border-accent bg-accent-soft text-accent'
                                  : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                              }`}
                            >
                              {isTimerEnabled ? 'On' : 'Off'}
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ) : null}
              </div>

              {/* Symbol (sm and wider viewports only, matching MinimalHabitItem icon visibility) */}
              {isSmViewport ? (
                <fieldset className="space-y-2 border-t border-subtle pt-4">
                  <legend className="w-full text-xs font-medium text-sub">
                    <span className="flex w-full items-baseline justify-between gap-2">
                      <span>Symbol</span>
                      <span
                        className="font-mono text-[11px] font-normal text-muted"
                        aria-hidden="true"
                      >
                        {icon}
                      </span>
                    </span>
                  </legend>
                  <div className="grid grid-cols-10 gap-1.5 p-0.5">
                    {Object.keys(AVAILABLE_ICONS).map((iconName) => {
                      const IconComp = AVAILABLE_ICONS[iconName];
                      const isSelected = icon === iconName;
                      const selectedClasses =
                        nature === 'dont'
                          ? 'border-destructive bg-destructive-soft text-destructive'
                          : 'border-accent bg-accent-soft text-accent';
                      return (
                        <button
                          type="button"
                          key={iconName}
                          aria-label={iconName}
                          aria-pressed={isSelected}
                          title={iconName}
                          onClick={() => setIcon(iconName)}
                          className={`flex h-9 w-full min-h-[36px] min-w-[36px] items-center justify-center rounded-[8px] border transition-colors ${
                            isSelected
                              ? selectedClasses
                              : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                          }`}
                        >
                          <IconComp className="h-4 w-4" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              ) : null}
            </div>
          ) : null}
        </div>
      </form>
    </ModalShell>
  );
}
