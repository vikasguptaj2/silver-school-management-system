# SMS 2.0 Local Verification & Production Deployment Runbook

## 1. Localhost Verification (Docker PostgreSQL + Next.js Modular Monolith)

Run from `c:\Users\vikas\Downloads\sdicusasa-sms-main\sdicusasa-sms-main`:

1. Copy `.env.example` to `.env` (and `apps/web/.env.local` for Next.js runtime), ensuring `DATABASE_URL=postgresql://sms_user:sms_password@127.0.0.1:5432/sdicusasa_sms_dev`, a random >= 32-char `AUTH_COOKIE_SECRET`, and `CRON_SECRET` are set. Do **NOT** point `.env` at any pre-existing remote Supabase database.
2. Start local Postgres: `docker compose up -d postgres`
3. Install dependencies & run local schema + seed + RLS check:
   - `pnpm install`
   - `pnpm db:local-setup`
   - `pnpm db:local-verify`
4. Run code verification:
   - `pnpm typecheck`
   - `pnpm test`
   - `pnpm --filter web run lint`
   - `pnpm --filter web run build`
5. Start localhost web app:
   - `pnpm --filter web run dev`
6. Synthetic local seed logins (password for all seeded accounts: `SmsLocalTest@2026!`):
   - Admin / Owner: `admin.a@sdicusasa.test` (or staff code `ADMIN-DEMO-01`)
   - Accountant: `accounts.a@sdicusasa.test`
   - Exam Officer: `exams.a@sdicusasa.test`
   - Admission Officer: `admissions.a@sdicusasa.test`
   - Teacher 1 (Class 7-A Math/Sci): `teacher1.a@sdicusasa.test` (`EMP-DEMO-001`)
   - Teacher 2 (Class 6-A Math only): `teacher2.a@sdicusasa.test` (`EMP-DEMO-002`)
   - Student 1 (Class 7-A): `student1.a@sdicusasa.test` (`ADM-DEMO-001`)
   - Parent (2 children: Aarav + Ananya): `parent.a@sdicusasa.test` (`9000000010`)

## 2. Clean New Supabase + Vercel Rollout (When Ready)

1. Push `supabase/migrations/202612080001_sms2_core_schema.sql`, `202612080002_sms2_finance_media_ops.sql`, and `202612080003_sms2_rls_and_functions.sql` ONLY to your **new** dedicated Supabase project (never `local_postgres_init.sql`, never `seed.sql` in production).
2. In Vercel:
   - Import the private GitHub repository (`feat/sms-2.0` -> `main`).
   - Set **Root Directory** to `apps/web` (so `apps/web/vercel.json` cron schedules register automatically).
   - Set Production Environment Variables (`APP_ENV=production`, `DEMO_MODE=false`, `DATABASE_URL`, Supabase URL + Publishable Key + Secret Key, Cloudinary credentials, Razorpay credentials + webhook secret, `AUTH_COOKIE_SECRET`, `CRON_SECRET`).
   - Configure Razorpay webhook URL to `https://<your-domain>/api/webhooks/razorpay` for `payment.captured`, `order.paid`, and `refund.processed`.
