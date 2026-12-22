-- Fix Postgres 42P17 infinite recursion in habits_insert_own / habits_update_own
-- by moving the self-referential replacement_habit_id ownership check into a
-- pinned-search_path SECURITY DEFINER helper function.

CREATE OR REPLACE FUNCTION public.user_owns_habit(target_habit_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.habits
        WHERE id = target_habit_id
          AND user_id = (select auth.uid())
    );
$$;

REVOKE ALL ON FUNCTION public.user_owns_habit(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_owns_habit(UUID) TO authenticated;

DROP POLICY IF EXISTS "habits_insert_own" ON public.habits;
CREATE POLICY "habits_insert_own" ON public.habits
    FOR INSERT TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND (
            replacement_habit_id IS NULL
            OR (
                replacement_habit_id <> id
                AND public.user_owns_habit(replacement_habit_id)
            )
        )
    );

DROP POLICY IF EXISTS "habits_update_own" ON public.habits;
CREATE POLICY "habits_update_own" ON public.habits
    FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK (
        (select auth.uid()) = user_id
        AND (
            replacement_habit_id IS NULL
            OR (
                replacement_habit_id <> id
                AND public.user_owns_habit(replacement_habit_id)
            )
        )
    );
