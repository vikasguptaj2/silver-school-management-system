# Hosted Supabase, Integrations & Environment Setup Guide

This guide covers running **SMS 2.0** against a **new, isolated hosted Supabase project** (no local PostgreSQL setup needed on Windows/macOS developer machines), plus **Cloudinary Document Management**, **Deferred Razorpay / Active Cash Billing**, and **initial administrator provisioning**.

> **CRITICAL SAFETY RULES**
> - Never point local dev, testing, or `setup-local-db.mjs` at a pre-existing production database.
> - **Never** run `supabase/local_postgres_init.sql` against hosted Supabase (Supabase provides `auth.users`, `auth.uid()`, and roles natively).
> - Never run `supabase/seed.sql` or `scripts/seed-client-demo.mjs` against a live school production database (they populate synthetic demonstration/test data).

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
| `DATABASE_SSL_CA` | Server | Path to Supabase Root CA certificate (e.g. `supabase/certs/supabase-ca.crt` downloaded from Supabase Dashboard -> Database -> SSL Configuration). |
| `DATABASE_SSL_MODE` | Server (`verify-full`) | Enforces full TLS certificate verification against hosted Supabase. |
| `AUTH_COOKIE_SECRET` | **Secret** | Random secret >= 32 characters (required in `demo`, `staging`, and `production`). |
| `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` | Public | Cloudinary cloud name for client uploads. |
| `CLOUDINARY_CLOUD_NAME` | Server | Cloudinary cloud name. |
| `CLOUDINARY_API_KEY` | **Secret** | Cloudinary API key. |
| `CLOUDINARY_API_SECRET` | **Secret** | Cloudinary API secret for upload signing & authoritative asset verification. |
| `CLOUDINARY_UPLOAD_FOLDER` | Server | Upload root folder (e.g. `sms-dev` or `sms-prod`). |
| `CLOUDINARY_FOLDER_MODE` | Server (`dynamic` / `fixed`) | Uses `asset_folder` for Cloudinary dynamic-folder environments and `folder` for fixed-folder environments. |
| `ADMISSION_DRAFT_TTL_DAYS` | Server (default `7`) | Retention lifetime of unsubmitted public admission drafts. |
| `DOCUMENT_ACCESS_TTL_SECONDS` | Server (default `120`) | Short-lived signed URL lifetime for private document preview/download. |
| `ORPHAN_ASSET_GRACE_HOURS` | Server (default `24`) | Grace period before unattached draft/orphan assets become eligible for cleanup. |
| `ENABLE_ONLINE_PAYMENT` | Server (`false` when deferred) | Set `false` to keep Razorpay checkout/UI deferred while cash counter collection runs cleanly. |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Public | Optional when deferred. **Must start with `rzp_test_`** outside production (`rzp_live_*` is rejected). |
| `RAZORPAY_KEY_SECRET` | **Secret** | Optional when deferred. Razorpay key secret. |
| `RAZORPAY_WEBHOOK_SECRET` | **Secret** | Optional when deferred. Razorpay webhook HMAC secret (`/api/webhooks/razorpay`). |
| `CRON_SECRET` | **Secret** | Bearer token protecting `/api/cron/outbox` and `/api/cron/reconcile-payments`. |

### Isolated Local Auth Fallback (CI / Docker PostgreSQL Only)

Local PostgreSQL password fallback (`auth.users` + `pgcrypto`) is **disabled by default**, even when `APP_ENV=local`. It activates **only** when all four conditions hold:
1. `APP_ENV=local`
2. `ALLOW_LOCAL_PG_AUTH_FALLBACK=true`
3. `DATABASE_URL` points to an isolated localhost/Docker database (never `*.supabase.co` or `*.supabase.com`)
4. Supabase Auth environment variables are not configured

---

## 2. Apply Canonical Database Migrations to Hosted Supabase

Using Supabase CLI with explicit `--db-url` / `--remote` targeting against your isolated project:

```powershell
pnpm dlx supabase migration list --db-url $dbUrl
pnpm dlx supabase db push --db-url $dbUrl
```

Apply all **twelve canonical migration files in exact order** (`supabase/migrations/...`, never `local_postgres_init.sql`):
1. `202612080001_sms2_core_schema.sql`
2. `202612080002_sms2_finance_media_ops.sql`
3. `202612080003_sms2_rls_and_functions.sql`
4. `202612090001_sms2_lifecycle_integrity.sql`
5. `202612090002_sms2_rls_hardening.sql`
6. `202612090003_sms2_production_hardening.sql`
7. `202612130001_sms2_document_management.sql`
8. `202612140001_sms2_data_api_lockdown.sql`
9. `202612140002_sms2_security_boundary_audit.sql`
10. `202612140003_sms2_razorpay_production_hardening.sql`
11. `202612140004_sms2_refund_env_and_audit_integrity.sql`
12. `202612150001_sms2_graduation_rollover.sql`

Verify live connectivity, migration sync, TLS verification, Data API privilege lockdown, and RLS coverage:

```powershell
node scripts/verify-live-supabase.mjs
```

> Before cutting over to production, also execute the backup & restore rehearsal documented in `docs/PRODUCTION_DEPLOYMENT.md` against an isolated disposable PostgreSQL target.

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

- Creates or updates the Supabase Auth user cleanly via `auth.admin.createUser` / `updateUserById`.
- Creates `schools`, `school_settings`, `profiles`, `school_memberships` (`owner` with `["*"]`), `login_identifiers`, and default `2026-27` academic session if missing.
- Administrators provisioned with a temporary password are prompted to replace it before performing portal mutations (or pass `--activated=true` only after completing onboarding).

---

## 4. Synthetic Demo Data (Isolated Sales Demos & CI Verification Only)

- `scripts/seed-client-demo.mjs` idempotently provisions isolated demo accounts (`EMP-DEMO-01`, `ADM-DEMO-001`, `ADM-DEMO-002`, and multi-child parent `parent.demo@silverdemo.invalid`) only when `DEMO_MODE=true`, `--school-code`, matching `--project-ref` (for remote targets), and caller-supplied `DEMO_USER_PASSWORD` are set. Supports `--dry-run` and bounded `--cleanup-demo --confirm-cleanup=true`. Never run against a real school database.
- `supabase/seed.sql` creates School A (`SDICUSASA`) and School B (`VIDYATEST`) isolation fixtures for isolated local/CI Postgres verification (`pnpm db:local-setup`, `pnpm db:local-verify`).
