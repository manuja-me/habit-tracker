-- ============================================================================
-- Add per-day skipped status support to public.habit_logs
-- Defaults existing rows to non-skipped status and preserves RLS policies.
-- ============================================================================

ALTER TABLE public.habit_logs
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'incomplete'
    CHECK (status IN ('completed', 'incomplete', 'skipped'));

UPDATE public.habit_logs
SET status = 'completed'
WHERE completed = TRUE
  AND status = 'incomplete';
