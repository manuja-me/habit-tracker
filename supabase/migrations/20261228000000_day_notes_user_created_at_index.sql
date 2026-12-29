-- Replace unscoped day_notes(created_at) index with a user-scoped composite index
-- to support retention purge queries: WHERE user_id = $1 AND (created_at <= $2 OR date <= $3).

DROP INDEX IF EXISTS public.idx_day_notes_created_at;
CREATE INDEX IF NOT EXISTS idx_day_notes_user_created_at
    ON public.day_notes(user_id, created_at);
