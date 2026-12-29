-- Add account-level Vacation Mode pause_periods JSONB column on public.profiles.
-- Existing per-user RLS policies on public.profiles protect reads and updates.

ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS pause_periods JSONB NOT NULL DEFAULT '[]'::jsonb
CHECK (jsonb_typeof(pause_periods) = 'array');
