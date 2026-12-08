# Hosted Supabase, Integrations & Environment Setup Guide

This guide covers running **SMS 2.0** against a **new, isolated hosted Supabase project** (no local PostgreSQL setup needed on Windows/macOS developer machines), plus **Cloudinary**, **Razorpay Test Mode**, and **initial administrator provisioning**.

> **CRITICAL SAFETY RULES**
> - Never point local dev, testing, or `setup-local-db.mjs` at a pre-existing production database.
> - **Never** run `supabase/local_postgres_init.sql` against hosted Supabase (Supabase provides `auth.users`, `auth.uid()`, and roles natively).
> - Never run `supabase/seed.sql` against a live school database (`seed.sql` is strictly for isolated demo/CI verification and creates synthetic test fixtures).

---

## 1. Required Environment Variables

Create `apps/web/.env.local` (gitignored) from `.env.example`, and configure the same keys in **Vercel Project Environment Variables**:

| Variable | Public / Secret | Purpose & Notes |
|---|---|---|
| `APP_ENV` | Server (`local` / `demo` / `staging` / `production`) | Runtime environment tier. Set `production` on live Vercel deploys; `demo` for isolated sales demos. |
| `DEMO_MODE` | Server (`false` in production) | Forbidden (`SECURITY VIOLATION`) if `true` when `APP_ENV=production`. |
| `NEXT_PUBLIC_APP_URL` | Public | Base app URL (e.g. `http://localhost:3000` or `https://your-app.vercel.app`). |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Project URL from Supabase Dashboard -> Project Settings -> API. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public | Supabase `anon` / publishable key (`sb_publishable_...`). |
| `SUPABASE_SECRET_KEY` | **Secret** | Supabase service-role secret key (`sb_secret_...`). Server-only! |
| `DATABASE_URL` | **Secret** | PostgreSQL URI (Transaction Pooler `:6543` for Vercel serverless or Direct `:5432` for migrations/provisioning). |
| `AUTH_COOKIE_SECRET` | **Secret** | Random secret >= 32 characters (required in `demo`, `staging`, and `production`). |
| `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` | Public | Cloudinary cloud name for client uploads. |
| `CLOUDINARY_CLOUD_NAME` | Server | Cloudinary cloud name. |
| `CLOUDINARY_API_KEY` | **Secret** | Cloudinary API key. |
| `CLOUDINARY_API_SECRET` | **Secret** | Cloudinary API secret for upload signing & authoritative asset verification. |
| `CLOUDINARY_UPLOAD_FOLDER` | Server | Upload root folder (e.g. `sms-dev` or `sms-prod`). |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Public | **Must start with `rzp_test_`** outside production (`rzp_live_*` is rejected). |
| `RAZORPAY_KEY_SECRET` | **Secret** | Razorpay test key secret. |
| `RAZORPAY_WEBHOOK_SECRET` | **Secret** | Razorpay webhook HMAC secret (`/api/v1/webhooks/razorpay`). |
| `CRON_SECRET` | **Secret** | Bearer token protecting `/api/cron/outbox` and `/api/cron/reconcile-payments`. |

### Isolated Local Auth Fallback (CI / Docker PostgreSQL Only)

Local PostgreSQL password fallback (`auth.users` + `pgcrypto`) is **disabled by default**, even when `APP_ENV=local`. It activates **only** when all four conditions hold:
1. `APP_ENV=local`
2. `ALLOW_LOCAL_PG_AUTH_FALLBACK=true`
3. `DATABASE_URL` points to an isolated localhost/Docker database (never `*.supabase.co` or `*.supabase.com`)
4. Supabase Auth environment variables are not configured

---

## 2. Apply Canonical Database Migrations to Hosted Supabase

Using Supabase CLI (linked to your **new** project ref):

```powershell
supabase link --project-ref YOUR_NEW_PROJECT_REF
pnpm db:supabase-push
```

Or run the **three canonical migration files in exact order** in the Supabase SQL Editor (without `local_postgres_init.sql`):
1. `supabase/migrations/202612080001_sms2_core_schema.sql`
2. `supabase/migrations/202612080002_sms2_finance_media_ops.sql`
3. `supabase/migrations/202612080003_sms2_rls_and_functions.sql`

---

## 3. Provision Initial School Administrator

Never hardcode credentials or run `seed.sql` on real deployments. Run the idempotent admin bootstrap script with temporary credentials via environment variables:

```powershell
$env:ADMIN_EMAIL = "principal@yourschool.org"
$env:ADMIN_PASSWORD = "ChooseAStrongTemporaryPassword123!"
$env:ADMIN_STAFF_CODE = "ADMIN-01"
$env:SCHOOL_CODE = "SDICUSASA"
$env:SCHOOL_NAME = "SDICUSASA Senior Secondary School"
pnpm admin:provision
Remove-Item Env:ADMIN_PASSWORD
```

- Creates the Supabase Auth user cleanly via `auth.admin.createUser`.
- Creates `schools`, `school_settings`, `profiles` (`must_change_password = true`), `school_memberships` (`owner` with `["*"]`), `login_identifiers`, and default `2026-27` academic session if missing.
- The administrator is prompted to replace the temporary password before performing portal mutations.

---

## 4. Synthetic Demo Data (Optional Isolated Demo Environments Only)

Only for **non-production demo/CI test databases** containing zero real student/parent records:
- `supabase/seed.sql` creates School A (`SDICUSASA`) and School B (`VIDYATEST`) isolation fixtures.
- For isolated local/CI PostgreSQL verification (`docker` / CI Postgres on `127.0.0.1:5432`):
  - `pnpm db:local-setup`
  - `pnpm db:local-verify`
