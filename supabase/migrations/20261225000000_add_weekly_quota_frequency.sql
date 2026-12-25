-- ============================================================================
-- Migration: 20261225000000_add_weekly_quota_frequency.sql
-- Adds flexible 'weekly' frequency mode and validated weekly_target (1..7)
-- to public.habits while preserving all existing frequency modes.
-- ============================================================================

ALTER TABLE public.habits
    DROP CONSTRAINT IF EXISTS habits_frequency_check;

ALTER TABLE public.habits
    ADD CONSTRAINT habits_frequency_check
    CHECK (frequency IN ('daily', 'weekdays', 'weekends', 'custom', 'weekly'));

ALTER TABLE public.habits
    ADD COLUMN IF NOT EXISTS weekly_target INTEGER
    CHECK (weekly_target IS NULL OR (weekly_target BETWEEN 1 AND 7));

ALTER TABLE public.habits
    DROP CONSTRAINT IF EXISTS habits_weekly_target_required;

ALTER TABLE public.habits
    ADD CONSTRAINT habits_weekly_target_required
    CHECK (frequency <> 'weekly' OR weekly_target BETWEEN 1 AND 7);
