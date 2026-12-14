# SILVER School ERP (SMS 2.0) — Production Deployment & Hardening Guide

---

## 1. Runtime & Package Baseline

- **Node.js:** Pin `22.x` LTS consistently across local Windows/macOS development, GitHub Actions CI, and production hosting.
- **Package Manager:** `pnpm@11.x` (`packageManager: "pnpm@11.24.0"`).
- **Primary Deployment Target:** Vercel (`apps/web`, with `output: 'standalone'` supported). No mandatory Docker for hosted Supabase development or Vercel deployment.
- **Optional Self-Hosting Target:** Standalone Next.js + Nginx (`deploy/nginx/README.md` — optional alternative, not required for Vercel).

---

## 2. Pre-Deployment Security & Environment Verification

1. Store every production secret strictly in platform secret management (Vercel Environment Variables or root-only `.env` on self-hosted servers) — never commit `.env*` files.
2. Confirm non-negotiable runtime guardrails enforced by `apps/web/src/server/config/env.ts`:
   - `APP_ENV=production` (or `demo` / `staging` for non-production isolated targets)
   - `DEMO_MODE=false` (`SECURITY VIOLATION` if `DEMO_MODE=true` when `APP_ENV=production`)
   - `ALLOW_LOCAL_PG_AUTH_FALLBACK=false`
   - `AUTH_COOKIE_SECRET` >= 32 cryptographic characters (minimum 32-byte entropy)
   - `CRON_SECRET` >= 32 cryptographic characters
   - `NEXT_PUBLIC_APP_URL` set to the exact HTTPS school origin (`https://<your-school-domain>`)
3. Database TLS & Pooling (`DATABASE_URL`, `DATABASE_SSL_CA`, `DATABASE_SSL_MODE`):
   - Set `DATABASE_SSL_MODE=verify-full` for hosted Supabase.
   - Supply Supabase Root CA (`prod-ca-2021.crt`) via `DATABASE_SSL_CA=supabase/certs/supabase-ca.crt` (or PEM content in production env secrets).
   - Use Supabase Transaction Pooler (`:6543`) for Next.js runtime/serverless connections (`DATABASE_POOL_MAX` sized appropriately) and Direct PostgreSQL (`:5432`) for migrations.
4. Cloudinary Document Storage:
   - Set `CLOUDINARY_CLOUD_NAME`, `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.
   - Set `CLOUDINARY_UPLOAD_FOLDER` (e.g., `sms-prod/<school-code>` or `sms-dev`) and `CLOUDINARY_FOLDER_MODE=dynamic` (or `fixed` matching your Cloudinary Product Environment setting).
   - Set `ADMISSION_DRAFT_TTL_DAYS=7`, `DOCUMENT_ACCESS_TTL_SECONDS=120`, `ORPHAN_ASSET_GRACE_HOURS=24`.
   - Keep `ENABLE_MEDIA_ORPHAN_CLEANUP=false` until orphan dry-runs have been verified in your isolated staging/demo environment; set `true` only once ready for scheduled cleanup.
5. Financial Mode (Cash-First V1.0 / V1.1 vs Deferred V1.2 Razorpay UPI):
   - Keep `ENABLE_ONLINE_PAYMENT_ACTIVATION=false` (and `NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT_ACTIVATION=false` if referenced) for **V1.0 Demo** and **V1.1 Commercial Cash Release**. Counter cash billing, allocations, official receipts, cash closings, and audited reversals run without Razorpay keys.
   - When activating **V1.2 Razorpay UPI** after merchant sign-off: set `NEXT_PUBLIC_RAZORPAY_KEY_ID` (`rzp_live_*` strictly for production; non-production rejects `rzp_live_*`), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and configure Razorpay Webhook URL to **`https://<your-school-domain>/api/webhooks/razorpay`** subscribing to `payment.captured`, `payment.failed`, and `refund.processed`.

---

## 3. Canonical Database Migrations (All 8 Ordered Files)

Apply all **eight canonical migration files** in order on your isolated target Supabase project (never run `supabase/local_postgres_init.sql` or `supabase/seed.sql` against hosted/production Supabase):

1. `supabase/migrations/202612080001_sms2_core_schema.sql`
2. `supabase/migrations/202612080002_sms2_finance_media_ops.sql`
3. `supabase/migrations/202612080003_sms2_rls_and_functions.sql`
4. `supabase/migrations/202612090001_sms2_lifecycle_integrity.sql`
5. `supabase/migrations/202612090002_sms2_rls_hardening.sql`
6. `supabase/migrations/202612090003_sms2_production_hardening.sql`
7. `supabase/migrations/202612130001_sms2_document_management.sql`
8. `supabase/migrations/202612140001_sms2_data_api_lockdown.sql`

