<div align="center">
  <img src="public/cover.svg" width="300" alt="Zenith Cover" />
</div>

# Zenith

Quiet paper-and-ink habit ledger that tracks what you actually did, not what you swore you'd start Monday.

---

## What It Does

- **6 Views**: `Today`, `Week`, `Planner`, `Projects`, `Heatmap`, and `Stats` (desktop tab bar, mobile bottom nav).
- **DO & DON'T Habits**: Build habits (boolean or numeric targets; `daily`, `weekdays`, `weekends`, or `custom` schedules) and quit habits that auto-count clean days with slip-up logging.
- **Tapering & Urge Surfer**: Exponential, linear, rapid, custom, or cold-turkey weaning intervals, CBT replacement-habit linking, and a 3-minute box-breathing timer for when willpower negotiates with you.
- **Planner & Projects**: Daily notes with clickable auto-linked URLs (auto-pruned after 3 months so old to-do lists can rest in peace) and active/planned projects grouped by org or person with checklists.
- **Heatmap & Stats**: 52-week consistency heatmaps, 90-day weekday breakdown, XP & levels (7 prestige tiers), `D`–`SSS` Discipline Rating, daily quests, 24 achievements, and shareable PNG/text streak cards.
- **Quality of Life**: Absence catch-up dialog, local browser reminders, PWA install support (`manifest.ts` + service worker), and Paper / Evening themes with 5 accents (Terracotta, Forest, Ochre, Slate, Plum).
- **Auth & Security**: Supabase Auth (email/password + Google OAuth, password reset, `/auth/callback`), `@supabase/ssr`, strict per-user RLS on every table, and `src/proxy.ts` route guarding with nonce-based CSP.

---

## Shortcuts

Disabled while typing in inputs, textareas, or selects.

| Key           | Action                                                                   |
| :------------ | :----------------------------------------------------------------------- |
| `j` / `↓`     | Focus next habit (Today)                                                 |
| `k` / `↑`     | Focus previous habit (Today)                                             |
| `Space` / `x` | Toggle check or slip-up                                                  |
| `+` / `-`     | Step numeric counter                                                     |
| `n`           | New habit                                                                |
| `s` / `,`     | Open settings                                                            |
| `t`           | Jump to today                                                            |
| `1` – `6`     | Switch tabs (`Today`, `Week`, `Planner`, `Projects`, `Heatmap`, `Stats`) |
| `?`           | Shortcuts help                                                           |
| `Esc`         | Close modal                                                              |

---

## Self-Hosting

### 1. Clone & Install

```bash
git clone https://github.com/manuja-me/habit-tracker.git
cd habit-tracker
npm install
```

`npm install` automatically configures Lefthook pre-commit hooks for ESLint and Prettier. If you ever reset your Git hooks, re-install them with `npx lefthook install`.

### 2. Configure Supabase

1. Create a free project at [supabase.com](https://supabase.com/).
2. In **SQL Editor**, run [`supabase/schema.sql`](supabase/schema.sql).
3. Under **Authentication → URL Configuration → Redirect URLs**, add (include `**` for `?next=/reset-password`):
   - `http://localhost:3000/auth/callback`
   - `http://localhost:3000/auth/callback**`
   - `https://<your-domain>/auth/callback`
   - `https://<your-domain>/auth/callback**`
4. Optionally enable **Google** under **Authentication → Providers**.

### 3. Environment Variables

Create `.env.local` in the project root:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
# Optional locally; recommended in production for OAuth/reset redirects (falls back to Vercel URL env vars)
NEXT_PUBLIC_APP_URL=https://your-domain.com
```

`SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are also accepted as aliases.

### 4. Run & Verify

```bash
npm run dev              # local dev server (http://localhost:3000)
npm run build && npm start   # production build & start
npm test                 # Node test suite
npm run lint             # ESLint
```

On Vercel or any Node host, add the env vars above and deploy. Zero extra infrastructure to babysit. For Vercel, custom subdomain, and PWA setup, see [DEPLOYMENT.md](DEPLOYMENT.md).

---

## Stack

Next.js 16 (App Router, `proxy.ts`) · React 19 · TypeScript · Tailwind CSS v4 · Supabase (PostgreSQL + Auth + RLS via `@supabase/ssr`)
