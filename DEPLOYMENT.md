# Zenith — Deployment Guide

Deploy Zenith for **\$0/month** on Vercel with a free Supabase backend and an optional custom subdomain. Fewer servers to babysit means more time to ignore the habits you added.

---

## 1. Supabase (Database & Auth)

1. Create a free project at [supabase.com](https://supabase.com/).
2. Open **SQL Editor** → **New Query**, paste [`supabase/schema.sql`](supabase/schema.sql), and click **Run**. This creates `profiles`, `habits`, `habit_logs`, `day_notes`, `project_groups`, `projects`, triggers, and strict per-user RLS policies.
3. Go to **Authentication → URL Configuration**:
   - Set **Site URL** to your production origin (e.g., `https://habits.yourdomain.com`).
   - Add **Redirect URLs** (include the `**` wildcard so `?next=/reset-password` passes validation):
     - `https://habits.yourdomain.com/auth/callback`
     - `https://habits.yourdomain.com/auth/callback**`
     - `http://localhost:3000/auth/callback`
     - `http://localhost:3000/auth/callback**`
4. Under **Authentication → Providers**, Email is enabled by default. Enable **Google** if you want OAuth sign-in.
5. Open **Project Settings → API** and copy your **Project URL** and **`anon` / publishable key**. Do **not** use the `service_role` key—Zenith runs entirely through user sessions and RLS.

---

## 2. Deploy to Vercel (\$0 Hobby Tier)

1. Sign in at [vercel.com](https://vercel.com/) and import `manuja-me/habit-tracker`.
2. Add these environment variables:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
NEXT_PUBLIC_APP_URL=https://habits.yourdomain.com
```

- `SUPABASE_URL` is accepted as an alias for `NEXT_PUBLIC_SUPABASE_URL`.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` is accepted as an alias for `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- `NEXT_PUBLIC_APP_URL` is recommended in production for OAuth and password-reset redirects (falls back to `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL`).

3. Click **Deploy**.

---

## 3. Custom Subdomain

1. In Vercel **Settings → Domains**, add `habits.yourdomain.com`.
2. At your DNS registrar, add a `CNAME` record:
   - **Name / Host**: `habits`
   - **Value / Target**: `cname.vercel-dns.com`
3. Update `NEXT_PUBLIC_APP_URL` in Vercel (and redeploy) plus **Site URL** and **Redirect URLs** in Supabase to match the new domain.

---

## 4. Install as PWA

- **iOS (Safari)**: Share → **Add to Home Screen**.
- **Android (Chrome)**: Menu → **Install app** (or **Add to Home screen**).

`public/sw.js` caches only public icons and the manifest and skips auth/app HTML routes, so sessions never go stale behind a stubborn cache.

---

## 5. Security Model

- **Supabase Auth + `@supabase/ssr`**: Email/password and optional Google OAuth with SSR cookie sessions and full password reset (`/forgot-password` → `/auth/callback?next=/reset-password` → `/reset-password`).
- **Strict RLS**: Every table scopes access to `auth.uid()`. No `service_role` key anywhere in the app.
- **Proxy & Headers**: `src/proxy.ts` guards app routes, refreshes auth sessions, and sets per-request nonce-based CSP along with `X-Content-Type-Options`, `Referrer-Policy`, and `Permissions-Policy`.
