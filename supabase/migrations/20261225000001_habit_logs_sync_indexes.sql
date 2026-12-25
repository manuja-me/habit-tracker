-- Composite indexes on public.habit_logs to support:
-- 1. Keyset pagination on full sync: ORDER BY date DESC, id ASC
-- 2. Incremental delta sync: WHERE updated_at >= ... ORDER BY updated_at ASC, id ASC

DROP INDEX IF EXISTS public.idx_habit_logs_user_date;
CREATE INDEX idx_habit_logs_user_date ON public.habit_logs(user_id, date DESC, id ASC);

CREATE INDEX IF NOT EXISTS idx_habit_logs_user_updated
    ON public.habit_logs(user_id, updated_at, id);
