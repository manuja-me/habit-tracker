# Zenith Habit Tracker — Free Deployment & Custom Subdomain Guide

This guide walks you through deploying your personal habit tracker completely for **\$0/month** on **Vercel**, connecting it to a free **Supabase** database, and mapping it to your **custom subdomain** (e.g., `habits.yourdomain.com`).

---

## 1. Set Up Free Database & Cloud Sync (Supabase)

1. Go to [supabase.com](https://supabase.com) and create a **Free Tier** account.
2. Click **"New Project"**, pick a database password and region.
3. Open the **SQL Editor** from the left sidebar.
4. Copy the entire contents of [`supabase/schema.sql`](./supabase/schema.sql) and paste it into the editor, then click **Run**.
5. Go to **Project Settings** -> **API**:
   - Copy **Project URL**
   - Copy **`service_role` secret Key** (never expose this in client-side code; used exclusively by server actions)

---

## 2. Deploy to Vercel (100% Free Hobby Tier)

1. Go to [vercel.com](https://vercel.com) and sign in with your GitHub account.
2. Click **"Add New..."** -> **"Project"**.
3. Select your private repository: `manuja-me/habit-tracker`.
4. In the **Environment Variables** section, add your 5 configuration variables:
   - `SUPABASE_URL` = `<your_project_url>`
   - `SUPABASE_SERVICE_ROLE_KEY` = `<your_service_role_secret_key>`
   - `PIN_SALT` = `<random_32_byte_hex_string>` (required in production; generate via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - `SESSION_SECRET` = `<second_random_32_byte_hex_string>` (required in production; generate via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - `APP_SECRET_PIN` = `<your_private_6_digit_pin>` (choose six random digits and keep them private)
5. Click **"Deploy"**.
6. In ~60 seconds, your site will be live on a `*.vercel.app` URL!

> Production sign-in requires the Supabase service role, custom `PIN_SALT` and `SESSION_SECRET` values, and a six-digit owner PIN. The server rejects common PINs and the examples from earlier setup guides.

### Upgrade an existing deployment

1. If the owner uses a PIN from an earlier setup guide, change it in Settings and update `APP_SECRET_PIN` in Vercel before deploying this release.
2. Apply [the auth migration](supabase/migrations/20261201000100_harden_pin_auth.sql) followed by [the rate-limit migration](supabase/migrations/20261201000200_scope_pin_limits_to_client.sql) to the existing Supabase database before deploying the app. Run both files in order in the Supabase SQL Editor, or use `supabase db push` from a checkout linked to the intended project. For a new database, `supabase/schema.sql` already includes these changes.
3. Deploy the app. Everyone signs in again with their existing account name and PIN. The built-in owner's account name is `owner`.
4. On each browser profile, sign in once to migrate that account's existing local drafts from plaintext to encrypted storage. Keep `PIN_SALT` stable across instances and releases because PIN verification and cache encryption depend on it. If the browser cannot open the existing cache, an authenticated session can still load cloud data. The browser preserves the old encrypted drafts and opens a separate cache for new edits when storage is available.

Browser-only development without Supabase uses process-local sessions. Set a private random `PIN_SALT` in `.env.local` before relying on persistent local drafts across development server restarts.

---

## 3. Connect Your Custom Subdomain

1. In your Vercel Project Dashboard, go to **Settings** -> **Domains**.
2. Type your desired subdomain (e.g., `habits.yourdomain.com`) and click **Add**.
3. Add the `CNAME` record in your domain registrar's DNS settings:
   - **Type**: `CNAME`
   - **Name / Host**: `habits`
   - **Value / Target**: `cname.vercel-dns.com`
4. Vercel will verify the DNS and automatically issue a free SSL certificate within a few minutes!

---

## 4. Install as a Mobile App (PWA)

### On iPhone / iPad (Safari)
1. Open your subdomain in **Safari** (`https://habits.yourdomain.com`).
2. Tap the **Share** button -> tap **"Add to Home Screen"**.
3. Tap **Add**. Zenith will open as a full-screen, standalone app with zero browser bars!

### On Android (Chrome)
1. Open your subdomain in **Chrome** (`https://habits.yourdomain.com`).
2. Tap the three dots menu -> tap **"Add to Home screen"** or **"Install app"**.
3. Tap **Install**.

---

## 5. Security & Access
- **PIN Protected**: Access is guarded by your private 6-digit PIN configured in `APP_SECRET_PIN` (salted with `PIN_SALT` and hashed with memory-hard Scrypt / SHA-256).
- **HttpOnly Cookie**: Once entered on any device, an encrypted session cookie signed with `SESSION_SECRET` keeps your phone or laptop unlocked.
- **Server Gateway**: The public internet cannot query your Supabase database directly; all traffic is mediated by Next.js Server Actions with strict Row Level Security.
