# SDICUSASA School Management System 2.0

A multi-tenant-ready, production-grade School Management System (Classes 1 to 12) built on a **Next.js App Router Modular Monolith**, **Supabase PostgreSQL & Auth**, **Cloudinary Document Management**, and **Counter Cash Billing** (with Razorpay UPI architecture preserved and intentionally deferred via feature flag).

---

## Architecture Overview

```text
Clients (Public / Admin / Teacher / Student / Parent)
  │
  ├── Vercel (Primary Hosting) OR Optional Self-Hosted Nginx (:443 -> :3000)
  ▼
Next.js 16 App Router (`apps/web`)
  ├── SSR UI & Portal Modules (`apps/web/src/app/*`)
  └── Server Route Handlers & Services (`apps/web/src/app/api/*`, `apps/web/src/server/*`)
        ├── Supabase PostgreSQL + Auth + RLS (`supabase/migrations/*`)
        ├── Cloudinary Application-Scoped Folders & Private Delivery (`server/integrations/cloudinary.ts`)
        └── Counter Cash Ledger + Deferred Razorpay Webhook Pipeline (`server/modules/finance/*`)
```

- **Shared Validation & Types:** `packages/shared` (Zod schemas, integer-paise helpers, academic session utilities, error taxonomy)
- **Canonical Database History:** `supabase/migrations/202612080001..202612130001.sql` (7 ordered SQL migrations; 71 RLS-enabled public tables)
- **Single Authoritative Session:** `sms_session` HttpOnly signed cookie backed by `public.user_sessions` (no browser-side `sb-*` auth cookies)

---

## Development Modes

### Mode 1: Ordinary Development (Hosted Supabase Dev Project — No Docker or Local Postgres Required)

1. Install workspace dependencies:
   ```powershell
   pnpm install
   ```
2. Copy `.env.example` to `apps/web/.env.local` and configure your isolated Supabase dev project (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `DATABASE_URL`, `DATABASE_SSL_CA`, `DATABASE_SSL_MODE=verify-full`), `AUTH_COOKIE_SECRET`, Cloudinary credentials, and `ENABLE_ONLINE_PAYMENT_ACTIVATION=false` (keeps cash billing active while online Razorpay checkout stays deferred).
3. Apply all seven canonical migrations (`supabase/migrations/202612080001..202612130001.sql`) via `supabase db push` or Supabase SQL Editor, then provision your initial owner admin (`pnpm admin:provision`). See [docs/HOSTED_SUPABASE_SETUP.md](docs/HOSTED_SUPABASE_SETUP.md) for full details.
4. Start the application:
   ```powershell
   pnpm dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

### Mode 2: Local Migration & RLS Verification (Optional Local Docker / Supabase CLI)

Use only with an isolated local database (`localhost:5432` or `supabase start`) — **never** against a remote production Supabase database:

```bash
pnpm db:local-setup
pnpm db:local-verify
```

Or check live hosted Supabase connectivity, migrations, and RLS coverage cleanly:

```powershell
node scripts/verify-live-supabase.mjs
```

---

## Verification & Build Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` | Run Next.js app & API route handlers on port `3000` |
| `pnpm build:packages` | Build workspace `@sdicusasa/shared` package artifacts |
| `pnpm typecheck` | Run TypeScript type checking across all active workspace packages |
| `pnpm lint` | Run ESLint on `apps/web` |
| `pnpm test` | Run unit & security invariant test suites |
| `pnpm test:integration` | Run live local Postgres RLS & tenant isolation verification |
| `pnpm build` | Build `@sdicusasa/shared` and production Next.js bundle (`output: 'standalone'`) |
| `pnpm verify:release` | Run full typecheck, lint, unit tests, and production build |
| `node e2e/cross-browser-acceptance.mjs` | Run Playwright acceptance checks across Chromium and Firefox |

---

## Deployment

- **Primary Target:** Vercel (`apps/web/vercel.json`) with scheduled cron jobs (`/api/cron/outbox` and `/api/cron/reconcile-payments`).
- **Optional Self-Hosting:** Clean Nginx template provided at [deploy/nginx/school-management.conf.example](deploy/nginx/school-management.conf.example) with instructions in [deploy/nginx/README.md](deploy/nginx/README.md).