Remote Supabase CLI push example (Windows PowerShell 5.1; supports `--remote` when PAT is set or `--db-url $dbUrl` direct connection):

```powershell
$dbUrl = ((Get-Content apps\web\.env.local | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1) -replace '^DATABASE_URL=', '').Trim().Trim('"').Trim("'")
pnpm dlx supabase migration list --db-url $dbUrl
pnpm dlx supabase db push --db-url $dbUrl --dry-run
pnpm dlx supabase db push --db-url $dbUrl
Remove-Variable dbUrl -ErrorAction SilentlyContinue
node scripts/verify-live-supabase.mjs
```

> `node scripts/verify-live-supabase.mjs` fails non-zero unless all canonical migrations are applied, RLS is active on every `public` table, `authenticated` has zero unapproved table/column write privileges (allowing column-scoped `notifications(is_read, read_at)` only), all `app_security.*` functions have pinned `search_path` and revoke `PUBLIC`/`anon` execution, and TLS verification (`verify-full`/`verify-ca`) is active.

---

## 4. Initial School Bootstrap & Recovery Rules

1. Provision the first school owner administrator (interactive masked prompt; never embed credentials in scripts):
   ```powershell
   pnpm admin:provision --school-code=YOURSCHOOL --school-name="Your School Name" --email=principal@yourschool.org
   ```
2. Complete school setup (`SchoolSetupWizard`), verify `GET /api/v1/health` returns `200 OK` with `databaseTls.verified: true` and `onlinePaymentActivated: false`.
3. **Never** run `scripts/seed-client-demo.mjs` against a real school database (`DEMO_MODE=true`, explicit `--school-code`, and matching `--project-ref` are mandatory and rejected whenever `APP_ENV=production` or `NODE_ENV=production`).

---

## 5. Primary Hosting: Vercel (`apps/web/vercel.json`)

1. Connect the repository with build command `pnpm --filter @sdicusasa/shared build; pnpm --filter web build` (or Root Directory `apps/web`).
2. Verify Vercel Cron schedules in `apps/web/vercel.json` match your hosting plan quota:
   - `/api/cron/outbox` (`0 * * * *`)
   - `/api/cron/reconcile-payments` (`30 2 * * *` — safely no-ops UPI checks when `ENABLE_ONLINE_PAYMENT_ACTIVATION=false`)
3. Set `CRON_SECRET` in Vercel Environment Variables (`Authorization: Bearer <CRON_SECRET>`).

---

## 6. Optional Self-Hosting: Next.js Standalone + Nginx

When self-hosting on Linux instead of Vercel:

1. Build and verify:
   ```bash
   pnpm install --frozen-lockfile
   pnpm verify:release
   ```
2. Follow [deploy/nginx/README.md](../../deploy/nginx/README.md) and install [deploy/nginx/school-management.conf.example](../../deploy/nginx/school-management.conf.example) proxying HTTPS `:443` to `127.0.0.1:3000`.
3. Configure system cron to call `POST /api/cron/outbox` and `POST /api/cron/reconcile-payments` with `Authorization: Bearer $CRON_SECRET`.
4. Complete the Staging Backup & Restore Rehearsal in Section 7 before go-live.

---

## 7. Staging Backup & Restore Rehearsal Runbook

Before production launch or major annual upgrades, rehearse backup restoration into a **disposable recovery database** (never restore over production or active dev):

1. **Snapshot / Backup Export:** Confirm automated daily backups + PITR are active in Supabase Dashboard -> Database -> Backups, and export a manual logical verification backup (`pg_dump --format=custom --no-owner --no-acl --file=backup_staging.dump "$SOURCE_DB_URL"`).
2. **Isolated Target Restore:** Create an empty disposable database (isolated local Postgres container or temporary staging Supabase project) with SSL configured, and restore (`pg_restore --no-owner --no-acl --dbname="$RECOVERY_DB_URL" backup_staging.dump`).
3. **Verify Integrity & Row Parity:** Run migration/security checks and row-count queries against `$RECOVERY_DB_URL`:
   - Confirm `supabase_migrations.schema_migrations` lists all 8 canonical versions (`202612080001` through `202612140001`).
   - Confirm all `public` tables have `relrowsecurity = true` and `relforcerowsecurity = true` (`verify-live-supabase.mjs` / `verify-local-db.mjs`).
   - Spot-check record parity across `schools`, `academic_sessions`, `students`, `student_enrollments`, `fee_payments`, `receipts`, `report_cards`, `media_assets`, and verify sample private document stream tokens and official fee receipt rendering against an isolated app instance pointed at `$RECOVERY_DB_URL`.
4. **Tear Down Disposal Target:** Drop or delete the disposable recovery instance after recording the rehearsal date, duration, RTO/RPO, and verifier output in release notes.
