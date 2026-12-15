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
   - Keep `ENABLE_ONLINE_PAYMENT=false` for **V1.0 Demo** and **V1.1 Commercial Cash Release**. Counter cash billing, allocations, official receipts, cash closings, and audited reversals run without Razorpay keys.
   - When activating **V1.2 Razorpay UPI** after legal counsel approval of policy pages and merchant sign-off: set `NEXT_PUBLIC_RAZORPAY_KEY_ID` (`rzp_live_*` strictly for production; non-production rejects `rzp_live_*`), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and configure Razorpay Webhook URL to **`https://<your-school-domain>/api/webhooks/razorpay`** subscribing to all five required events: `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, and `refund.failed`.

---

## 3. Canonical Database Migrations (All 12 Ordered Files)

Apply all **twelve canonical migration files** in order on your isolated target Supabase project (never run `supabase/local_postgres_init.sql` or `supabase/seed.sql` against hosted/production Supabase):

1. `supabase/migrations/202612080001_sms2_core_schema.sql`
2. `supabase/migrations/202612080002_sms2_finance_media_ops.sql`
3. `supabase/migrations/202612080003_sms2_rls_and_functions.sql`
4. `supabase/migrations/202612090001_sms2_lifecycle_integrity.sql`
5. `supabase/migrations/202612090002_sms2_rls_hardening.sql`
6. `supabase/migrations/202612090003_sms2_production_hardening.sql`
7. `supabase/migrations/202612130001_sms2_document_management.sql`
8. `supabase/migrations/202612140001_sms2_data_api_lockdown.sql`
9. `supabase/migrations/202612140002_sms2_security_boundary_audit.sql`
10. `supabase/migrations/202612140003_sms2_razorpay_production_hardening.sql`
11. `supabase/migrations/202612140004_sms2_refund_env_and_audit_integrity.sql`
12. `supabase/migrations/202612150001_sms2_graduation_rollover.sql`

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

1. **Monorepo Build Settings**:
   - **Root Directory:** `apps/web` (or run root `pnpm install --frozen-lockfile` + `pnpm build` when building from repository root). `apps/web/next.config.ts` compiles workspace `@sdicusasa/shared` directly (`transpilePackages`) and `package.json` pins `"engines": { "node": "22.x" }` (also captured in `.nvmrc`; on Vercel, standalone output tracing is disabled automatically when `VERCEL=1` to avoid Next.js 16 monorepo path-doubling).
   - **Package Manager (`pnpm@11.24.0`):** Because `pnpm-lock.yaml` uses `lockfileVersion: '9.0'` with pnpm 11 `packageManagerDependencies` and `allowBuilds`, set **`ENABLE_EXPERIMENTAL_COREPACK=1`** in Vercel Environment Variables and select **Node.js Version: `22.x`** in Vercel Project Settings -> Build & Deployment.
   - Set **every** required server variable in Vercel -> Project -> Settings -> Environment Variables (never commit `.env*` files):
     - `ENABLE_EXPERIMENTAL_COREPACK=1` (ensures Vercel uses `pnpm@11.24.0` from `packageManager`)
     - `APP_ENV` (`staging` for the current isolated hosted demonstration, or `production` for commercial go-live), `NEXT_PUBLIC_APP_URL` (exact deployed HTTPS origin, required for CSRF origin checks and secure cookies)
     - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `DATABASE_URL` (Supabase Transaction Pooler `:6543` — **authoritative**: Vercel's native Supabase integration variables `POSTGRES_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` do not replace `DATABASE_URL` or `SUPABASE_SECRET_KEY`), `DATABASE_SSL_MODE=verify-full`
     - Check redacted variable parity anytime via `node scripts/verify-env-redacted.mjs`.
     - `DATABASE_SSL_CA`: Paste the **full PEM content** of `prod-ca-2021.crt` (starting with `-----BEGIN CERTIFICATE-----`) directly in Vercel; do **not** put Windows-specific file paths in Vercel environment variables.
     - `CLOUDINARY_CLOUD_NAME`, `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_FOLDER`, `CLOUDINARY_FOLDER_MODE`
     - `AUTH_COOKIE_SECRET` (>= 32 random chars), `CRON_SECRET` (>= 32 random chars, never `NEXT_PUBLIC_*`)
     - `ENABLE_MEDIA_ORPHAN_CLEANUP=false`, `ENABLE_ONLINE_PAYMENT=false` (cash-only default; enable `true` only after completing [PAYMENT_STATE_MACHINE_AND_RAZORPAY_RUNBOOK.md](./PAYMENT_STATE_MACHINE_AND_RAZORPAY_RUNBOOK.md) checklist)
     - Commercial Razorpay UPI activation in `production` requires `APP_ENV=production`, `DEMO_MODE=false`, `NEXT_PUBLIC_DEMO_MODE=false`, live `NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_live_*`, live `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` configured for events `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, `refund.failed`.
