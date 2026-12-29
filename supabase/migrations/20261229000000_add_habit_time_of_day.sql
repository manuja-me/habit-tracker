-- ============================================================================
-- Migration: 20261229000000_add_habit_time_of_day.sql
-- Adds validated time_of_day routine section column to public.habits with
-- default 'anytime' so existing habits migrate cleanly without data loss.
-- ============================================================================

ALTER TABLE public.habits
    ADD COLUMN IF NOT EXISTS time_of_day TEXT NOT NULL DEFAULT 'anytime';

ALTER TABLE public.habits
    DROP CONSTRAINT IF EXISTS habits_time_of_day_check;

ALTER TABLE public.habits
    ADD CONSTRAINT habits_time_of_day_check
    CHECK (time_of_day IN ('morning', 'afternoon', 'evening', 'anytime'));
