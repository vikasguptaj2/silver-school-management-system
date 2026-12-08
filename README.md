# SDICUSASA School Management System 2.0

A multi-tenant-ready, production-grade School Management System (Classes 1 to 12) built on a **Next.js App Router Modular Monolith**, **Supabase PostgreSQL & Auth**, **Cloudinary Media**, and **Razorpay UPI + Counter Cash Billing**.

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
        ├── Cloudinary Signed Uploads & Private Delivery (`server/integrations/cloudinary.ts`)
        └── Razorpay UPI Checkout + Raw HMAC Webhooks (`server/integrations/razorpay.ts`)
```

- **Shared Validation & Types:** `packages/shared` (Zod schemas, integer-paise helpers, academic session utilities, error taxonomy)
- **Canonical Database History:** `supabase/migrations/202612080001..0003.sql`

---

## Development Modes

### Mode 1: Ordinary Development (Hosted Supabase Dev Project — No Docker or Local Postgres Required)

1. Install workspace dependencies:
   ```powershell
   pnpm install
   ```
2. Copy `.env.example` to `apps/web/.env.local` and configure your isolated Supabase dev project (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `DATABASE_URL`), `AUTH_COOKIE_SECRET`, Cloudinary credentials, and Razorpay **test** keys (`rzp_test_*`).
3. Apply the three canonical migrations (`supabase/migrations/202612080001..0003.sql`) via `supabase db push` or Supabase SQL Editor, then provision your initial owner admin (`pnpm admin:provision`). See [docs/HOSTED_SUPABASE_SETUP.md](docs/HOSTED_SUPABASE_SETUP.md) for full details.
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

Or with Supabase CLI:

```bash
supabase start
pnpm db:supabase-status
```

---

## Verification & Build Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` | Run Next.js app & API route handlers on port `3000` |
| `pnpm typecheck` | Run TypeScript type checking across all active workspace packages |
| `pnpm lint` | Run ESLint on `apps/web` |
| `pnpm test` | Run unit & security invariant test suites |
| `pnpm test:integration` | Run live local Postgres RLS & tenant isolation verification |
| `pnpm build` | Build `@sdicusasa/shared` and production Next.js bundle (`output: 'standalone'`) |
| `pnpm verify:release` | Run full typecheck, lint, unit tests, and production build |

---

## Deployment

- **Primary Target:** Vercel (`apps/web/vercel.json`) with scheduled cron jobs for outbox notifications and Razorpay payment reconciliation.
- **Optional Self-Hosting:** Clean Nginx template provided at [deploy/nginx/school-management.conf.example](deploy/nginx/school-management.conf.example) with instructions in [deploy/nginx/README.md](deploy/nginx/README.md).
