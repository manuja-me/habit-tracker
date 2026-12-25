-- Composite index on habit_logs(user_id, updated_at DESC) to support watermark delta syncs
CREATE INDEX IF NOT EXISTS idx_habit_logs_user_updated_at
    ON public.habit_logs(user_id, updated_at DESC);
