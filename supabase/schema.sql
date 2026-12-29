-- ============================================================================
-- ZENITH HABIT TRACKER — SUPABASE AUTH + STRICT RLS SCHEMA
-- Migration: 20261222000000_supabase_auth_schema.sql
-- Clean reset replacing legacy PIN-based tables with Supabase Auth + RLS.
-- ============================================================================

-- 1. Drop legacy PIN/admin tables (approved clean reset)
DROP TABLE IF EXISTS
    public.invitations,
    public.auth_rate_limits,
    public.habit_logs,
    public.habits,
    public.day_notes,
    public.projects,
    public.project_groups,
    public.app_users
CASCADE;

-- 2. Shared updated_at trigger function (pinned search_path)
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- 3. PROFILES (1:1 with auth.users)
CREATE TABLE public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL DEFAULT '',
    avatar_url TEXT,
    last_seen_at TIMESTAMPTZ,
    pause_periods JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(pause_periods) = 'array'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT profiles_display_name_len CHECK (char_length(display_name) <= 80),
    CONSTRAINT profiles_avatar_url_https CHECK (avatar_url IS NULL OR avatar_url ~ '^https://')
);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    raw_name TEXT;
    raw_avatar TEXT;
BEGIN
    raw_name := COALESCE(
        NULLIF(trim(NEW.raw_user_meta_data->>'display_name'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
        NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
        'User'
    );

    raw_avatar := COALESCE(
        NULLIF(trim(NEW.raw_user_meta_data->>'avatar_url'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'picture'), '')
    );

    IF raw_avatar IS NOT NULL AND raw_avatar !~ '^https://' THEN
        raw_avatar := NULL;
    END IF;

    INSERT INTO public.profiles (id, display_name, avatar_url)
    VALUES (NEW.id, left(raw_name, 80), raw_avatar)
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

CREATE TRIGGER set_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- 4. HABITS
CREATE TABLE public.habits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 5000),
    category TEXT NOT NULL DEFAULT 'productivity' CHECK (category IN (
        'productivity', 'health', 'fitness', 'mindfulness', 'learning', 'finance', 'lifestyle'
    )),
    time_of_day TEXT NOT NULL DEFAULT 'anytime' CHECK (time_of_day IN (
        'morning', 'afternoon', 'evening', 'anytime'
    )),
    color TEXT NOT NULL DEFAULT '#A83B24' CHECK (color ~ '^#[0-9a-fA-F]{3,8}$'),
    icon TEXT NOT NULL DEFAULT 'Flame' CHECK (icon ~ '^[A-Za-z0-9_-]{1,64}$'),
    type TEXT NOT NULL DEFAULT 'boolean' CHECK (type IN ('boolean', 'number')),
    target_value NUMERIC NOT NULL DEFAULT 1 CHECK (target_value > 0 AND target_value <= 1000000),
    target_unit TEXT NOT NULL DEFAULT '' CHECK (char_length(target_unit) <= 50),
    frequency TEXT NOT NULL DEFAULT 'daily' CHECK (frequency IN ('daily', 'weekdays', 'weekends', 'custom', 'weekly')),
    custom_days INTEGER[] NOT NULL DEFAULT '{}',
    weekly_target INTEGER CHECK (weekly_target IS NULL OR (weekly_target BETWEEN 1 AND 7)),
    replacement_habit_id UUID REFERENCES public.habits(id) ON DELETE SET NULL,
    archived BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT habits_weekly_target_required CHECK (frequency <> 'weekly' OR weekly_target BETWEEN 1 AND 7)
);

CREATE INDEX idx_habits_user_archived ON public.habits(user_id, archived, sort_order);
CREATE INDEX idx_habits_replacement_habit_id ON public.habits(replacement_habit_id);

