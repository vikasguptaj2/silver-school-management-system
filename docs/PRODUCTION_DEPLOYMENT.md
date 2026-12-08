# SMS 2.0 — Production Deployment & Hardening Guide

---

## 1. Pre-Deployment Security & Environment Verification

1. Ensure every production secret is set strictly in platform secrets (Vercel Environment Variables or VPS root-only `.env`) — never commit `.env*` files.
2. Confirm non-negotiable runtime guardrails verified by `apps/web/src/server/config/env.ts`:
   - `APP_ENV=production`
   - `DEMO_MODE=false` (`NEXT_PUBLIC_DEMO_MODE=false`)
   - `AUTH_COOKIE_SECRET` >= 32 random cryptographic characters
   - `CRON_SECRET` >= 32 random cryptographic characters
   - `NEXT_PUBLIC_RAZORPAY_KEY_ID` uses `rzp_live_*` only after webhook verification & test cutover sign-off
3. Confirm database migrations `supabase/migrations/202612080001_sms2_core_schema.sql`, `202612080002_sms2_finance_media_ops.sql`, and `202612080003_sms2_rls_and_functions.sql` have executed cleanly on the target production Supabase PostgreSQL instance (`supabase db push`).
4. Do **NOT** execute `supabase/seed.sql` against any live production database (`seed.sql` contains synthetic test fixtures only).

---

## 2. Primary Hosting: Vercel

1. Connect the repository root in Vercel with Root Directory set to `apps/web` (or configure monorepo build command `pnpm --filter @sdicusasa/shared build && pnpm --filter web build`).
2. `apps/web/vercel.json` configures Vercel Cron triggers for:
   - `/api/cron/outbox` (`0 * * * *`)
   - `/api/cron/reconcile-payments` (`30 2 * * *`)
3. Set `CRON_SECRET` in Vercel Environment Variables so scheduled Vercel invocations authenticate securely (`Authorization: Bearer <CRON_SECRET>`).
4. Configure Razorpay Dashboard Webhook URL to `https://<your-school-domain>/api/webhooks/razorpay` subscribing to `payment.captured`, `payment.failed`, and `refund.processed`.

---

## 3. Optional Self-Hosting: Next.js Standalone + Nginx

When self-hosting on a dedicated Linux server instead of Vercel:

1. Build the standalone application bundle:
   ```bash
   pnpm install --frozen-lockfile
   pnpm verify:release
   ```
2. Follow [deploy/nginx/README.md](../../deploy/nginx/README.md) and install [deploy/nginx/school-management.conf.example](../../deploy/nginx/school-management.conf.example) pointing to `127.0.0.1:3000`.
3. Configure system cron to call `POST /api/cron/outbox` and `POST /api/cron/reconcile-payments` with `Authorization: Bearer $CRON_SECRET`.
4. Verify `/api/v1/health` returns `200 OK` with database connectivity and all required integrations enabled.
