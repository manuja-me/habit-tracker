-- ============================================================================
-- Add per-check-in note support to public.habit_logs
-- Nullable TEXT column capped at 2,000 characters with no 3-month expiry.
-- Preserves all existing RLS policies on public.habit_logs.
-- ============================================================================

ALTER TABLE public.habit_logs
    ADD COLUMN IF NOT EXISTS note TEXT
    CHECK (note IS NULL OR char_length(note) <= 2000);
