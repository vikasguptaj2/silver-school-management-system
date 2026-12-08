# SMS 2.0 Deployment & Operations Guide

## 1. Supported Infrastructure

- **Application Hosting (Primary):** Vercel (`apps/web/vercel.json`)
- **Application Hosting (Optional Self-Hosted VPS):** Node.js 22 (`output: 'standalone'`) behind Nginx (`deploy/nginx/school-management.conf.example`)
- **Database & Auth:** Supabase PostgreSQL (canonical migrations in `supabase/migrations/`) + Supabase Auth (`@supabase/ssr`)
- **Media Storage:** Cloudinary (`res.cloudinary.com`) with server-signed upload parameters and time-limited private document delivery
- **Payments:** Razorpay UPI (test keys `rzp_test_*` strictly outside production) + Counter Cash Ledger

Docker and Nginx are **not required** for hosted Supabase development or Vercel deployments.

---

## 2. Environment Configuration

Copy `.env.example` to `apps/web/.env.local` (for local development) or configure identical environment variables in your Vercel Project Settings:

| Variable | Visibility | Purpose |
|---|---|---|
| `APP_ENV` | Server | `local`, `staging`, `demo`, or `production` |
| `DEMO_MODE` | Server | Must remain `false` in `production` (enforced in `env.ts`) |
| `NEXT_PUBLIC_APP_URL` | Public | Public base origin of the web app |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Supabase Project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public | Supabase anonymous/publishable key |
| `SUPABASE_SECRET_KEY` | Server-only | Supabase service-role key for admin auth provisioning |
| `DATABASE_URL` | Server-only | Direct/pooler Postgres URI for server transactions |
| `AUTH_COOKIE_SECRET` | Server-only | >= 32-char HMAC secret for signed HTTP-only session cookies |
| `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` | Public | Cloudinary cloud name |
| `CLOUDINARY_CLOUD_NAME` / `API_KEY` / `API_SECRET` | Server-only | Cloudinary signed upload & private download signing |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Public | Razorpay key ID (`rzp_test_*` required unless `APP_ENV=production`) |
| `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` | Server-only | Checkout order signature & raw webhook HMAC verification |
| `CRON_SECRET` | Server-only | Bearer token protecting `/api/cron/outbox` and `/api/cron/reconcile-payments` |

---

## 3. Database Migration & Seed Workflow

1. Apply canonical SQL migrations to a clean Supabase project via Supabase CLI:
   ```bash
   pnpm db:supabase-push
   ```
2. For isolated local Postgres migration testing and synthetic multi-school fixture seeding (blocked against `*.supabase.co` by default):
   ```bash
   pnpm db:local-setup
   pnpm db:local-verify
   ```
3. Run the release gate prior to shipping:
   ```bash
   pnpm verify:release
   ```
