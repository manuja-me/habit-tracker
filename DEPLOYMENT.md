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

---

## 6. Release Protection & CI Gating

Keep production stable without adding Vercel API tokens or custom deployment scripts to GitHub Actions secrets. This setup preserves the **\$0/month** Vercel Hobby workflow and keeps automatic Preview deployments enabled for open pull requests.

### Required CI Status Checks

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every `push` and `pull_request` targeting `main` and defines four required status checks. Keep these job names stable so the GitHub ruleset continues matching them:

- `Lint, Format & Typecheck` (`lint-typecheck`)
- `Dependency Audit` (`audit`)
- `Test` (`test`)
- `Build` (`build`)

### Automated Setup (Recommended)

Run [`scripts/apply-release-protection.sh`](scripts/apply-release-protection.sh) with an authenticated GitHub CLI (`gh`) session to create or update both the `Protect main` ruleset and the `Production` environment deployment branch policy idempotently:

```bash
./scripts/apply-release-protection.sh
```

By default, `required_approving_review_count` is set to `0` for solo maintenance. For multi-maintainer teams, override it when running the script:

```bash
REQUIRED_APPROVING_REVIEW_COUNT=1 ./scripts/apply-release-protection.sh
```

Re-running the script safely updates the existing `Protect main` ruleset in place instead of creating duplicates and ensures `Production` allows only `main`.

### 1. GitHub `main` Branch Ruleset

Configure an active repository ruleset targeting `main` (**Settings → Rules → Rulesets → New branch ruleset**):

- **Enforcement status**: `Active`
- **Target branches**: Include default branch (`main` / `~DEFAULT_BRANCH`)
- **Restrict deletions**: Enabled (blocks deleting `main`)
- **Block force pushes**: Enabled (`non_fast_forward`)
- **Require a pull request before merging**: Enabled (blocks direct pushes to `main`; set required approvals to `0` for solo maintenance or `1+` for multi-maintainer teams)
- **Require status checks to pass**: Enabled
  - **Require branches to be up to date before merging**: Enabled (`strict_required_status_checks_policy: true`)
  - **Required checks** (source: GitHub Actions, integration ID `15368`):
    - `Lint, Format & Typecheck`
    - `Dependency Audit`
    - `Test`
    - `Build`

Equivalent manual ruleset payload with the GitHub CLI (`gh`):

```bash
gh api --method POST repos/manuja-me/habit-tracker/rulesets --input - <<'EOF'
{
  "name": "Protect main",
  "target": "branch",
  "enforcement": "active",
  "conditions": {
    "ref_name": {
      "include": ["~DEFAULT_BRANCH"],
      "exclude": []
    }
  },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          { "context": "Lint, Format & Typecheck", "integration_id": 15368 },
          { "context": "Dependency Audit", "integration_id": 15368 },
          { "context": "Test", "integration_id": 15368 },
          { "context": "Build", "integration_id": 15368 }
        ]
      }
    }
  ]
}
EOF
```

### 2. GitHub `Production` Environment Policy

Restrict the `Production` environment so only `main` can deploy (**Settings → Environments → `Production` → Deployment branches and tags → Selected branches and tags → Add `main`**):

```bash
gh api --method PUT repos/manuja-me/habit-tracker/environments/Production --input - <<'EOF'
{
  "deployment_branch_policy": {
    "protected_branches": false,
    "custom_branch_policies": true
  }
}
EOF

gh api --method POST repos/manuja-me/habit-tracker/environments/Production/deployment-branch-policies \
  -f name="main" \
  -f type="branch"
```

### 3. Vercel GitHub Deployment Checks

Configure Vercel so Production waits for the required GitHub Actions checks before promoting a release, while Preview deployments remain automatic for open pull requests:

1. In the Vercel dashboard, open the project and go to **Settings → Git**.
2. Confirm **Production Branch** is set to `main` and automatic Preview deployments remain enabled for pull requests.
3. Under **GitHub Deployment Checks** (or **Settings → Environments → Production → Deployment Checks** / **Wait for GitHub Checks**), enable waiting for GitHub status checks before promoting Production deployments.
4. **Plan eligibility note**: Verify whether the project's Vercel plan supports Deployment Checks on Production before finalizing—Vercel Hobby plan limits can restrict check gating on Production deployments. Do **not** work around this by adding long-lived Vercel API tokens or custom deploy scripts to GitHub Actions secrets; the `main` branch ruleset still prevents unverified code from merging.

### 4. Verification

Verify the live GitHub configuration with `gh api` (also printed automatically by `./scripts/apply-release-protection.sh`):

```bash
# Confirm main is protected
gh api repos/manuja-me/habit-tracker/branches/main --jq '.protected'

# Confirm an active ruleset targets main with PR, non-fast-forward, deletion, and all four required checks
gh api repos/manuja-me/habit-tracker/rulesets

# Confirm the Production environment has a non-null deployment_branch_policy restricted to main
gh api repos/manuja-me/habit-tracker/environments/Production --jq '.deployment_branch_policy'
gh api repos/manuja-me/habit-tracker/environments/Production/deployment-branch-policies
```

End-to-end checks:

- Opening a pull request with a failing `Lint, Format & Typecheck`, `Dependency Audit`, `Test`, or `Build` check disables merging to `main`.
- Direct pushes and force pushes to `main` are rejected by GitHub.
- After merging a passing pull request to `main`, Vercel does not promote the Production deployment until all four CI checks succeed on the merged commit (when Vercel Deployment Checks are enabled on the project's plan).