2. **Vercel Hobby vs Pro Cron Schedule (`apps/web/vercel.json`)**:
   - Vercel Hobby enforces **once-daily maximum frequency** per cron job. `apps/web/vercel.json` is configured with daily expressions:
     - `/api/cron/outbox` -> `0 20 * * *` (daily at 20:00 UTC / 01:30 AM IST; processes bounded outbox batches up to 200 items within an 8.5s serverless budget and runs orphan media inspection in dry-run mode when `ENABLE_MEDIA_ORPHAN_CLEANUP=false`)
     - `/api/cron/reconcile-payments` -> `30 2 * * *` (daily at 02:30 UTC / 08:00 AM IST; when `ENABLE_ONLINE_PAYMENT=false`, skips safely if no pending intents or Razorpay keys are absent while preserving recovery for previously initiated intents if Razorpay is configured)
   - **Synchronous vs Daily Background Latency**: Student/teacher provisioning, admission approval, cash payment collection, receipts, marks submission, and exam publication commit synchronously inside transactional API routes. Only asynchronous outbox notification retries, dead-letter recovery, and scheduled media cleanup dry-runs wait for cron—or can be executed immediately by a school owner under **Admin -> Settings -> Advanced Settings (`Process Outbox Queue`)** without exposing `CRON_SECRET` to browsers.
   - **Commercial / High-Frequency Scheduling**: For commercial school deployments requiring sub-daily outbox drainage, upgrade to Vercel Pro (changing schedule to `0 * * * *`) or invoke `GET`/`POST https://<your-school-domain>/api/cron/outbox` with header `Authorization: Bearer <CRON_SECRET>` from an authorized scheduler. Vercel Hobby is restricted to personal, non-commercial use.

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
   - Confirm `supabase_migrations.schema_migrations` lists all 12 canonical versions (`202612080001` through `202612150001`).
   - Confirm all `public` tables have `relrowsecurity = true` (`verify-live-supabase.mjs` / `verify-local-db.mjs`).
   - Spot-check record parity across `schools`, `academic_sessions`, `students`, `student_enrollments`, `fee_payments`, `receipts`, `report_cards`, `media_assets`, and verify sample private document stream tokens and official fee receipt rendering against an isolated app instance pointed at `$RECOVERY_DB_URL`.
4. **Tear Down Disposal Target:** Drop or delete the disposable recovery instance after recording the rehearsal date, duration, RTO/RPO, and verifier output in release notes.

---

## 8. Secret Rotation & Commercial Go-Live Checklist

1. **Runtime Parity (Local & CI):** Keep Node `22.x` LTS aligned with `.nvmrc` and `package.json` (`engines.node: "22.x"`). Note any host running Node 24 (`[WARN] Unsupported engine`) is strictly non-parity for release sign-off until tested on Node `22.x`.
2. **Pre-Commercial Credential Rotation:** Rotate before production cutover without breaking active data:
   - `AUTH_COOKIE_SECRET` (>= 32 cryptographic random bytes; invalidates existing active cookie signatures cleanly so staff re-authenticate).
   - `CRON_SECRET` (>= 32 cryptographic random bytes).
   - `CLOUDINARY_API_SECRET` & `SUPABASE_SECRET_KEY` (only via Vercel Environment Variables + synchronized hosting secrets).
   - `RAZORPAY_WEBHOOK_SECRET` with 24–48 hour overlap using `RAZORPAY_PREVIOUS_WEBHOOK_SECRET`.
3. **Commercial Razorpay UPI Go-Live Reference:** Refer to [PAYMENT_STATE_MACHINE_AND_RAZORPAY_RUNBOOK.md](./PAYMENT_STATE_MACHINE_AND_RAZORPAY_RUNBOOK.md), [DATABASE_SECURITY_MODEL.md](./DATABASE_SECURITY_MODEL.md), and [CLIENT_DEMO_WALKTHROUGH.md](./CLIENT_DEMO_WALKTHROUGH.md).