CREATE TRIGGER set_habits_updated_at
    BEFORE UPDATE ON public.habits
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- 5. HABIT_LOGS
CREATE TABLE public.habit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    habit_id UUID NOT NULL REFERENCES public.habits(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    completed BOOLEAN NOT NULL DEFAULT FALSE,
    value NUMERIC NOT NULL DEFAULT 0 CHECK (value >= 0 AND value <= 1000000),
    status TEXT NOT NULL DEFAULT 'incomplete' CHECK (status IN ('completed', 'incomplete', 'skipped')),
    note TEXT CHECK (note IS NULL OR char_length(note) <= 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT unique_habit_date UNIQUE (habit_id, date)
);

CREATE INDEX idx_habit_logs_user_date ON public.habit_logs(user_id, date DESC, id ASC);
CREATE INDEX idx_habit_logs_user_updated ON public.habit_logs(user_id, updated_at, id);
CREATE INDEX idx_habit_logs_habit_date ON public.habit_logs(habit_id, date);
CREATE INDEX idx_habit_logs_user_updated_at ON public.habit_logs(user_id, updated_at DESC);

CREATE TRIGGER set_habit_logs_updated_at
    BEFORE UPDATE ON public.habit_logs
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- 6. DAY_NOTES
CREATE TABLE public.day_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    content TEXT NOT NULL DEFAULT '' CHECK (char_length(content) <= 50000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT unique_user_day_note UNIQUE (user_id, date)
);

CREATE INDEX idx_day_notes_user_date ON public.day_notes(user_id, date);
CREATE INDEX idx_day_notes_user_created_at ON public.day_notes(user_id, created_at);

CREATE TRIGGER set_day_notes_updated_at
    BEFORE UPDATE ON public.day_notes
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- 7. PROJECT_GROUPS
CREATE TABLE public.project_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    kind TEXT NOT NULL DEFAULT 'org' CHECK (kind IN ('org', 'person')),
    color TEXT DEFAULT '#A83B24' CHECK (color IS NULL OR color ~ '^#[0-9a-fA-F]{3,8}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_project_groups_user_id ON public.project_groups(user_id);

CREATE TRIGGER set_project_groups_updated_at
    BEFORE UPDATE ON public.project_groups
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- 8. PROJECTS
CREATE TABLE public.projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    group_id UUID REFERENCES public.project_groups(id) ON DELETE SET NULL,
    title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 20000),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'planned')),
    tasks JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tasks) = 'array'),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_projects_user_id ON public.projects(user_id);
CREATE INDEX idx_projects_group_id ON public.projects(group_id);

CREATE TRIGGER set_projects_updated_at
    BEFORE UPDATE ON public.projects
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- 9. Strict Row Level Security (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.day_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

-- Deny anon access outright; grant authenticated explicit CRUD (scoped by RLS policies)
REVOKE ALL ON TABLE
    public.profiles,
    public.habits,
    public.habit_logs,
    public.day_notes,
    public.project_groups,
    public.projects
FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.profiles,
    public.habits,
    public.habit_logs,
    public.day_notes,
    public.project_groups,
    public.projects
TO authenticated;

-- profiles policies
CREATE POLICY "profiles_select_own" ON public.profiles
    FOR SELECT TO authenticated
    USING ((select auth.uid()) = id);

CREATE POLICY "profiles_insert_own" ON public.profiles
    FOR INSERT TO authenticated
    WITH CHECK ((select auth.uid()) = id);

CREATE POLICY "profiles_update_own" ON public.profiles
    FOR UPDATE TO authenticated
    USING ((select auth.uid()) = id)
    WITH CHECK ((select auth.uid()) = id);

CREATE POLICY "profiles_delete_own" ON public.profiles
    FOR DELETE TO authenticated
    USING ((select auth.uid()) = id);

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

-- habits policies (also ensures replacement_habit_id belongs to caller without self-referential RLS recursion)
CREATE POLICY "habits_select_own" ON public.habits
    FOR SELECT TO authenticated
    USING ((select auth.uid()) = user_id);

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

CREATE POLICY "habits_delete_own" ON public.habits
    FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- habit_logs policies (also ensures parent habit belongs to caller)
CREATE POLICY "habit_logs_select_own" ON public.habit_logs
    FOR SELECT TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "habit_logs_insert_own" ON public.habit_logs
    FOR INSERT TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.habits h
            WHERE h.id = habit_id
              AND h.user_id = (select auth.uid())
        )
    );

CREATE POLICY "habit_logs_update_own" ON public.habit_logs
    FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.habits h
            WHERE h.id = habit_id
              AND h.user_id = (select auth.uid())
        )
    );

CREATE POLICY "habit_logs_delete_own" ON public.habit_logs
    FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- day_notes policies
CREATE POLICY "day_notes_select_own" ON public.day_notes
    FOR SELECT TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "day_notes_insert_own" ON public.day_notes
    FOR INSERT TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "day_notes_update_own" ON public.day_notes
    FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "day_notes_delete_own" ON public.day_notes
    FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- project_groups policies
CREATE POLICY "project_groups_select_own" ON public.project_groups
    FOR SELECT TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "project_groups_insert_own" ON public.project_groups
    FOR INSERT TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "project_groups_update_own" ON public.project_groups
    FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "project_groups_delete_own" ON public.project_groups
    FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- projects policies
CREATE POLICY "projects_select_own" ON public.projects
    FOR SELECT TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "projects_insert_own" ON public.projects
    FOR INSERT TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND (
            group_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.project_groups g
                WHERE g.id = group_id
                  AND g.user_id = (select auth.uid())
            )
        )
    );

CREATE POLICY "projects_update_own" ON public.projects
    FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK (
        (select auth.uid()) = user_id
        AND (
            group_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.project_groups g
                WHERE g.id = group_id
                  AND g.user_id = (select auth.uid())
            )
        )
    );

CREATE POLICY "projects_delete_own" ON public.projects
    FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);
